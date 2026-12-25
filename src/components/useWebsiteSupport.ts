import {useCallback,useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
export type SupportEvent={id:string;at:string;waiting:boolean};
export type SupportSummary={waitingDialogs:number;events:SupportEvent[]};
export function useWebsiteSupport(userId:string|null){
 const [summary,setSummary]=useState<SupportSummary|null>(null);
 const current=useRef(userId);current.current=userId;
 const generation=useRef(0);
 const load=useCallback(async ()=>{
  if(!userId)return;
  const request=++generation.current;
  try{
   const r=await supabase.rpc('erp_support_read_summary');
   if(r.error||r.data?.ok!==true||!Number.isSafeInteger(r.data.waitingDialogs)||r.data.waitingDialogs<0||!Array.isArray(r.data.events))throw Error();
   const events=r.data.events as SupportEvent[];
   if(events.length>4000||events.some(e=>typeof e.id!=='string'||!(/^[1-9][0-9]{0,18}$/).test(e.id)||!Number.isFinite(Date.parse(e.at))||typeof e.waiting!=='boolean')||events.filter(e=>e.waiting).length!==r.data.waitingDialogs)throw Error();
   if(current.current===userId&&generation.current===request)setSummary({waitingDialogs:r.data.waitingDialogs,events});
  }catch{if(current.current===userId&&generation.current===request)setSummary(null)}
 },[userId]);
 useEffect(()=>{setSummary(null);void load();const refresh=()=>{if(document.visibilityState==='visible')void load()};const timer=window.setInterval(refresh,60000);document.addEventListener('visibilitychange',refresh);return()=>{generation.current++;clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}},[load]);
 return {summary,load};
}
