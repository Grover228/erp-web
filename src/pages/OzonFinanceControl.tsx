import {useCallback,useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
type Summary={count:number;net:number;sales:number;commission:number;services:number;bonus?:number;residual:number;missing_commission:number;commission_conflicts:number;unclassified_rows:number;differing_rows:number;fees:{type_id:string;amount:number;count:number}[]};
type Day={day:string;refreshed_at:string;summary:Summary;ledger_count:number;ledger_net:number|string;ledger_commission:number|string;missing_in_erp:number;changed_in_erp:number;absent_from_api:number};
type State={status:string;attempt_at:string|null;refreshed_at:string|null;error_summary:string|null};
const rub=(cents:number)=>new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB"}).format(cents/100);
export default function OzonFinanceControl(){
 const [state,setState]=useState<State|null>(null),[days,setDays]=useState<Day[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[details,setDetails]=useState(false);
 const [endDay,setEndDay]=useState("");
 const [batchMessage,setBatchMessage]=useState("");
 const [month,setMonth]=useState(()=>{const now=new Date();const local=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit"}).formatToParts(now);const p=Object.fromEntries(local.map(x=>[x.type,x.value]));const d=new Date(p.year+"-"+p.month+"-01T00:00:00Z");d.setUTCMonth(d.getUTCMonth()-1);return d.toISOString().slice(0,7);});
 const [history,setHistory]=useState<{days:Day[];missing_days:string[];expected_days:number;from:string;to:string;batch_ends:string[]}|null>(null);
 const [historyMessage,setHistoryMessage]=useState("");
 const lock=useRef(false);
 const load=useCallback(async(sync=false,historicalEnd?:string)=>{
  if(lock.current)return;lock.current=true;if(sync){setBusy(true);setError("");setBatchMessage("");}
  try{
   if(sync){const r=await supabase.functions.invoke("ozon-finance-control",{body:historicalEnd?{action:"backfill",end_day:historicalEnd}:{action:"sync"}});
    if(r.error){const detail=await (r.error as {context?:Response}).context?.json().catch(()=>null);setError(String(detail?.error||r.error.message));}
    else if(historicalEnd)setBatchMessage(r.data?.outcome==="completed"?`Исторический пакет до ${historicalEnd} сохранён. Сводка ниже показывает текущие контрольные дни.`:"Пакет не подтверждён: "+String(r.data?.outcome??"неизвестный статус"));
   }
   const {data,error}=await supabase.functions.invoke("ozon-finance-control",{body:{action:"status"}});
   if(error||!Array.isArray(data?.days))throw Error("Не удалось получить финансовую сверку");
   setState(data.state??null);setDays(data.days);
  }catch(e){setError(e instanceof Error?e.message:"Ошибка загрузки");}
  finally{lock.current=false;setBusy(false);}
 },[]);
 useEffect(()=>{void load();const t=setInterval(()=>void load(),60000);return()=>clearInterval(t)},[load]);
 async function loadMonth(fill=false){
  if(lock.current)return;lock.current=true;setBusy(true);setHistoryMessage("");setHistory(null);
  const read=async()=>{
   const {data,error}=await supabase.functions.invoke("ozon-finance-control",{body:{action:"history_status",month}});
   if(error||!Array.isArray(data?.days)||!Array.isArray(data?.missing_days)||!Array.isArray(data?.batch_ends))throw Error("Не удалось получить сверку месяца");
   setHistory(data);return data as NonNullable<typeof history>;
  };
  try{
   let result=await read();
   if(fill){
    for(const end of result.batch_ends){
     const start=new Date(Date.parse(end+"T00:00:00Z")-6*86400000).toISOString().slice(0,10);
     if(!result.missing_days.some(d=>d>=start&&d<=end))continue;
     setHistoryMessage("Загрузка пакета до "+end+"…");
     const r=await supabase.functions.invoke("ozon-finance-control",{body:{action:"backfill",end_day:end}});
     if(r.error||r.data?.outcome!=="completed")throw Error("Пакет до "+end+" не подтверждён. Повторите загрузку позже; сохранённые дни не потеряны.");
     result=await read();
    }
   }
   setHistoryMessage(result.missing_days.length?"Не загружено дней: "+result.missing_days.length:"Все дни месяца получены. Проверьте расхождения ниже.");
  }catch(e){setHistoryMessage(e instanceof Error?e.message:"Ошибка сверки месяца");}
  finally{lock.current=false;setBusy(false);}
 }

 const total=days.reduce((a,d)=>({count:a.count+d.summary.count,net:a.net+d.summary.net,commission:a.commission+d.summary.commission,services:a.services+d.summary.services,bonus:a.bonus+(d.summary.bonus??0),residual:a.residual+d.summary.residual,missing:a.missing+d.missing_in_erp,changed:a.changed+d.changed_in_erp,absent:a.absent+d.absent_from_api}),{count:0,net:0,commission:0,services:0,bonus:0,residual:0,missing:0,changed:0,absent:0});
 return <section style={{background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:16,display:"grid",gap:10}}>
 <strong>Контроль финансов Ozon · последние 7 завершённых дней</strong>
 <div style={{fontSize:13,color:"#64748b"}}>Независимый регистр начислений API. Сверяется с действующим учётом по идентификаторам, не изменяет себестоимость, остатки и финансовые операции ERP. Сумма начислений не равна прибыли или поступлению в банк.</div>
 <button type="button" disabled={busy} onClick={()=>void load(true)} style={{border:0,borderRadius:10,padding:12,background:"#005bff",color:"#fff",fontWeight:700}}>{busy?"Загрузка…":"Обновить финансовую сверку"}</button>
 <div style={{display:"flex",flexWrap:"wrap",gap:8,alignItems:"center"}}><label>История: дата окончания 7-дневного периода <input type="date" value={endDay} onChange={e=>setEndDay(e.target.value)} disabled={busy}/></label><button type="button" disabled={busy||!endDay} onClick={()=>void load(true,endDay)}>Загрузить историю</button></div>
 {batchMessage&&<div role="status">{batchMessage}</div>}
 <div style={{borderTop:"1px solid #e2e8f0",paddingTop:12,display:"grid",gap:8}}>
 <strong>История и сверка за полный месяц</strong>
 <div style={{display:"flex",flexWrap:"wrap",gap:8,alignItems:"center"}}><input aria-label="Месяц сверки" type="month" value={month} disabled={busy} onChange={e=>{setMonth(e.target.value);setHistory(null);setHistoryMessage("");}}/><button type="button" disabled={busy||!month} onClick={()=>void loadMonth()}>Показать сверку</button><button type="button" disabled={busy||!month} onClick={()=>void loadMonth(true)}>Загрузить недостающие дни</button></div>
 <div style={{fontSize:12,color:"#64748b"}}>Только завершённые месяцы. Пакеты по 7 дней могут захватывать соседний месяц. История сохраняется в независимом регистре; проводки ERP и себестоимость не меняются.</div>
 {historyMessage&&<div role="status">{historyMessage}</div>}
 {history&&<div style={{display:"grid",gap:6}}>
 <b>{history.from} — {history.to}: {history.days.length} из {history.expected_days} дней</b>
 <div>Продажи: {rub(history.days.reduce((n,d)=>n+d.summary.sales,0))} · Услуги: {rub(history.days.reduce((n,d)=>n+d.summary.services,0))} · Бонусы: {rub(history.days.reduce((n,d)=>n+(d.summary.bonus??0),0))}</div>
 <details><summary>Детализация услуг по кодам Ozon</summary><div style={{overflowX:"auto"}}><table style={{width:"100%",fontSize:13}}><thead><tr><th>Код услуги</th><th>Начисления</th><th>Сумма</th></tr></thead><tbody>{Object.values(history.days.flatMap(d=>d.summary.fees).reduce<Record<string,{type_id:string;amount:number;count:number}>>((a,f)=>{const v=a[f.type_id]??={type_id:f.type_id,amount:0,count:0};v.amount+=f.amount;v.count+=f.count;return a;},{})).sort((a,b)=>a.amount-b.amount).map(f=><tr key={f.type_id}><td>{f.type_id}</td><td>{f.count}</td><td>{rub(f.amount)}</td></tr>)}</tbody></table></div><small>Названия услуг не подставляются без подтверждённого справочника Ozon.</small></details>
 {history.missing_days.length>0&&<div style={{color:"#92400e"}}>Неполный период: суммы только за загруженные дни.</div>}
 <div>Начисления API: {rub(history.days.reduce((n,d)=>n+d.summary.net,0))} · ERP: {rub(history.days.reduce((n,d)=>n+Math.round(Number(d.ledger_net)*100),0))}</div>
 <div>Комиссии API: {rub(history.days.reduce((n,d)=>n+d.summary.commission,0))} · ERP: {rub(history.days.reduce((n,d)=>n+Math.round(Number(d.ledger_commission)*100),0))}</div>
 <div>Нет в ERP: {history.days.reduce((n,d)=>n+d.missing_in_erp,0)} · изменены сумма/дата: {history.days.reduce((n,d)=>n+d.changed_in_erp,0)} · нет в API: {history.days.reduce((n,d)=>n+d.absent_from_api,0)}</div>
 <div>Дни с разницей комиссий: {history.days.filter(d=>d.summary.commission!==Math.round(Number(d.ledger_commission)*100)).length} · проблемные начисления API: {history.days.reduce((n,d)=>n+d.summary.differing_rows+d.summary.unclassified_rows+d.summary.missing_commission+d.summary.commission_conflicts,0)} (сумма признаков)</div>
 </div>}
 </div>
 {state?.refreshed_at&&<div>Последний сохранённый пакет: {new Date(state.refreshed_at).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} МСК</div>}
 {state?.status==="failed"&&<div role="alert" style={{color:"#b91c1c"}}>Последняя попытка: {state.error_summary}. Предыдущие данные сохранены.</div>}
 {error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
 {days.length>0?<><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:10}}>
 {([["Начислений",total.count],["После Ozon",rub(total.net)],["Комиссии",rub(total.commission)],["Услуги",rub(total.services)],["Отдельные бонусы",rub(total.bonus)],["Необъяснённая разница",rub(total.residual)],["Нет в ERP",total.missing],["Изменённые суммы/даты",total.changed],["Нет в ответе API",total.absent]] as const).map(([label,value])=><div key={label}><div style={{fontSize:12,color:"#64748b"}}>{label}</div><b>{value}</b></div>)}
 </div><p style={{fontSize:12,color:"#64748b"}}>Нераспознанные составляющие не распределяются искусственно. Перед переходом на новый учёт необходимо устранить расхождения и проверить закрывающие документы.</p>
 <button type="button" onClick={()=>setDetails(v=>!v)} style={{border:0,borderRadius:10,padding:10,background:"#f1f5f9"}}>{details?"Скрыть":"Сверка по дням"}</button>
 {details&&<div style={{overflowX:"auto"}}><table style={{width:"100%",minWidth:740,borderCollapse:"collapse",fontSize:12}}><thead><tr>{["Дата","API","ERP","Разница","Комиссии API","Комиссии ERP","Бонусы API","Новые","Изменены","Нет в API","Неразложено"].map(x=><th key={x} style={{textAlign:"right",padding:5}}>{x}</th>)}</tr></thead><tbody>{days.map(d=><tr key={d.day} style={{borderTop:"1px solid #e2e8f0"}}>{[d.day,rub(d.summary.net),rub(Math.round(Number(d.ledger_net)*100)),rub(d.summary.net-Math.round(Number(d.ledger_net)*100)),rub(d.summary.commission),rub(Math.round(Number(d.ledger_commission)*100)),rub(d.summary.bonus??0),d.missing_in_erp,d.changed_in_erp,d.absent_from_api,rub(d.summary.residual)].map((v,i)=><td key={i} style={{padding:5,textAlign:"right"}}>{v}</td>)}</tr>)}</tbody></table></div>}</>:<div>Первый контрольный сбор ещё не получен.</div>}
 </section>;
}
