import { useRef, useState } from "react";
import { supabase } from "../supabase";
type Run={snapshot_day:string;started_at:string;finished_at:string|null;status:string;requested_skus:number;returned_skus:number;row_count:number;expected_batches:number;completed_batches:number;error_summary:string|null};
const statusNames:Record<string,string>={running:"Выполняется",completed:"Завершена",failed:"Ошибка"};
const style:React.CSSProperties={border:0,borderRadius:10,padding:"10px 14px",fontWeight:700,cursor:"pointer"};
export default function OzonStockHistory(){
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
  const [attempt,setAttempt]=useState<Run|null>(null),[completed,setCompleted]=useState<Run|null>(null);
  const locked=useRef(false);
  async function request(action:"status"|"collect"){
    if(locked.current)return;locked.current=true;setBusy(true);setMessage("");setError("");
    try{
      if(action==="collect"){
        const {data,error:invokeError}=await supabase.functions.invoke("ozon-stock-history",{body:{action}});
        if(invokeError){
          const context=(invokeError as {context?:Response}).context;
          let code="";
          try{code=context&&typeof context.json==="function"?String((await context.json())?.error||""):""}catch{/* no body */}
          setError("Загрузка не завершена"+(code?" ("+code+")":"")+". Проверьте статус попытки.");
        }else if(data?.outcome==="completed"||data?.outcome==="already_completed"||data?.outcome==="in_progress"){
          setMessage(data.outcome==="completed"?"Снимок сохранён.":data.outcome==="already_completed"?"Снимок за сегодня уже сохранён.":"Загрузка уже выполняется.");
        }else setError("Неожиданный ответ сервера.");
      }
      const {data,error:statusError}=await supabase.functions.invoke("ozon-stock-history",{body:{action:"status"}});
      if(statusError||!data||!("latestAttempt" in data))throw new Error("Не удалось получить статус загрузки.");
      setAttempt(data.latestAttempt);setCompleted(data.latestCompleted);
    }catch(e){setError(e instanceof Error?e.message:"Ошибка загрузки");}
    finally{locked.current=false;setBusy(false);}
  }
  return <div style={{background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:16,display:"grid",gap:10}}>
    <div><h3 style={{margin:0}}>История остатков FBO</h3><p style={{color:"#64748b",fontSize:13,margin:"6px 0"}}>Снимок всего каталога по складам Ozon. Не изменяет складской и финансовый учёт ERP. Один завершённый снимок на кабинет за московские сутки.</p></div>
    <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
      <button type="button" disabled={busy} onClick={()=>void request("collect")} style={{...style,background:"#005bff",color:"#fff"}}>{busy?"Выполняется…":"Загрузить остатки FBO"}</button>
      <button type="button" disabled={busy} onClick={()=>void request("status")} style={{...style,background:"#f1f5f9"}}>Проверить статус</button>
    </div>
    {message&&<div role="status">{message}</div>}
    {error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
    {attempt&&<div>Последняя попытка: {attempt.snapshot_day} — <b>{statusNames[attempt.status]||attempt.status}</b> · пакеты {attempt.completed_batches}/{attempt.expected_batches}{attempt.error_summary?" · "+attempt.error_summary:""}</div>}
    {completed&&<div style={{borderTop:"1px solid #e2e8f0",paddingTop:10}}>
      <strong>Последний завершённый снимок: {completed.snapshot_day}</strong>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:10,marginTop:8}}>
        {[[ "Запрошено SKU",completed.requested_skus],["SKU в ответе",completed.returned_skus],["Строк по складам",completed.row_count],["SKU без строк",completed.requested_skus-completed.returned_skus]].map(([label,value])=><div key={label}><div style={{color:"#64748b",fontSize:12}}>{label}</div><strong>{value}</strong></div>)}
      </div>
      <p style={{fontSize:12,color:"#64748b"}}>SKU без строк не считаются нулевыми остатками. Показатели спроса по кластерам не суммируются по складам. Статус автоматического сбора можно проверить по времени последнего снимка.</p>
    </div>}
  </div>;
}
