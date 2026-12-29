import {useEffect,useState,useCallback,useRef} from "react";
import {readFbsBackground,subscribeFbsBackground} from "../integrations/fbsBackgroundRefresh";
import {callPilotTaskList} from "./FbsHatPilotTask";
export type FbsHatTask={postingNumber:string;article:string;shipmentAt:string|null;status:string;needsSignature:boolean;signable:false;noLabelConfirmed:false};
export function useFbsHatPilot(enabled:boolean){
 const [tasks,setTasks]=useState<FbsHatTask[]|null>(null);
 const sequence=useRef(0);
 const load=useCallback(async(force=false)=>{
  if(!enabled)return;
  const n=++sequence.current;
  try{const {data,error}=await readFbsBackground("ozon-order-sync",{action:"dashboard_fbs"},force);
   if(error)throw error;
   if(data?.fresh!==true||!Array.isArray(data.rows)||data.total!==data.rows.length)throw Error("Заказы не подтверждены");
   const states=await callPilotTaskList(data.rows.map((r:any)=>r.posting_number),force);
   const rows:FbsHatTask[]=data.rows.flatMap((r:any)=>{const s=states[r.posting_number];return s&&s.stage!=="ordinary_marked"&&s.stage!=="bound"?[{postingNumber:r.posting_number,article:s.article??r.products?.[0]?.offer_id??"",shipmentAt:r.shipment_at??null,status:s.stage,needsSignature:true,signable:false,noLabelConfirmed:false}]:[]});
   if(sequence.current===n)setTasks(rows);
  }catch{if(sequence.current===n)setTasks(null);}
 },[enabled]);
 useEffect(()=>{if(!enabled){++sequence.current;setTasks(null);return}
  const refresh=()=>{if(document.visibilityState==="visible")void load(false)};
  const changed=()=>{if(document.visibilityState==="visible")void load(false)};
  void load(false);const unsubscribe=subscribeFbsBackground(refresh);window.addEventListener("erp:signature-updated",changed);window.addEventListener("erp:fbs-manual-refresh",refresh);
  return()=>{++sequence.current;unsubscribe();window.removeEventListener("erp:fbs-manual-refresh",refresh);window.removeEventListener("erp:signature-updated",changed)};
 },[enabled,load]);
 const reload=useCallback(()=>load(true),[load]);
 return {tasks:enabled?tasks:null,reload};
}
