import {useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import {readFbsBackground,subscribeFbsBackground} from "../integrations/fbsBackgroundRefresh";
import {summarizeFbsBell,shiftBellCount} from "./bellActionSummary.mjs";
export function useBellActions(userId:string|null){
 const [fbs,setFbs]=useState<{total:number|null;newCount:number|null}>({total:null,newCount:null}),[shift,setShift]=useState<number|null>(null);
 const seq=useRef(0);
 useEffect(()=>{
  if(!userId){setFbs({total:null,newCount:null});setShift(null);return;}
  const generation=++seq.current;
  const refreshFbs=async()=>{
   if(document.visibilityState!=="visible")return;
   try{const orders=await readFbsBackground("ozon-order-sync",{action:"dashboard_fbs"});
    if(generation===seq.current)setFbs(!orders.error?summarizeFbsBell(orders.data):{total:null,newCount:null});
   }catch{if(generation===seq.current)setFbs({total:null,newCount:null});}
  };
  const refreshShift=async()=>{
   if(document.visibilityState!=="visible")return;
   try{const shifts=await supabase.from("employee_shifts").select("opened_at").eq("user_id",userId).eq("status","open").is("closed_at",null).limit(2);
    if(generation===seq.current)setShift(!shifts.error?shiftBellCount(shifts.data):null);
   }catch{if(generation===seq.current)setShift(null);}
  };
  void refreshFbs();void refreshShift();const unsubscribe=subscribeFbsBackground(()=>void refreshFbs());
  window.addEventListener("erp:fbs-manual-refresh",refreshFbs);window.addEventListener("focus",refreshShift);document.addEventListener("visibilitychange",refreshShift);const timer=window.setInterval(refreshShift,120000);
  return()=>{++seq.current;unsubscribe();window.removeEventListener("erp:fbs-manual-refresh",refreshFbs);window.removeEventListener("focus",refreshShift);document.removeEventListener("visibilitychange",refreshShift);window.clearInterval(timer)};
 },[userId]);
 return {fbs,shift};
}
