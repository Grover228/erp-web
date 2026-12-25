import {useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import {summarizeFbsBell,shiftBellCount} from "./bellActionSummary.mjs";
export function useBellActions(userId:string|null){
 const [fbs,setFbs]=useState<{total:number|null;newCount:number|null}>({total:null,newCount:null}),[shift,setShift]=useState<number|null>(null);
 const seq=useRef(0);
 useEffect(()=>{
  if(!userId){setFbs({total:null,newCount:null});setShift(null);return;}
  const refresh=async()=>{
   if(document.visibilityState!=="visible")return;
   const id=++seq.current;
   const [orders,shifts]=await Promise.allSettled([
     supabase.functions.invoke("ozon-order-sync",{body:{action:"dashboard_fbs"}}),
     supabase.from("employee_shifts").select("opened_at").eq("user_id",userId).eq("status","open").is("closed_at",null).limit(2)
   ]);
   if(id!==seq.current)return;
   setFbs(orders.status==="fulfilled"&&!orders.value.error?summarizeFbsBell(orders.value.data):{total:null,newCount:null});
   setShift(shifts.status==="fulfilled"&&!shifts.value.error?shiftBellCount(shifts.value.data):null);
  };
  void refresh();window.addEventListener("focus",refresh);document.addEventListener("visibilitychange",refresh);const timer=window.setInterval(refresh,120000);
  return()=>{++seq.current;window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",refresh);window.clearInterval(timer)};
 },[userId]);
 return {fbs,shift};
}
