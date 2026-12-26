import {useEffect,useRef,useState,useCallback} from 'react';
import {supabase} from '../supabase';
import {incomingSignatureSummary,type IncomingSignatureSummary} from './incomingSignature.mjs';
export function useIncomingSignature(enabled:boolean){
 const [data,setData]=useState<IncomingSignatureSummary|null>(null),[loading,setLoading]=useState(false);
 const serial=useRef(0),busy=useRef(false);
 const reload=useCallback(async()=>{
  if(!enabled||busy.current)return;busy.current=true;const n=++serial.current;setLoading(true);
  try{const r=await supabase.functions.invoke('edo-lite-archive',{body:{action:'metadata',offsets:{incoming:0}}});if(r.error)throw Error('archive');
   let triage=null,nightFeed=null;const base=incomingSignatureSummary(r.data,null);if(!base)throw Error('archive');
   if(base.count>0){const t=await supabase.functions.invoke('edo-crpt-november-review',{body:{action:'triage'}});if(!t.error)triage=t.data;const f=await supabase.functions.invoke('edo-audit-review-feed',{body:{action:'audit_feed'}});if(!f.error)nightFeed=f.data;}
   const next=incomingSignatureSummary(r.data,triage,nightFeed);if(n===serial.current)setData(next);
  }catch{if(n===serial.current)setData(null)}finally{if(n===serial.current){setLoading(false);busy.current=false}}
 },[enabled]);
 useEffect(()=>{if(!enabled){++serial.current;setData(null);setLoading(false);return}
  const initial=window.setTimeout(()=>void reload(),0);const refresh=()=>{if(document.visibilityState==='visible')void reload()};
  const timer=setInterval(refresh,120000);window.addEventListener('focus',refresh);window.addEventListener('erp:signature-updated',refresh);document.addEventListener('visibilitychange',refresh);
  return()=>{++serial.current;busy.current=false;clearTimeout(initial);clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('erp:signature-updated',refresh);document.removeEventListener('visibilitychange',refresh)};
 },[enabled,reload]);
 return {data:enabled?data:null,loading,reload};
}
