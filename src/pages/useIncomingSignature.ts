import {useEffect,useRef,useState,useCallback} from 'react';
import {supabase} from '../supabase';
import {validNightFeed} from './edoNightReview.mjs';
import {readNextIncomingPreflights,type PreflightObservation} from './edoIncomingQueue.mjs';
import {incomingSignatureSummary,type IncomingSignatureSummary} from './incomingSignature.mjs';
export function useIncomingSignature(enabled:boolean,ownerId:string|null=null){
 const [data,setData]=useState<IncomingSignatureSummary|null>(null),[loading,setLoading]=useState(false);
 const serial=useRef(0),busy=useRef(false),observations=useRef<PreflightObservation>(new Map()),preflightOwner=useRef<string|null>(null),reader=useRef<AbortController|null>(null),lastAutoAt=useRef(0);
 const [preflighting,setPreflighting]=useState(false);
 const safeIdle=()=>document.visibilityState==='visible'&&!document.querySelector('dialog[open]');
 const reload=useCallback(async()=>{
  if(!enabled||!ownerId||busy.current)return;reader.current?.abort();reader.current=null;setPreflighting(false);if(preflightOwner.current!==ownerId){observations.current.clear();lastAutoAt.current=0;preflightOwner.current=ownerId;}busy.current=true;const n=++serial.current;setLoading(true);
  try{const r=await supabase.functions.invoke('edo-lite-archive',{body:{action:'metadata',offsets:{incoming:0}}});if(r.error)throw Error('archive');
   let triage=null,nightFeed=null;const base=incomingSignatureSummary(r.data,null);if(!base)throw Error('archive');
   if(base.count>0){const t=await supabase.functions.invoke('edo-crpt-november-review',{body:{action:'triage'}});if(!t.error)triage=t.data;const f=await supabase.functions.invoke('edo-audit-review-feed',{body:{action:'audit_feed'}});if(!f.error)nightFeed=f.data;}
   const next=incomingSignatureSummary(r.data,triage,nightFeed,observations.current);if(n===serial.current)setData(next);
   // No background source reads during approved manual signing/preparation/recovery, or an open modal.
   const active=!!next?.signable.length||!!next?.matrix?.groups.some(g=>g.signatureAvailable||g.preparationAvailable||g.recoveryAvailable||g.recoverySignatureAvailable||g.recoveryChild);
   if(n===serial.current&&next?.normalizedQueue&&next.triageKnown&&validNightFeed(nightFeed)&&!active&&safeIdle()&&Date.now()-lastAutoAt.current>=120000){
    const abort=new AbortController();reader.current=abort;
    const snapshot=next.normalizedQueue,archive=r.data;
    window.setTimeout(async()=>{
     const valid=()=>n===serial.current&&!abort.signal.aborted&&safeIdle()&&preflightOwner.current===ownerId;
     if(!valid())return;lastAutoAt.current=Date.now();setPreflighting(true);
     try{const results=await readNextIncomingPreflights(archive,snapshot,observations.current,async(endpoint,body)=>{if(!valid())return {error:'stopped'};return supabase.functions.invoke(endpoint,{body})},{limit:4,automatic:true,signal:abort.signal,canContinue:valid});if(valid()&&results){observations.current=results;setData(incomingSignatureSummary(archive,triage,nightFeed,results));}}finally{if(n===serial.current){setPreflighting(false);reader.current=null;}}
    },1200);
   }
  }catch{if(n===serial.current)setData(null)}finally{if(n===serial.current){setLoading(false);busy.current=false}}
 },[enabled,ownerId]);
 useEffect(()=>{if(!enabled||!ownerId){++serial.current;reader.current?.abort();observations.current.clear();lastAutoAt.current=0;preflightOwner.current=null;setData(null);setLoading(false);setPreflighting(false);return}
  const initial=window.setTimeout(()=>void reload(),0);const refresh=()=>{if(document.visibilityState==='visible')void reload()};
  const timer=setInterval(refresh,120000);window.addEventListener('focus',refresh);window.addEventListener('erp:signature-updated',refresh);document.addEventListener('visibilitychange',refresh);
  return()=>{++serial.current;reader.current?.abort();observations.current.clear();lastAutoAt.current=0;preflightOwner.current=null;busy.current=false;clearTimeout(initial);clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('erp:signature-updated',refresh);document.removeEventListener('visibilitychange',refresh)};
 },[enabled,ownerId,reload]);
 return {data:enabled&&preflightOwner.current===ownerId?data:null,loading,preflighting,reload};
}
