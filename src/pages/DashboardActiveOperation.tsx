import {useEffect,useState} from "react";
import {useTaskDisclosure} from "./useTaskDisclosure";
import {supabase} from "../supabase";
import {elapsedOperation,type ActiveOperationTarget} from "./activeOperationTarget";
import {readCurrent,type Result} from "./activeOperationRead";
export default function DashboardActiveOperation({openShift,openScanner,startCutting}:{openShift:(target?:ActiveOperationTarget)=>void;openScanner:()=>void;startCutting:()=>void}){
 const [data,setData]=useState<Result|null>(null),[failed,setFailed]=useState(false),[now,setNow]=useState(Date.now());
 useEffect(()=>{let gone=false,busy=false;async function read(){if(busy)return;busy=true;try{const result=await readCurrent();if(!gone){setData(result);setFailed(false);}}catch{if(!gone){setData(null);setFailed(true);}}finally{busy=false;}}void read();const timer=window.setInterval(()=>void read(),15000);const tick=window.setInterval(()=>setNow(Date.now()),1000);const visible=()=>{if(!document.hidden)void read();};document.addEventListener("visibilitychange",visible);window.addEventListener("focus",visible);return()=>{gone=true;clearInterval(timer);clearInterval(tick);document.removeEventListener("visibilitychange",visible);window.removeEventListener("focus",visible);};},[]);
 const [startBusy,setStartBusy]=useState(false);
 async function start(action:()=>void){if(startBusy)return;setStartBusy(true);try{const latest=await readCurrent();setData(latest);if(latest.shiftOpen&&!latest.paused&&!latest.active)action();else if(!latest.shiftOpen||latest.paused)openShift();}catch{setFailed(true);setData(null);}finally{setStartBusy(false);}}
 const active=data?.active;
 const {open,toggle}=useTaskDisclosure(!!active||failed);
 return <section aria-label="Моя текущая операция" className="production-fbs-tasks" style={{display:"grid",gap:open?8:0,padding:open?undefined:0}}>
  <button type="button" aria-expanded={open} onClick={toggle} style={{display:"flex",justifyContent:"space-between",gap:8,alignItems:"center",width:"100%",padding:"8px 12px",borderRadius:9,border:"1px solid #cbd5e1",background:"#fff",textAlign:"left",fontWeight:700}}><span>Моя операция: {active?active.name:data?"нет активной операции":failed?"не подтверждена":"проверяю…"}</span><span>{open?"⌃":"⌄"}</span></button>
  {open&&<div style={{display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:8}}>
   <div><b>Моя текущая операция</b><div style={{fontWeight:700,marginTop:4}}>{active?active.name:data?"Нет активной операции":failed?"Не удалось проверить":"Проверяю…"}</div>{active&&<small>{active.detail}</small>}</div>
   {active&&<strong style={{fontVariantNumeric:"tabular-nums"}}>{data?.paused?"На паузе":elapsedOperation(active.target.startedAt,now)}</strong>}
   {active||!data?.shiftOpen||data?.paused?<button type="button" style={{padding:"9px 12px",borderRadius:9,border:"1px solid #cbd5e1",fontWeight:700,background:active&&!data?.paused?"#005bff":"#fff",color:active&&!data?.paused?"#fff":"#0f172a"}} onClick={()=>openShift(active&&!data?.paused?active.target:undefined)}>{active&&!data?.paused?"Закончить работу":"Моя смена"}</button>:<div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button type="button" disabled={startBusy} onClick={()=>void start(openScanner)}>Сканировать пачку</button><button type="button" disabled={startBusy} onClick={()=>void start(startCutting)}>Начать раскрой</button></div>}
  </div>}
 </section>
}
