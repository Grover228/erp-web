import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { closedMonth, monthlyResult } from "./ozonMonthlyResultModel";

const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const rub = (value: number) => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(value/100);
const day = (value: string) => value.split("-").reverse().join(".");
type View = { month: string; tick: number; result?: ReturnType<typeof monthlyResult>; error?: string };

export default function OzonMonthlyResult() {
 const [month,setMonth] = useState(() => today().slice(0,7));
 const [tick,setTick] = useState(0);
 const [view,setView] = useState<View | null>(null);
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
 return <section aria-label="Месячный результат Ozon" style={{border:"1px solid #dbeafe",borderRadius:14,background:"#f8fbff",padding:16,display:"grid",gap:10}}>
  <h3 style={{margin:0}}>Результат Ozon за месяц</h3>
  <div style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap"}}>
   <label>Месяц <input aria-label="Месяц результата Ozon" type="month" min="2026-08" max={today().slice(0,7)} value={month} onChange={event=>setMonth(event.currentTarget.value)}/></label>
   <button type="button" disabled={!current} onClick={()=>setTick(v=>v+1)} style={{padding:"8px 12px",minHeight:38}}>Пересчитать</button>
  </div>
  {!current ? <small role="status">Считываю подтверждённые данные ERP…</small> : current.error ? <div role="status" style={{color:"#92400e"}}>{current.error}</div> : null}
  {result && <>
   <small>{day(result.from)} — {day(result.to)} · начисления загружены за {result.loadedDays} из {result.expectedDays} дней</small>
   {result.beforeTaxes===null ? <div role="status" style={{color:"#92400e"}}>Итог скрыт: начисления и себестоимость не сошлись или загружены не все дни.</div> : <div style={{display:"grid",gap:4}}>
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
