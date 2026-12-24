import {supabase} from "../supabase";
import type {ActiveOperationTarget} from "./activeOperationTarget";
type Active={target:ActiveOperationTarget;name:string;detail:string};
export type Result={active:Active|null;paused:boolean;shiftOpen:boolean};
export async function readCurrent():Promise<Result>{
 const {data:{user},error}=await supabase.auth.getUser();if(error||!user)throw Error("Не подтверждён сотрудник.");
 const shift=await supabase.from("employee_shifts").select("id,is_paused").eq("user_id",user.id).eq("status","open").order("opened_at",{ascending:false}).limit(1).maybeSingle();
 if(shift.error)throw shift.error;
 if(!shift.data)return {active:null,paused:false,shiftOpen:false};
 const batches=await supabase.from("production_batches").select("id,batch_number,production_order_id,current_operation_order,started_at").eq("assigned_user_id",user.id).eq("status","in_progress").order("started_at",{ascending:false});
 if(batches.error)throw batches.error;
 const batch=batches.data?.[0];
 if(batch){
  const op=await supabase.from("production_order_operations").select("operation_name").eq("production_order_id",batch.production_order_id).eq("sort_order",batch.current_operation_order).maybeSingle();
  if(op.error)throw op.error;
  return {shiftOpen:true,paused:!!shift.data.is_paused,active:{target:{kind:"batch",id:batch.id,startedAt:batch.started_at,operationOrder:batch.current_operation_order},name:op.data?.operation_name||"Операция №"+(batch.current_operation_order||"?"),detail:"Пачка "+batch.batch_number}};
 }
 const orders=await supabase.from("production_orders").select("id,order_number,product:products(name)").in("status",["draft","ordered","in_progress"]).order("created_at",{ascending:false});
 if(orders.error)throw orders.error;
 const ids=(orders.data||[]).map(o=>o.id);
 if(!ids.length)return {active:null,paused:!!shift.data.is_paused,shiftOpen:true};
 const ops=await supabase.from("production_order_operations").select("id,production_order_id,operation_name,started_at").in("production_order_id",ids).eq("status","in_progress").eq("assigned_user_id",user.id).order("sort_order",{ascending:true});
 if(ops.error)throw ops.error;
 const c=ops.data?.find(o=>o.operation_name.toLowerCase().includes("раскро"));
 const order=orders.data?.find(o=>o.id===c?.production_order_id);
 const prod=order?.product as unknown as {name?:string}|{name?:string}[]|null;
 const productName=Array.isArray(prod)?prod[0]?.name:prod?.name;
 return {shiftOpen:true,paused:!!shift.data.is_paused,active:c&&order?{target:{kind:"cutting",id:c.id,startedAt:c.started_at},name:"Раскрой: "+(productName||"Изделие"),detail:"Заказ "+order.order_number}:null};
}
