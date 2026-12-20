import { useEffect, useState } from "react";
import type { StatementPreview } from "../components/OzonBankStatement";
import { supabase } from "../supabase";
import { closedMonth, monthlyResult } from "./ozonMonthlyResultModel";

const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const rub = (value: number) => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(value/100);
const day = (value: string) => value.split("-").reverse().join(".");
type Bank = { state: "missing" } | { state: "error" } | { state:"known"; balance:number; updated:string|null; lastPayout:{date:string; cents:number}|null };
type View = { month: string; tick: number; result?: ReturnType<typeof monthlyResult>; error?: string };

export default function OzonMonthlyResult({statement}:{statement:StatementPreview|null}) {
 const [month,setMonth] = useState(() => today().slice(0,7));
 const [tick,setTick] = useState(0);
 const [view,setView] = useState<View | null>(null);
 const [bank,setBank] = useState<Bank|null>(null);
 useEffect(() => {
  let active = true;
  const publish = (value:Bank) => { if(active) setBank(value); };
  async function readBank() {
   const accounts=await supabase.from("finance_accounts").select("id,current_balance,updated_at").eq("name","Озон").eq("is_active",true).limit(2);
   if(accounts.error){publish({state:"error"});return;}
   if(accounts.data?.length!==1 || accounts.data[0].current_balance===null || !Number.isFinite(Number(accounts.data[0].current_balance))){publish({state:"missing"});return;}
   const account=accounts.data[0];
   const payout=await supabase.from("finance_transactions").select("operation_date,amount").eq("account_id",account.id).eq("type","income").ilike("description","Поступление от Ozon%").order("operation_date",{ascending:false}).limit(1).maybeSingle();
   publish({state:"known",balance:Math.round(Number(account.current_balance)*100),updated:account.updated_at,lastPayout:!payout.error && payout.data?.operation_date && payout.data.amount!==null && Number.isFinite(Number(payout.data.amount)) ? {date:payout.data.operation_date,cents:Math.round(Number(payout.data.amount)*100)}:null});
  }
  void readBank().catch(()=>publish({state:"error"}));
  return ()=>{active=false;};
 },[tick]);
 useEffect(() => {
  let active = true;
  const publish = (content: Omit<View, "month" | "tick">) => { if (active) setView({ month,tick,...content }); };
  async function read() {
   const range = closedMonth(month,today());
   if (!range) { publish({ error:"В выбранном месяце пока нет завершённых дней." }); return; }
   if (range.from < "2026-07-28") { publish({ error:"Для этого месяца доступна история начислений, но нет сопоставимой полной базы для расчёта результата." }); return; }
   const args = {p_from:range.from,p_to:range.to};
   try {
    const [cost,operating] = await Promise.all([
     supabase.rpc("ozon_cost_coverage_report",args),
     supabase.rpc("erp_operating_cost_controls",args)
    ]);
    if (cost.error || operating.error) throw Error("Не удалось загрузить себестоимость или расходы ERP.");
    publish({ result:monthlyResult(range,cost.data,operating.data) });
   } catch(error) { publish({ error:error instanceof Error?error.message:"Не удалось загрузить расчёт." }); }
  }
  void read();
  return () => { active=false; };
 },[month,tick]);

 const current = view?.month===month && view.tick===tick ? view : null;
 const result = current?.result;
 const statementPayouts=statement?.entries.filter(x=>x.kind==="ozon").reduce((sum,x)=>sum+x.amount,0);
 return <section aria-label="Месячный результат Ozon" style={{border:"1px solid #dbeafe",borderRadius:14,background:"#f8fbff",padding:16,display:"grid",gap:10}}>
  <h3 style={{margin:0}}>Результат Ozon за месяц</h3>
  <div style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap"}}>
   <label>Месяц <input aria-label="Месяц результата Ozon" type="month" min="2026-08" max={today().slice(0,7)} value={month} onChange={event=>setMonth(event.currentTarget.value)}/></label>
   <button type="button" disabled={!current} onClick={()=>setTick(v=>v+1)} style={{padding:"8px 12px",minHeight:38}}>Пересчитать</button>
  </div>
  {!current ? <small role="status">Считываю подтверждённые данные ERP…</small> : current.error ? <div role="status" style={{color:"#92400e"}}>{current.error}</div> : null}
  <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,220px),1fr))",gap:8}}>
   <div style={{background:"white",borderRadius:8,padding:10}}><b>Начислено Ozon</b><br/>{result?.net!=null?rub(result.net):"—"}<br/><small>После комиссий и услуг, не деньги на счёте.</small></div>
   <div style={{background:"white",borderRadius:8,padding:10}}><b>Бизнес-счёт «Озон»</b><br/>
    {statement?<>{rub(statement.close)}<br/><small>По открытой выписке на {day(statement.to)}. В ERP не сохранено.</small><br/><small>Поступления Ozon в этой выписке: {rub(statementPayouts??0)} за {day(statement.from)} — {day(statement.to)}{statement.gap?"; между выписками есть пропуски":""}.</small></>:!bank?"Загружаю запись ERP…":bank.state==="missing"?"Нет однозначной записи ERP":bank.state==="error"?"Не удалось прочитать запись ERP":<>
     {rub(bank.balance)}<br/>
     <small>{bank.updated?"Запись ERP обновлена "+new Date(bank.updated).toLocaleDateString("ru-RU",{timeZone:"Europe/Moscow"})+".":"Дата обновления записи не указана."} Не онлайн-баланс банка.</small><br/>
     <small>{bank.lastPayout?"Последнее найденное поступление Ozon в журнале: "+rub(bank.lastPayout.cents)+" от "+day(bank.lastPayout.date.slice(0,10))+".":"В журнале не удалось подтвердить дату поступления Ozon."}</small>
    </>}
   </div>
  </div>
  {result && <>
   <small>{day(result.from)} — {day(result.to)} · начисления загружены за {result.loadedDays} из {result.expectedDays} дней</small>
   {result.beforeTaxes===null ? <div role="status" style={{color:"#92400e"}}>Итог пока не подтверждён: {result.missingCosts>0?"есть продажи или возвраты без себестоимости.":result.unknownPayroll>0||result.unknownRent>0?"не все расходы распределены.":"не все дни загружены или источники не сверены."}
     {result.knownSubtotal!==null && <div>Промежуточный результат по известным статьям: {rub(result.knownSubtotal)}. Это не прибыль.</div>}</div> : <div style={{display:"grid",gap:4}}>
    <strong style={{color:result.beforeTaxes<0?"#991b1b":"#166534"}}>{rub(result.beforeTaxes)} до налогов</strong>
    <div>{rub(result.afterPaidTaxes!)} после налогов, <b>уплаченных</b> в этом периоде</div>
   </div>}
   <dl style={{display:"grid",gridTemplateColumns:"minmax(0,1fr) auto",gap:"6px 10px",margin:0,fontSize:13}}>
    {([["Начисления после комиссий и услуг Ozon",result.net],["Себестоимость подтверждённых продаж за вычетом возвратов",result.cost],["Аренда, отнесённая к месяцу",result.rent],["Подтверждённые выплаты окладов",result.salary],["Налоги, уплаченные в периоде",result.paidTaxes]] as const).map(([label,value])=><div style={{display:"contents"}} key={label}><dt>{label}</dt><dd style={{margin:0,textAlign:"right"}}>{value===null?"—":rub(value)}</dd></div>)}
   </dl>
   {(result.missingCosts>0 || result.unknownPayroll>0 || result.unknownRent>0) && <div style={{color:"#92400e",background:"#fffbeb",padding:10,borderRadius:8,fontSize:13}}>
    <b>Не вошло в расчёт:</b>
    {result.missingCosts>0 && <div>Начислений за продажи и возвраты без подтверждённой себестоимости: {result.missingCosts}.</div>}
    {result.unknownPayroll>0 && <div>Выплаты без разделения оклада и сдельной оплаты: {rub(result.unknownPayroll)}.</div>}
    {result.unknownRent>0 && <div>Платежи по аренде без подтверждённого месяца: {rub(result.unknownRent)}.</div>}
   </div>}
   <small style={{color:"#475569"}}>Управленческий результат по подтверждённым статьям, не чистая прибыль предприятия. Прочие расходы не включены. Сдельные выплаты отдельно не вычитаются: часть уже сидит в себестоимости. Налоги показаны по дате оплаты, а не начисления; выплаты Ozon на счёт не считаются повторно.</small>
  </>}
 </section>;
}
