import {useRef,useState,type ChangeEvent} from "react";
import {cashCalendar,mergeOzonBankStatements,parseOzonBankStatement,statementMoney} from "../lib/ozon-bank-statement.mjs";
import type {BankRow} from "../../supabase/functions/ozon-finance-control/payout-reconciliation.mjs";

export type StatementPreview=NonNullable<ReturnType<typeof mergeOzonBankStatements>>;
type Input=ReturnType<typeof parseOzonBankStatement>;
type Plan={id:number;day:string;label:string;amount:number};
const rub=(x:number)=>new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB"}).format(x/100);
const show=(x:string)=>x.split("-").reverse().join(".");
const moscowDay=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const limit=3*1024*1024;
const style={padding:12,display:"grid",gap:8,border:"1px solid #e2e8f0",borderRadius:12} as const;
export function statementPayoutRows(s:StatementPreview):BankRow[]{
 const accountId="statement:"+s.account;
 return s.entries.filter(x=>x.kind==="ozon").map(x=>({
  id:x.id,account_id:accountId,type:"income",operation_date:x.posted,amount:(x.amount/100).toFixed(2),
  marketplace:"ozon",invoice_references:x.refs,
 }));
}

export default function OzonBankStatement({statement,onStatement}:{statement:StatementPreview|null;onStatement:(v:StatementPreview|null)=>void}){
 const [sources,setSources]=useState<Input[]>([]),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const [plan,setPlan]=useState<Plan[]>([]),[day,setDay]=useState(moscowDay),[label,setLabel]=useState(""),[sum,setSum]=useState(""),[direction,setDirection]=useState("out"),[planError,setPlanError]=useState("");
 const sequence=useRef(0),today=moscowDay(),calendar=cashCalendar(statement,plan,today);
 const totals=statement?.entries.reduce((t,r)=>{t[r.kind]+=Math.abs(r.amount);return t;},{ozon:0,own:0,otherIncome:0,expense:0});
 async function load(e:ChangeEvent<HTMLInputElement>){
  const files=[...(e.currentTarget.files??[])];e.currentTarget.value="";
  if(!files.length||busy)return;
  setMessage("");setBusy(true);
  try{
   if(files.length+sources.length>12||files.some(f=>!/\.xlsx$/i.test(f.name)||f.size>limit))throw Error("Выберите до 12 файлов Excel .xlsx, до 3 МБ каждый.");
   const XLSX=await import("xlsx");
   const batch:Input[]=[];
   for(const f of files){
    const book=XLSX.read(await f.arrayBuffer(),{type:"array",sheetRows:6001});
    if(book.SheetNames.length!==1||book.SheetNames[0]!=="Выписка")throw Error("Ожидался Excel-файл с листом «Выписка» из Ozon Банка.");
    const sheet=book.Sheets[book.SheetNames[0]];
    const rows=XLSX.utils.sheet_to_json<unknown[]>(sheet,{header:1,raw:true,defval:null,blankrows:true});
    batch.push(parseOzonBankStatement(rows));
   }
   const next=[...sources,...batch], merged=mergeOzonBankStatements(next);
   setSources(next);onStatement(merged);
  }catch(err){setMessage(err instanceof Error?err.message:"Не удалось прочитать выписку.");}
  finally{setBusy(false);}
 }
 function addPlan(){
  setPlanError("");
  try{
   if(!calendar||day<calendar.from||day>calendar.until)throw Error("Выберите дату в ближайшие 14 дней.");
   const amount=statementMoney(sum);
   if(amount<=0||!label.trim())throw Error("Укажите сумму больше нуля и назначение.");
   setPlan(p=>[...p,{id:++sequence.current,day,label:label.trim(),amount:direction==="in"?amount:-amount}]);setLabel("");setSum("");
  }catch(err){setPlanError(err instanceof Error?err.message:"Проверьте данные.");}
 }
 return <section aria-label="Импорт выписки Ozon Банка" style={style}>
  <strong>Выписка Ozon Банка</strong>
  <div style={{fontSize:13,color:"#475569"}}>Excel из раздела «Справки и выписки». Файлы читаются в этой вкладке: не отправляются на сервер, проводки не создаются. Повторные строки не учитываются.</div>
  <label>Добавить выписки <input type="file" accept=".xlsx" multiple disabled={busy} onChange={e=>void load(e)}/></label>
  {busy&&<div role="status">Читаем выписки…</div>}
  {message&&<div role="alert">{message}</div>}
  {statement&&totals&&<>
   <div style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"center"}}>
    <b>Счёт •• {statement.account.slice(-4)} · {show(statement.from)} – {show(statement.to)}</b>
    <button type="button" disabled={busy} onClick={()=>{setSources([]);onStatement(null);setPlan([]);setMessage("");}}>Очистить</button>
   </div>
   <div role="status">Остаток по выписке: <b>{rub(statement.close)}</b>. Строк: {statement.entries.length}. Повторов пропущено: {statement.duplicates}.</div>
   {statement.gap&&<div role="alert">Между файлами есть пропущенные даты. Итоги только по загруженным строкам.</div>}
   <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
    <span>Поступило от Ozon: <b>{rub(totals.ozon)}</b></span>
    <span>Другие поступления: <b>{rub(totals.otherIncome)}</b></span>
    <span>Переводы себе и в накопления: <b>{rub(totals.own)}</b></span>
    <span>Другие списания: <b>{rub(totals.expense)}</b></span>
   </div>
   <details><summary>Операции выписок</summary><ul>
    {statement.entries.slice(-60).reverse().map(r=><li key={r.id}>{show(r.posted)} · № {r.doc} · {rub(r.amount)} · {{ozon:"Ozon",own:"Собственный перевод",otherIncome:"Прочее поступление",expense:"Прочее списание"}[r.kind]}</li>)}
   </ul>{statement.entries.length>60&&<div>Показаны 60 последних операций.</div>}</details>
   {calendar&&<div style={style}>
    <strong>Календарь денег · 14 дней</strong>
    <div style={{fontSize:13,color:"#475569"}}>Факт: {rub(statement.close)} на {show(statement.to)}. План ниже не меняет остаток в учёте. Добавляйте ожидаемые выплаты Ozon по дате в Seller и ещё не оплаченные расходы.</div>
    {statement.to<today&&<div role="alert">Выписка не за сегодня. Движение после {show(statement.to)} не учтено.</div>}
    <div style={{display:"flex",gap:7,flexWrap:"wrap"}}>
     <label>Дата <input type="date" value={day} min={calendar.from} max={calendar.until} onChange={e=>setDay(e.target.value)}/></label>
     <label>Тип <select value={direction} onChange={e=>setDirection(e.target.value)}><option value="out">Расход</option><option value="in">Ожидаемое поступление</option></select></label>
     <label>Назначение <input value={label} maxLength={90} onChange={e=>setLabel(e.target.value)}/></label>
     <label>Сумма ₽ <input value={sum} inputMode="decimal" onChange={e=>setSum(e.target.value)}/></label>
     <button type="button" onClick={addPlan}>В план</button>
    </div>
    {planError&&<div role="alert">{planError}</div>}
    {plan.length===0?<div>Пока в календаре только остаток по выписке. Плановые суммы добавляются вручную и не сохраняются после закрытия вкладки.</div>:<>
      <div style={{fontWeight:700}}>Прогноз на {show(calendar.until)}: {rub(calendar.dates.at(-1)?.balance??statement.close)}</div>
      <ul>{calendar.dates.filter(d=>d.entries.length).map(d=><li key={d.day}>{show(d.day)} · прогноз {rub(d.balance)}
      <ul>{d.entries.map(p=><li key={p.id}>{p.label} · {rub(p.amount)} <button type="button" aria-label={"Убрать из плана: "+p.label} onClick={()=>setPlan(x=>x.filter(y=>y.id!==p.id))}>Убрать</button></li>)}</ul></li>)}</ul>
    </>}
   </div>}
  </>}
 </section>;
}
