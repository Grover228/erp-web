import {useEffect,useState} from "react";
import {useTaskDisclosure} from "./useTaskDisclosure";
import {supabase} from "../supabase";
import {elapsedOperation,type ActiveOperationTarget} from "./activeOperationTarget";
type Active={target:ActiveOperationTarget;name:string;detail:string};
type Result={active:Active|null;paused:boolean};
async function readCurrent():Promise<Result>{
 const {data:{user},error}=await supabase.auth.getUser();if(error||!user)throw Error("Не подтверждён сотрудник.");
 const shift=await supabase.from("employee_shifts").select("id,is_paused").eq("user_id",user.id).eq("status","open").order("opened_at",{ascending:false}).limit(1).maybeSingle();
 if(shift.error)throw shift.error;
 if(!shift.data)return {active:null,paused:false};
 const batches=await supabase.from("production_batches").select("id,batch_number,production_order_id,current_operation_order,started_at").eq("assigned_user_id",user.id).eq("status","in_progress").order("started_at",{ascending:false});
 if(batches.error)throw batches.error;
 const batch=batches.data?.[0];
 if(batch){
  const op=await supabase.from("production_order_operations").select("operation_name").eq("production_order_id",batch.production_order_id).eq("sort_order",batch.current_operation_order).maybeSingle();
  if(op.error)throw op.error;
  return {paused:!!shift.data.is_paused,active:{target:{kind:"batch",id:batch.id,startedAt:batch.started_at,operationOrder:batch.current_operation_order},name:op.data?.operation_name||"Операция №"+(batch.current_operation_order||"?"),detail:"Пачка "+batch.batch_number}};
 }
 const orders=await supabase.from("production_orders").select("id,order_number,product:products(name)").in("status",["draft","ordered","in_progress"]).order("created_at",{ascending:false});
 if(orders.error)throw orders.error;
 const ids=(orders.data||[]).map(o=>o.id);
 if(!ids.length)return {active:null,paused:!!shift.data.is_paused};
 const ops=await supabase.from("production_order_operations").select("id,production_order_id,operation_name,started_at").in("production_order_id",ids).eq("status","in_progress").eq("assigned_user_id",user.id).order("sort_order",{ascending:true});
 if(ops.error)throw ops.error;
 const c=ops.data?.find(o=>o.operation_name.toLowerCase().includes("раскро"));
 const order=orders.data?.find(o=>o.id===c?.production_order_id);
 const prod=order?.product as unknown as {name?:string}|{name?:string}[]|null;
 const productName=Array.isArray(prod)?prod[0]?.name:prod?.name;
 return {paused:!!shift.data.is_paused,active:c&&order?{target:{kind:"cutting",id:c.id,startedAt:c.started_at},name:"Раскрой: "+(productName||"Изделие"),detail:"Заказ "+order.order_number}:null};
}
export default function DashboardActiveOperation({openShift}:{openShift:(target?:ActiveOperationTarget)=>void}){
 const [data,setData]=useState<Result|null>(null),[failed,setFailed]=useState(false),[now,setNow]=useState(Date.now());
 useEffect(()=>{let gone=false,busy=false;async function read(){if(busy)return;busy=true;try{const result=await readCurrent();if(!gone){setData(result);setFailed(false);}}catch{if(!gone){setData(null);setFailed(true);}}finally{busy=false;}}void read();const timer=window.setInterval(()=>void read(),15000);const tick=window.setInterval(()=>setNow(Date.now()),1000);const visible=()=>{if(!document.hidden)void read();};document.addEventListener("visibilitychange",visible);window.addEventListener("focus",visible);return()=>{gone=true;clearInterval(timer);clearInterval(tick);document.removeEventListener("visibilitychange",visible);window.removeEventListener("focus",visible);};},[]);
 const active=data?.active;
 const {open,toggle}=useTaskDisclosure(!!active||failed);
 return <section aria-label="Моя текущая операция" className="production-fbs-tasks" style={{display:"grid",gap:open?8:0,padding:open?undefined:0}}>
  <button type="button" aria-expanded={open} onClick={toggle} style={{display:"flex",justifyContent:"space-between",gap:8,alignItems:"center",width:"100%",padding:"8px 12px",borderRadius:9,border:"1px solid #cbd5e1",background:"#fff",textAlign:"left",fontWeight:700}}><span>Моя операция: {active?active.name:data?"нет активной операции":failed?"не подтверждена":"проверяю…"}</span><span>{open?"⌃":"⌄"}</span></button>
  {open&&<div style={{display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:8}}>
   <div><b>Моя текущая операция</b><div style={{fontWeight:700,marginTop:4}}>{active?active.name:data?"Нет активной операции":failed?"Не удалось проверить":"Проверяю…"}</div>{active&&<small>{active.detail}</small>}</div>
   {active&&<strong style={{fontVariantNumeric:"tabular-nums"}}>{data?.paused?"На паузе":elapsedOperation(active.target.startedAt,now)}</strong>}
   <button type="button" style={{padding:"9px 12px",borderRadius:9,border:"1px solid #cbd5e1",fontWeight:700,background:active&&!data?.paused?"#005bff":"#fff",color:active&&!data?.paused?"#fff":"#0f172a"}} onClick={()=>openShift(active&&!data?.paused?active.target:undefined)}>{active&&!data?.paused?"Закончить работу":"Моя смена"}</button>
  </div>}
 </section>
}
