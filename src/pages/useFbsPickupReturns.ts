import {useCallback,useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import {summarizeFbsPickupReturns} from "./fbsPickupReturns.mjs";
export function useFbsPickupReturns(enabled:boolean){
 const [data,setData]=useState<unknown>(null),[failed,setFailed]=useState(false),[busy,setBusy]=useState(false);
 const seq=useRef(0),[now,setNow]=useState(Date.now());
 const reload=useCallback(async()=>{
  if(!enabled)return;const id=++seq.current;setBusy(true);
  try{const r=await supabase.rpc("erp_ozon_pickup_ready",{});if(r.error||!r.data)throw Error("Возвраты не подтверждены");
   if(id===seq.current){setData(r.data);setNow(Date.now());setFailed(false);}
  }catch{if(id===seq.current){setData(null);setFailed(true)}}finally{if(id===seq.current)setBusy(false)}
 },[enabled]);
 useEffect(()=>{if(!enabled){++seq.current;setData(null);setFailed(false);return;}const refresh=()=>{if(document.visibilityState==="visible"){setNow(Date.now());void reload()}};void reload();window.addEventListener("focus",refresh);document.addEventListener("visibilitychange",refresh);const timer=window.setInterval(refresh,120000);return()=>{++seq.current;window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",refresh);window.clearInterval(timer)}},[enabled,reload]);
 return {summary:summarizeFbsPickupReturns(enabled&&!failed?data:null,now),failed,busy,reload};
}
export type FbsPickupFeed=ReturnType<typeof useFbsPickupReturns>;
