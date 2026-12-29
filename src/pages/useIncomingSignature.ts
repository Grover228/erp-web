import {useEffect,useRef,useState,useCallback} from 'react';
import {supabase} from '../supabase';
import {incomingSignatureSummary,type IncomingSignatureSummary} from './incomingSignature.mjs';
import {validNightFeed} from './edoNightReview.mjs';
import {EDO_INCOMING_INTERVAL_MS,dueIncomingRead,deferUntilNoDialog} from '../integrations/edoBackgroundCore.mjs';
export function useIncomingSignature(enabled:boolean,ownerId:string|null=null){
 const [data,setData]=useState<IncomingSignatureSummary|null>(null),[loading,setLoading]=useState(false),[checkedAt,setCheckedAt]=useState<number|null>(null),[reviewedAt,setReviewedAt]=useState<number|null>(null),[failed,setFailed]=useState(false),[reviewComplete,setReviewComplete]=useState(false);
 const serial=useRef(0),busy=useRef(false),busyFull=useRef(false),queuedAfter=useRef(false),lastAttempt=useRef(0),queuedFull=useRef(false),snapshot=useRef<IncomingSignatureSummary|null>(null),reviewedFingerprint=useRef<string|null>(null);
 const refresh=useCallback(async(full:boolean,afterOperation=false)=>{
  if(!enabled||!ownerId)return;if(busy.current){if(full&&!busyFull.current)queuedFull.current=true;else if(afterOperation)queuedAfter.current=true;return}
  if(!full&&!afterOperation&&!dueIncomingRead(lastAttempt.current,Date.now(),document.visibilityState==='visible'&&!document.querySelector('dialog[open]')))return;
  busy.current=true;busyFull.current=full;lastAttempt.current=Date.now();const n=++serial.current;setLoading(true);
  try{
   const r=await supabase.functions.invoke('edo-lite-archive',{body:{action:'metadata',offsets:{incoming:0}}});if(r.error)throw Error('archive');
   const base=incomingSignatureSummary(r.data,null);if(!base)throw Error('archive');
   if(n!==serial.current||(!full&&document.querySelector("dialog[open]")))return;
   const key=(x:IncomingSignatureSummary|null)=>JSON.stringify(x?.docs.map(d=>[d.documentKey,d.status,d.needsOurSignature]).sort()??null);
   const fingerprint=key(base);
   // On first or changed pending membership only, perform one read-only review.
   // Unchanged metadata stays cheap; a failed/partial review requires an explicit retry.
   const review=full||reviewedFingerprint.current!==fingerprint;
   let next=base,complete=base.count===0;
   if(review&&base.count>0){
    let triage=null,nightFeed=null;const t=await supabase.functions.invoke('edo-crpt-november-review',{body:{action:'triage'}});if(!t.error)triage=t.data;
    const f=await supabase.functions.invoke('edo-audit-review-feed',{body:{action:'audit_feed'}});if(!f.error)nightFeed=f.data;
    next=incomingSignatureSummary(r.data,triage,nightFeed)??base;complete=next.triageKnown&&validNightFeed(nightFeed);
   }
   if(n!==serial.current||(!full&&document.querySelector("dialog[open]")))return;
   if(review){reviewedFingerprint.current=fingerprint;setReviewComplete(complete);setReviewedAt(Date.now())}
   else if(snapshot.current&&key(snapshot.current)===fingerprint)next=snapshot.current;
   else{setReviewComplete(false);setReviewedAt(null)}
   snapshot.current=next;setData(next);setCheckedAt(Date.now());setFailed(false);

  }catch{if(n===serial.current&&(full||!document.querySelector("dialog[open]")))setFailed(true)}
  finally{if(n===serial.current){busy.current=false;busyFull.current=false;setLoading(false);if(queuedFull.current){queuedFull.current=false;queuedAfter.current=false;void refresh(true)}else if(queuedAfter.current){queuedAfter.current=false;window.dispatchEvent(new Event("erp:edo-incoming-updated"))}}}
 },[enabled,ownerId]);
 const reload=useCallback(()=>refresh(true),[refresh]);
 useEffect(()=>{
  ++serial.current;busy.current=false;busyFull.current=false;queuedFull.current=false;queuedAfter.current=false;snapshot.current=null;reviewedFingerprint.current=null;lastAttempt.current=0;setData(null);setCheckedAt(null);setReviewedAt(null);setFailed(false);setReviewComplete(false);setLoading(false);
  if(!enabled||!ownerId)return;
  const notification=()=>void refresh(false);
  // Notification metadata only. Ordinary focus uses the 30-minute TTL, never triage/audit.
  const initial=window.setTimeout(notification,0);const timer=window.setInterval(notification,EDO_INCOMING_INTERVAL_MS);
  window.addEventListener('focus',notification);document.addEventListener('visibilitychange',notification);
  // Only actual EDO workflow events, not generic FBS/marking changes.
  const deferred=deferUntilNoDialog(()=>void refresh(false,true),{
   isOpen:()=>!!document.querySelector("dialog[open]"),
   observe:check=>{const observer=new MutationObserver(check);observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["open"]});return()=>observer.disconnect()}
  });
  const afterDocument=()=>deferred.request();window.addEventListener('erp:edo-incoming-updated',afterDocument);
  return()=>{++serial.current;busy.current=false;busyFull.current=false;queuedFull.current=false;queuedAfter.current=false;deferred.cancel();window.clearTimeout(initial);window.clearInterval(timer);window.removeEventListener('focus',notification);document.removeEventListener('visibilitychange',notification);window.removeEventListener('erp:edo-incoming-updated',afterDocument)};
 },[enabled,ownerId,refresh,reload]);
 return {data:enabled&&ownerId?data:null,loading,preflighting:false,reload,checkedAt,reviewedAt,failed,reviewComplete};
}
