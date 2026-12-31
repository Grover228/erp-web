import {deriveActiveSignature,retainLastKnownReady} from "./activeSignatureQueue.mjs";
import {useHistoricalSignature} from "./useHistoricalSignature";
import {useFbsHatPilot} from "./useFbsHatPilot";
import {consolidateSignatureQueue} from './unifiedSignatureQueue.mjs';
import {useCallback,useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import {useUpdList} from "./OzonFboUpdPanel";
import {useIncomingSignature} from './useIncomingSignature';
import {includeIncomingSignature} from './incomingSignature.mjs';
import {summarizeSignaturePriority} from "./signaturePriority.mjs";
export type ChzSignatureDocument={id:string;status:string;code_count:number;external_id?:string;upstream_status?:string;detail?:string;created_at:string};
export type ChzSignatureQueue={queued:number;awaitingSignature:number;documents:ChzSignatureDocument[];writeEnabled:boolean;submitEnabled:boolean};
export function useSignaturePriority(enabled:boolean,ownerId:string|null=null){
 const fbsPilot=useFbsHatPilot(enabled);
 const edo=useUpdList(enabled,false);
 const incoming=useIncomingSignature(enabled,ownerId);
 const historical=useHistoricalSignature(enabled,ownerId);
 const [data,setData]=useState<ChzSignatureQueue|null>(null),[error,setError]=useState("");
 const request=useRef(0);
 const lastReady=useRef<{owner:string|null;counts:Record<string,number>}>({owner:null,counts:{}});
 if(lastReady.current.owner!==ownerId||!enabled)lastReady.current={owner:ownerId,counts:{}};
 const reload=useCallback(async()=>{
  if(!enabled)return null;
  const id=++request.current;
  try{
   const r=await supabase.functions.invoke("chz-intro-queue",{body:{action:"list"}});
   const d=r.data;
   if(r.error||d?.error||!Number.isSafeInteger(d?.queued)||d.queued<0||!Number.isSafeInteger(d.awaitingSignature)||d.awaitingSignature<d.queued||!Array.isArray(d.documents))throw Error("Счётчик очереди ЧЗ не подтверждён.");
   if(id===request.current){setData(d as ChzSignatureQueue);setError("");}
   return d as ChzSignatureQueue;
  }catch(e){if(id===request.current){setData(null);setError(e instanceof Error?e.message:"Очередь ЧЗ недоступна");}return null;}
 },[enabled]);
 useEffect(()=>{if(!enabled){++request.current;setData(null);setError("");return;}const refresh=()=>{if(document.visibilityState==="visible")void reload();};void reload();
  window.addEventListener("focus",refresh);document.addEventListener("visibilitychange",refresh);window.addEventListener("erp:signature-updated",refresh);
  const timer=window.setInterval(refresh,60000);return()=>{++request.current;window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",refresh);window.removeEventListener("erp:signature-updated",refresh);window.clearInterval(timer);};
 },[enabled,reload]);
 const baseSummary=includeIncomingSignature(summarizeSignaturePriority(enabled&&!error?data:null,enabled?edo.result?.documents:null),incoming.data);
 const active=deriveActiveSignature({chz:enabled&&!error?data:null,chzKnown:enabled&&!error&&!!data,edo:edo.result,edoKnown:enabled&&!edo.error&&!!edo.result,incoming:incoming.data,incomingConfirmed:enabled&&!incoming.failed&&!!incoming.data&&incoming.reviewComplete,fbs:fbsPilot.tasks,historical:historical.status,historicalKnown:enabled&&!historical.error&&!!historical.status,historicalGrey:historical.greyStatus,historicalGreyKnown:enabled&&!historical.greyError&&!!historical.greyStatus,historicalUtil:historical.utilStatus,historicalUtilKnown:enabled&&!historical.utilError&&!!historical.utilStatus,historicalBuyout:historical.buyoutStatus,historicalBuyoutKnown:enabled&&!historical.buyoutError&&!!historical.buyoutStatus,historicalBlack53:historical.black53Status,historicalBlack53Known:enabled&&!historical.error&&!historical.black53Error&&!!historical.black53Status,historicalBlack136:historical.black136Status,historicalBlack136Known:enabled&&!historical.error&&!historical.black136Error&&!!historical.black136Status});
 const retained=retainLastKnownReady(lastReady.current.counts,active);
 lastReady.current.counts=retained.last;
 const summary={...baseSummary,unconfirmedReadyCount:retained.unconfirmedReadyCount,edoOutgoingAt:edo.checkedAt,edoIncomingAt:incoming.checkedAt,edoReviewAt:incoming.reviewedAt,edoCheckFailed:!!edo.error||incoming.failed,updExact:baseSummary.updExact&&!edo.error,unknown:active.unknown,important:active.important,activeCount:active.count,activeIncoming:active.incomingReady,activeOutgoing:active.outgoing.length,activeMarking:active.chzDocs.length,activeFbs:active.fbsReady.length,activeHistorical:active.historicReady.length+active.historicGreyReady.length+active.historicUtilReady.length+active.historicBuyoutReady.length+active.historicBlack53Ready.length+active.historicBlack136Ready.length,reviewCount:active.reviewCount};

 const unified=consolidateSignatureQueue({incoming:incoming.data?.normalizedQueue,outgoing:enabled&&!edo.error?edo.result?.documents:null,marking:enabled&&!error?data:null});
 return {summary,active,unified,edo,incoming,fbsPilot,historical,chz:{data:enabled&&!error?data:null,error,reload}};
}
export type SignaturePriorityFeed=ReturnType<typeof useSignaturePriority>;
