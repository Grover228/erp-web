import {useEffect,useState,useCallback,useRef} from "react";
import {supabase} from "../supabase";
import {callPilotTaskList} from "./FbsHatPilotTask";
export type FbsHatTask={postingNumber:string;article:string;shipmentAt:string|null;status:string;needsSignature:boolean;signable:false;noLabelConfirmed:false};
export function useFbsHatPilot(enabled:boolean){
 const [tasks,setTasks]=useState<FbsHatTask[]|null>(null);
 const sequence=useRef(0);
 const reload=useCallback(async()=>{
  if(!enabled)return;
  const n=++sequence.current;
  try{const {data,error}=await supabase.functions.invoke("ozon-order-sync",{body:{action:"dashboard_fbs"}});
   if(error)throw error;
   if(data?.fresh!==true||!Array.isArray(data.rows)||data.total!==data.rows.length)throw Error("Заказы не подтверждены");
   const states=await callPilotTaskList(data.rows.map((r:any)=>r.posting_number));
   const rows:FbsHatTask[]=data.rows.flatMap((r:any)=>{const s=states[r.posting_number];return s&&s.stage!=="ordinary_marked"&&s.stage!=="bound"?[{postingNumber:r.posting_number,article:s.article??r.products?.[0]?.offer_id??"",shipmentAt:r.shipment_at??null,status:s.stage,needsSignature:true,signable:false,noLabelConfirmed:false}]:[]});
   if(sequence.current===n)setTasks(rows);
  }catch{if(sequence.current===n)setTasks(null);}
 },[enabled]);
 useEffect(()=>{if(!enabled){++sequence.current;setTasks(null);return}
  const refresh=()=>{if(document.visibilityState==="visible")void reload()};
  void reload();window.addEventListener("focus",refresh);document.addEventListener("visibilitychange",refresh);window.addEventListener("erp:signature-updated",refresh); 
  const timer=window.setInterval(refresh,60000);
  return ()=>{++sequence.current;window.clearInterval(timer);window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",refresh);window.removeEventListener("erp:signature-updated",refresh)};
 },[enabled,reload]);
 return {tasks:enabled?tasks:null,reload};
}
