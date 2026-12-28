import {useEffect,useState,useCallback,useRef} from "react";
import {supabase} from "../supabase";
import {fbsHatPilotTasks} from "./fbsHatPilot.mjs";
export type FbsHatTask={postingNumber:string;article:string;shipmentAt:string|null;status:string;needsSignature:boolean;signable:false;noLabelConfirmed:false};
export function useFbsHatPilot(enabled:boolean){
 const [tasks,setTasks]=useState<FbsHatTask[]|null>(null);
 const sequence=useRef(0);
 const reload=useCallback(async()=>{
  if(!enabled)return;
  const n=++sequence.current;
  try{const {data,error}=await supabase.functions.invoke("ozon-order-sync",{body:{action:"dashboard_fbs"}});
   if(error)throw error;
   const rows=fbsHatPilotTasks(data);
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
