import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";
type Run={snapshot_day:string;started_at:string;finished_at:string|null;status:string;requested_skus:number;returned_skus:number;row_count:number;expected_batches:number;completed_batches:number;error_summary:string|null};
type Current={attempt_status:string;attempt_at:string|null;attempt_finished_at:string|null;error_summary:string|null;refreshed_at:string|null;summary:{available:number;unknown_available_rows:number;locations:number;pickup_available:number;requested_skus:number;returned_skus:number;row_count:number;products:{sku:string;article:string|null;name:string|null;available:number;unknown:number}[]}|null};
const statusNames:Record<string,string>={running:"Выполняется",completed:"Завершена",failed:"Ошибка"};
const style:React.CSSProperties={border:0,borderRadius:10,padding:"10px 14px",fontWeight:700,cursor:"pointer"};
export default function OzonStockHistory(){
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
  const [attempt,setAttempt]=useState<Run|null>(null),[completed,setCompleted]=useState<Run|null>(null);
  const [current,setCurrent]=useState<Current|null>(null),[details,setDetails]=useState(false);
  const locked=useRef(false);
  const request=useCallback(async(action:"status"|"collect"|"refresh",silent=false)=>{
    if(locked.current)return;locked.current=true;if(!silent){setBusy(true);setMessage("");setError("");}
    try{
      if(action!=="status"){
        const {data,error:invokeError}=await supabase.functions.invoke("ozon-stock-history",{body:{action}});
        if(invokeError){
          const context=(invokeError as {context?:Response}).context;
          let code="";
          try{code=context&&typeof context.json==="function"?String((await context.json())?.error||""):""}catch{/* no body */}
          setError("Загрузка не завершена"+(code?" ("+code+")":"")+". Проверьте статус попытки.");
        }else if(data?.outcome==="completed"||data?.outcome==="already_completed"||data?.outcome==="in_progress"||data?.outcome==="refreshed"){
          setMessage(data.outcome==="refreshed"?"Текущие остатки обновлены.":data.outcome==="completed"?"Снимок сохранён.":data.outcome==="already_completed"?"Снимок за сегодня уже сохранён.":"Загрузка уже выполняется.");
        }else setError("Неожиданный ответ сервера.");
      }
      const {data,error:statusError}=await supabase.functions.invoke("ozon-stock-history",{body:{action:"status"}});
      if(statusError||!data||!("latestAttempt" in data))throw new Error("Не удалось получить статус загрузки.");
      setAttempt(data.latestAttempt);setCompleted(data.latestCompleted);setCurrent(data.current??null);
    }catch(e){if(!silent)setError(e instanceof Error?e.message:"Ошибка загрузки");}
    finally{locked.current=false;if(!silent)setBusy(false);}
  },[]);
  useEffect(()=>{void request("status",true);const timer=setInterval(()=>void request("status",true),60000);return()=>clearInterval(timer)},[request]);
  const age=current?.refreshed_at?Math.max(0,Math.floor((Date.now()-Date.parse(current.refreshed_at))/60000)):null;
  const fmt=(v:string)=>new Date(v).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"});
  return <div style={{background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:16,display:"grid",gap:10}}>
    <div><h3 style={{margin:0}}>История остатков FBO</h3><p style={{color:"#64748b",fontSize:13,margin:"6px 0"}}>Снимок всего каталога по складам Ozon. Не изменяет складской и финансовый учёт ERP. Один завершённый снимок на кабинет за московские сутки.</p></div>
    <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
      <button type="button" disabled={busy} onClick={()=>void request("collect")} style={{...style,background:"#005bff",color:"#fff"}}>{busy?"Выполняется…":"Загрузить остатки FBO"}</button>
      <button type="button" disabled={busy} onClick={()=>void request("status")} style={{...style,background:"#f1f5f9"}}>Проверить статус</button>
    </div>
    {message&&<div role="status">{message}</div>}
    {error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
    {attempt&&<div>Последняя попытка: {attempt.snapshot_day} — <b>{statusNames[attempt.status]||attempt.status}</b> · пакеты {attempt.completed_batches}/{attempt.expected_batches}{attempt.error_summary?" · "+attempt.error_summary:""}</div>}
    <div style={{borderTop:"1px solid #e2e8f0",paddingTop:10}}>
      <strong>Текущие остатки FBO</strong>
      <p style={{color:"#64748b",fontSize:12}}>Серверный сбор каждые 30 минут. Ручное обновление доступно для проверки. Последние успешные данные сохраняются при сбое.</p>
      <button type="button" disabled={busy} onClick={()=>void request("refresh")} style={{...style,background:"#005bff",color:"#fff",marginBottom:8}}>{busy?"Выполняется…":"Обновить текущие остатки"}</button>
      {current?.attempt_status==="failed"&&<p role="status" style={{color:"#b91c1c"}}>Последняя попытка не удалась: {current.error_summary||"ошибка"}. Показаны предыдущие данные.</p>}
      {current?.attempt_status==="running"&&<p>Выполняется обновление.</p>}
      {current?.refreshed_at&&current.summary?<div>
        <div>Обновлено: {fmt(current.refreshed_at)} МСК</div>
        {age!==null&&age>45&&<p style={{color:"#b45309"}}>Данные устарели ({age} мин.)</p>}
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:10,marginTop:8}}>
          {[["Доступно к продаже",current.summary.available],["SKU в ответе",current.summary.returned_skus],["SKU без строк",current.summary.requested_skus-current.summary.returned_skus],["Склады и ПВЗ",current.summary.locations],["Строк без количества",current.summary.unknown_available_rows]].map(([label,value])=><div key={label}><div style={{color:"#64748b",fontSize:12}}>{label}</div><strong>{value}</strong></div>)}
        </div>
        <button type="button" style={{...style,background:"#f1f5f9",marginTop:10}} onClick={()=>setDetails(x=>!x)}>{details?"Скрыть товары":"Остатки по товарам"}</button>
        {details&&<div style={{display:"grid",gap:6,marginTop:8}}>{current.summary.products.map(p=><div key={p.sku} style={{display:"flex",justifyContent:"space-between",gap:12,borderBottom:"1px solid #e2e8f0",padding:"6px 0"}}><span>{p.article||p.name||p.sku}</span><strong>{p.available}{p.unknown?" + неизвестно":""}</strong></div>)}</div>}
        <p style={{fontSize:12,color:"#64748b"}}>Отсутствующие SKU не равны нулю. ПВЗ включены в сумму доступных товаров, но не являются складами для поставок.</p>
      </div>:<p>Первое успешное оперативное обновление ещё не получено.</p>}
    </div>
    {completed&&<div style={{borderTop:"1px solid #e2e8f0",paddingTop:10}}>
      <strong>Последний завершённый снимок: {completed.snapshot_day}</strong>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:10,marginTop:8}}>
        {[[ "Запрошено SKU",completed.requested_skus],["SKU в ответе",completed.returned_skus],["Строк по складам",completed.row_count],["SKU без строк",completed.requested_skus-completed.returned_skus]].map(([label,value])=><div key={label}><div style={{color:"#64748b",fontSize:12}}>{label}</div><strong>{value}</strong></div>)}
      </div>
      <p style={{fontSize:12,color:"#64748b"}}>SKU без строк не считаются нулевыми остатками. Показатели спроса по кластерам не суммируются по складам. Статус автоматического сбора можно проверить по времени последнего снимка.</p>
    </div>}
  </div>;
}
