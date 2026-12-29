import {useEffect,useState,useCallback,useRef} from "react";
import {readFbsBackground,subscribeFbsBackground} from "../integrations/fbsBackgroundRefresh";
import {callPilotTaskList} from "./FbsHatPilotTask";
export type FbsHatTask={postingNumber:string;article:string;shipmentAt:string|null;status:string;needsSignature:boolean;signable:boolean;documentId?:string|null;statusUnknown?:boolean;noLabelConfirmed:false};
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
   const rows:FbsHatTask[]=(await Promise.all(data.rows.map(async(r:any)=>{
    const s=states[r.posting_number];if(!s||s.stage==="ordinary_marked"||s.stage==="bound")return null;
    const base:FbsHatTask={postingNumber:r.posting_number,article:s.article??r.products?.[0]?.offer_id??"",shipmentAt:r.shipment_at??null,status:s.stage,needsSignature:true,signable:false,noLabelConfirmed:false};
    if(s.stage!=="signature")return base;
    // The task-list response deliberately never claims signability. Recheck
    // only an exact prepared candidate through the read-only status route.
    try{const p=await readFbsBackground("ozon-fbs-marking-readonly",{action:"pilot_order_status",postingNumber:base.postingNumber},force);
     if(p.error||p.data?.error||p.data?.postingNumber!==base.postingNumber||typeof p.data?.signable!=="boolean")throw Error("Статус маркировки не подтверждён");
     return {...base,status:p.data.stage,signable:p.data.stage==="signature"&&p.data.enabled===true&&p.data.signable===true&&typeof p.data.documentId==="string"&&p.data.documentId.length>0,documentId:p.data.documentId??null};
    }catch{return {...base,statusUnknown:true}}
   }))).filter((r):r is FbsHatTask=>!!r);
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
