import {useEffect,useState} from "react";
import {supabase} from "../supabase";
import OzonBankStatement,{statementPayoutRows,type StatementPreview} from "../components/OzonBankStatement";
import {reconcilePayouts,type CashFlow,type PayoutResult,type BankRow} from "../../supabase/functions/ozon-finance-control/payout-reconciliation.mjs";

const labels={
 confirmed_reference:"Подтверждено по документу",
 amount_candidate:"Совпало по сумме",
 ambiguous:"Нужна сверка",
 not_seen_in_bank:"Нет в журнале ERP",
} as const;
const rub=(c:number)=>new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB"}).format(c/100);
const localDay=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const showDay=(s:string)=>s.split("-").reverse().join(".");
const addDays=(s:string,n:number)=>new Date(Date.parse(s+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);
type View={month:string;result?:PayoutResult;stamp?:string;asOf?:string;notice?:string};
type LedgerRow={id:string;account_id:string;type:string;operation_date:string;amount:string|number;description:string|null};
function readRefs(description:string|null){
 const tail=/(?:сч[её]т(?:а|у)?|invoice)\s*(?:№\s*)?([\d\s,;]+)/i.exec(description??"")?.[1];
 return tail?.match(/\b\d{6,20}\b/g)??[];
}
export default function OzonPayoutReconciliation({month}:{month:string}){
 const [view,setView]=useState<View|null>(null),[version,refresh]=useState(0),[statement,setStatement]=useState<StatementPreview|null>(null);
 useEffect(()=>{
  let ignore=false;
  const publish=(v:Omit<View,"month">)=>{if(!ignore)setView({month,...v});};
  async function read(){
   const today=localDay();
   if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month>=today.slice(0,7)){publish({notice:"Выберите завершённый месяц."});return;}
   const from=month+"-01",[year,m]=month.split("-").map(Number);
   const to=new Date(Date.UTC(year,m,0)).toISOString().slice(0,10);
   const [snap,accounts]=await Promise.all([
    supabase.from("ozon_finance_snapshots").select("fetched_at,cash_flow_details").eq("source","ozon_seller_api").eq("date_from",from).eq("date_to",to).order("fetched_at",{ascending:false}).order("id",{ascending:false}).limit(1).maybeSingle(),
    supabase.from("finance_accounts").select("id").eq("name","Озон").eq("is_active",true).limit(2),
   ]);
   if(snap.error||(!statement&&accounts.error)){publish({notice:"Не удалось прочитать отчёт или банковский журнал ERP."});return;}
   if(!snap.data||!Array.isArray(snap.data.cash_flow_details)){publish({notice:"За этот месяц нет сохранённого полного отчёта Ozon о движении денег."});return;}
   if(statement){
    const accountId="statement:"+statement.account;
    try{publish({result:reconcilePayouts({cashFlowDetails:snap.data.cash_flow_details as CashFlow[],bankRows:statementPayoutRows(statement),accountId,asOf:today}),stamp:snap.data.fetched_at,asOf:statement.to});}
    catch{publish({notice:"По выписке не удалось надёжно сверить выплаты."});}
    return;
   }
   if(accounts.data?.length!==1){publish({notice:"Не удалось однозначно определить бизнес-счёт «Озон» в ERP."});return;}
   const accountId=String(accounts.data[0].id),asOf=[today,addDays(to,70)].sort()[0];
   const bankRows:BankRow[]=[];
   let complete=false;
   for(let start=0;start<1000;start+=250){
    const bank=await supabase.from("finance_transactions").select("id,account_id,type,operation_date,amount,description").eq("account_id",accountId).eq("type","income").ilike("description","Поступление от Ozon%").gte("operation_date",from).lte("operation_date",asOf).order("operation_date").order("id").range(start,start+249);
    if(ignore)return;
    if(bank.error||!bank.data){publish({notice:"Банковский журнал ERP не загрузился."});return;}
    for(const x of bank.data as LedgerRow[])bankRows.push({...x,marketplace:"ozon",invoice_references:readRefs(x.description)});
    if(bank.data.length<250){complete=true;break;}
   }
   if(!complete){publish({notice:"Слишком много банковских записей для надёжной сверки за этот период."});return;}
   try{publish({result:reconcilePayouts({cashFlowDetails:snap.data.cash_flow_details as CashFlow[],bankRows,accountId,asOf:today}),stamp:snap.data.fetched_at,asOf});}
   catch{publish({notice:"В отчёте или журнале есть противоречивые записи. Сверка не выполнена."});}
  }
  void read().catch(()=>publish({notice:"Не удалось выполнить сверку выплат."}));
  return()=>{ignore=true;};
 },[month,statement,version]);
 const shown=view?.month===month?view:null;
 const currentLabels={...labels,not_seen_in_bank:statement?"Нет в загруженных выписках":labels.not_seen_in_bank};
 return <section aria-label="Сверка выплат с банком" style={{borderTop:"1px solid #e2e8f0",paddingTop:12,display:"grid",gap:8}}>
  <OzonBankStatement statement={statement} onStatement={v=>{setView(null);setStatement(v);}}/>
  <div style={{display:"flex",gap:8,justifyContent:"space-between",alignItems:"center",flexWrap:"wrap"}}><strong>Выплаты Ozon и банковские поступления</strong>
  <button type="button" onClick={()=>{setView(null);refresh(v=>v+1);}}>Перепроверить выплаты</button></div>
  <div style={{fontSize:12,color:"#475569"}}>{statement?"Сверяем сохранённый отчёт Ozon только с загруженными выписками. Журнал ERP не смешиваем с ними.":"Сверяем сохранённый отчёт Ozon с проводками на бизнес-счёте ERP."} Не подключаемся к банку и не создаём проводок. Совпадение суммы не подтверждает платёж. Даты слева относятся к строке отчёта, а не к периоду продаж.</div>
  {!shown&&<div role="status">Проверяем выплаты…</div>}
  {shown?.notice&&<div role="status">{shown.notice}</div>}
  {shown?.result&&<>
   <div style={{fontSize:12,color:"#475569"}}>Отчёт сохранён {shown.stamp?new Date(shown.stamp).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"}):"—"} МСК. Источник проверен по {shown.asOf?showDay(shown.asOf):"—"}. Отсутствие записи не означает просрочку.</div>
   {shown.result.rows.length===0?<div>В этом отчёте нет положительных сумм к переводу.</div>:<>
    <div style={{display:"flex",gap:12,flexWrap:"wrap",fontWeight:700}}>{Object.entries(currentLabels).map(([k,label])=><span key={k}>{label}: {rub(shown.result?.totals[k]??0)}</span>)}</div>
    <div style={{display:"grid",gap:6}}>{shown.result.rows.map(r=><div key={r.report_from+"/"+r.report_to} style={{padding:"7px 0",borderTop:"1px solid #f1f5f9",display:"flex",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}><span>{showDay(r.report_from)}{r.report_from!==r.report_to?" – "+showDay(r.report_to):""}<br/><b>{rub(r.amount_cents)}</b></span><span>{currentLabels[r.status]}{r.bank_date&&<><br/>{statement?"Дата в выписке":"Запись в ERP"}: {showDay(r.bank_date)}</>}</span></div>)}</div>
   </>}
  </>}
 </section>;
}
