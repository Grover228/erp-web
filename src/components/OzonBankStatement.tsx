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

export default function OzonBankStatement({statement,onStatement,onPayouts}:{statement:StatementPreview|null;onStatement:(v:StatementPreview|null)=>void;onPayouts:()=>void}){
 const [entryOpen,setEntryOpen]=useState(false);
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
   setPlan(p=>[...p,{id:++sequence.current,day,label:label.trim(),amount:direction==="in"?amount:-amount}]);setLabel("");setSum("");setEntryOpen(false);
  }catch(err){setPlanError(err instanceof Error?err.message:"Проверьте данные.");}
 }
 const stats=calendar?.dates.flatMap(d=>d.entries)??[];
 const incoming=stats.reduce((s,r)=>s+Math.max(r.amount,0),0),outgoing=stats.reduce((s,r)=>s+Math.max(-r.amount,0),0);
 const amountBox={...style,background:"#f8fafc",gap:4};
 const planDays=calendar?.dates.filter(d=>d.entries.length)??[];
 const openFile=<label style={{display:"grid",gap:5}}>Загрузить выписку Excel<input type="file" accept=".xlsx" multiple disabled={busy} onChange={e=>void load(e)}/></label>;
 return <section aria-label="Календарь денег" style={{display:"grid",gap:14,color:"#0f172a"}}>
  <div style={{display:"grid",gap:8,gridTemplateColumns:"repeat(auto-fit,minmax(165px,1fr))"}}>
   <div style={amountBox}><span>На счёте по выписке</span><b style={{fontSize:22}}>{statement?rub(statement.close):"—"}</b><small>{statement?"На "+show(statement.to):"Загрузите выписку"}</small></div>
   <div style={amountBox}><span>Ожидаем за 14 дней</span><b style={{fontSize:22}}>{incoming?rub(incoming):"—"}</b><small>{incoming?"По вашему плану":"Нет сумм в плане"}</small></div>
   <div style={amountBox}><span>Нужно оплатить</span><b style={{fontSize:22}}>{outgoing?rub(outgoing):"—"}</b><small>{outgoing?"По вашему плану":"Нет сумм в плане"}</small></div>
  </div>
  {!statement&&<div style={style}>{openFile}<small>Файл из Ozon Банка. Загрузка не меняет учёт.</small></div>}
  {busy&&<div role="status">Читаем выписку…</div>}
  {message&&<div role="alert">{message}</div>}
  <div style={style}>
   <div style={{display:"flex",gap:8,justifyContent:"space-between",alignItems:"center",flexWrap:"wrap"}}>
    <strong>План на 14 дней</strong>
    <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
     <button type="button" onClick={onPayouts}>Выплаты Ozon</button>
     <button type="button" disabled={!calendar} aria-expanded={entryOpen} onClick={()=>setEntryOpen(v=>!v)}>{entryOpen?"Закрыть форму":"Добавить в план"}</button>
    </div>
   </div>
   {statement&&statement.to<today&&<small>Остаток на {show(statement.to)}. Операции после этой даты не учтены.</small>}
   {!planDays.length&&<div>{!statement?"После загрузки выписки здесь появится прогноз.":"План пока пуст. Добавьте ожидаемую выплату или предстоящий расход."}</div>}
   {entryOpen&&calendar&&<div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"end"}}>
    <label style={{display:"grid"}}>Дата<input type="date" value={day} min={calendar.from} max={calendar.until} onChange={e=>setDay(e.target.value)}/></label>
    <label style={{display:"grid"}}>Тип<select value={direction} onChange={e=>setDirection(e.target.value)}><option value="out">Расход</option><option value="in">Поступление</option></select></label>
    <label style={{display:"grid"}}>Что за платёж<input value={label} maxLength={90} onChange={e=>setLabel(e.target.value)}/></label>
    <label style={{display:"grid"}}>Сумма ₽<input value={sum} inputMode="decimal" onChange={e=>setSum(e.target.value)}/></label>
    <button type="button" onClick={addPlan}>Добавить</button>
   </div>}
   {planError&&<div role="alert">{planError}</div>}
   {planDays.length>0&&<>
    <ul>{planDays.map(d=><li key={d.day}><b>{show(d.day)}</b> · после платежей {rub(d.balance)}
     <ul>{d.entries.map(r=><li key={r.id}>{r.label} · {rub(r.amount)} <button type="button" aria-label={"Убрать из плана: "+r.label} onClick={()=>setPlan(x=>x.filter(y=>y.id!==r.id))}>Убрать</button></li>)}</ul></li>)}</ul>
    <div><b>Прогноз остатка: {rub(calendar?.dates.at(-1)?.balance??0)}</b> на {calendar?show(calendar.until):""}</div>
   </>}
   <small>План не создаёт платежей и не сохраняется после закрытия вкладки.</small>
  </div>
  {statement&&totals&&<details style={style}>
   <summary style={{cursor:"pointer",fontWeight:650}}>Выписка и операции</summary>
   <div style={{display:"grid",gap:8,marginTop:10}}>
    <div>Счёт •• {statement.account.slice(-4)} · {show(statement.from)} – {show(statement.to)}. Операций: {statement.entries.length}. Повторов исключено: {statement.duplicates}.</div>
    {statement.gap&&<div role="alert">Между выписками есть пропущенные даты.</div>}
    <div>Ozon: {rub(totals.ozon)} · Прочие поступления: {rub(totals.otherIncome)} · Свои переводы: {rub(totals.own)} · Прочие списания: {rub(totals.expense)}</div>
    {openFile}
    <button type="button" disabled={busy} onClick={()=>{setSources([]);onStatement(null);setPlan([]);setMessage("");setEntryOpen(false);}}>Очистить выписки и план</button>
    <ul>{statement.entries.slice(-60).reverse().map(r=><li key={r.id}>{show(r.posted)} · № {r.doc} · {rub(r.amount)} · {{ozon:"Ozon",own:"Свой перевод",otherIncome:"Прочее поступление",expense:"Прочее списание"}[r.kind]}</li>)}</ul>
   </div>
  </details>}
 </section>;
}
