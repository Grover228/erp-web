import {useCallback,useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {validateSigningStatus} from './withdrawalOwnerSigning.mjs';
import {greyDraftReadbackAction,validateGreyDraft} from './greyWithdrawalPreview.mjs';
type GreyDraft=Extract<Awaited<ReturnType<typeof validateGreyDraft>>,{prepared:true}>;
const read=async(action:string)=>{
 const r=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action}});
 if(r.error)throw Error('Статус исторического вывода не подтверждён');return r.data;
};
// Exact package status, independent black + grey. A preview or draft-only gate is
// never a signature. Shared local operation events and rare visible focus refresh.
export function useHistoricalSignature(enabled:boolean,ownerId:string|null){
 const [status,setStatus]=useState<any>(null),[greyStatus,setGreyStatus]=useState<any>(null),[greyDraft,setGreyDraft]=useState<GreyDraft|null>(null),[error,setError]=useState(''),[greyError,setGreyError]=useState(''),[loading,setLoading]=useState(false);
 const [utilStatus,setUtilStatus]=useState<any>(null),[utilDraft,setUtilDraft]=useState<{manifestHash:string;allocationDigest:string;totalMinor:0}|null>(null),[utilError,setUtilError]=useState('');
 const [buyoutStatus,setBuyoutStatus]=useState<any>(null),[buyoutDraft,setBuyoutDraft]=useState<{manifestHash:string;allocationDigest:string;totalMinor:0;variant:'buyout'|'revision'}|null>(null),[buyoutError,setBuyoutError]=useState('');
 const [black53Status,setBlack53Status]=useState<any>(null),[black53Draft,setBlack53Draft]=useState<{manifestHash:string;allocationDigest:string;totalMinor:0}|null>(null),[black53Error,setBlack53Error]=useState('');
 const [registryQueue,setRegistryQueue]=useState<any[]|null>(null);
 const [black136Status,setBlack136Status]=useState<any>(null),[black136Draft,setBlack136Draft]=useState<{manifestHash:string;allocationDigest:string;totalMinor:number}|null>(null),[black136Error,setBlack136Error]=useState('');
 const serial=useRef(0),pending=useRef<Promise<unknown>|null>(null),lastAt=useRef(0),signing=useRef(false);
 const reload=useCallback(()=>{
  if(!enabled||!ownerId||signing.current)return Promise.resolve(null);
  if(pending.current)return pending.current;
  const n=++serial.current;lastAt.current=Date.now();setLoading(true);
  const p=(async()=>{
   const black=async()=>{const v=await read('withdrawal_sign_status');const status=await validateSigningStatus(v);
    const parse=async(x:any,variant:string,totalMinor:number)=>{try{if(x?.prepared===false&&x.signEnabled===false&&x.sendEnabled===false)return {status:x,draft:null,error:''};const d={manifestHash:x?.batch?.manifestHash,allocationDigest:x?.batch?.allocationDigest,totalMinor};return {status:await validateSigningStatus(x,{variant,expectedManifest:d.manifestHash,expectedAllocation:d.allocationDigest,expectedTotalMinor:totalMinor}),draft:d,error:''}}catch{return {status:null,draft:null,error:'Исторический пакет не подтверждён'}}};
    return {status,registryQueue:Array.isArray(v?.registryQueue)?v.registryQueue:null,black53:await parse(v?.black53Status,'black53',0),black136:await parse(v?.black136Status,'black136',4516213)};};
   const grey=async()=>{
    const draft=await validateGreyDraft(await read(greyDraftReadbackAction));
    if(!draft)throw Error('Серый пакет не подтверждён');
    if(!draft.prepared)return {draft:null,status:{prepared:false,signEnabled:false,sendEnabled:false}};
    const s=await validateSigningStatus(await read('withdrawal_grey_sign_status'),{variant:'grey',expectedManifest:draft.manifestHash,expectedAllocation:draft.allocationDigest,expectedTotalMinor:draft.totalMinor});
    return {draft,status:s};
   };
   const util=async()=>{
    const v=await read('withdrawal_grey56_util_sign_status');
    if(v?.prepared===false&&v.signEnabled===false&&v.sendEnabled===false)return {draft:null,status:v};
    const d={manifestHash:v?.batch?.manifestHash,allocationDigest:v?.batch?.allocationDigest,totalMinor:0 as const};
    return {draft:d,status:await validateSigningStatus(v,{variant:'util56',expectedManifest:d.manifestHash,expectedAllocation:d.allocationDigest,expectedTotalMinor:0})};
   };
   const buy=async()=>{const original=await read('withdrawal_grey_buyout_sign_status'),revision=original?.revisionStatus?.prepared===true,v=revision?original.revisionStatus:original,variant: 'buyout'|'revision'=revision?'revision':'buyout';if(v?.prepared===false&&v.signEnabled===false&&v.sendEnabled===false)return {draft:null,status:v};const d={manifestHash:v?.batch?.manifestHash,allocationDigest:v?.batch?.allocationDigest,totalMinor:0 as const,variant};return {draft:d,status:await validateSigningStatus(v,{variant,expectedManifest:d.manifestHash,expectedAllocation:d.allocationDigest,expectedTotalMinor:0})}};
   const settle=async(fn:()=>Promise<any>)=>{try{return {status:'fulfilled' as const,value:await fn()}}catch(reason){return {status:'rejected' as const,reason}}};const b=await settle(black),g=await settle(grey),u=await settle(util),z=await settle(buy);
   if(n!==serial.current)return null;
   if(b.status==='fulfilled'){setStatus(b.value.status);setRegistryQueue(b.value.registryQueue);setBlack53Status(b.value.black53.status);setBlack53Draft(b.value.black53.draft as any);setBlack53Error(b.value.black53.error);setBlack136Status(b.value.black136.status);setBlack136Draft(b.value.black136.draft);setBlack136Error(b.value.black136.error);setError('')}else{setRegistryQueue(null);setError('Чёрный пакет не подтверждён');setBlack53Status(null);setBlack53Draft(null);setBlack53Error('Выкуп чёрных не подтверждён');setBlack136Status(null);setBlack136Draft(null);setBlack136Error('Продажи чёрных не подтверждены')}
   if(g.status==='fulfilled'){setGreyDraft(g.value.draft);setGreyStatus(g.value.status);setGreyError('')}else setGreyError('Серый пакет не подтверждён');
   if(u.status==='fulfilled'){setUtilDraft(u.value.draft);setUtilStatus(u.value.status);setUtilError('')}else{setUtilStatus(null);setUtilDraft(null);setUtilError('Пакет утилизации не подтверждён')}
   if(z.status==='fulfilled'){setBuyoutDraft(z.value.draft);setBuyoutStatus(z.value.status);setBuyoutError('')}else{setBuyoutStatus(null);setBuyoutDraft(null);setBuyoutError('Выкуп не подтверждён')}
   pending.current=null;setLoading(false);return {b,g,u,z};
  })();
  pending.current=p;return p;
 },[enabled,ownerId]);
 useEffect(()=>{++serial.current;pending.current=null;lastAt.current=0;signing.current=false;setStatus(null);setRegistryQueue(null);setBlack53Status(null);setBlack53Draft(null);setBlack53Error('');setBlack136Status(null);setBlack136Draft(null);setBlack136Error('');setGreyStatus(null);setGreyDraft(null);setError('');setGreyError('');setUtilStatus(null);setUtilDraft(null);setUtilError('');setBuyoutStatus(null);setBuyoutDraft(null);setBuyoutError('');setLoading(false);
  if(!enabled||!ownerId)return;
  void reload();const changed=()=>{void reload()};
  const focus=()=>{if(document.visibilityState==='visible'&&Date.now()-lastAt.current>=30*60_000)void reload()};
  const timer=window.setInterval(focus,30*60_000);
  const start=()=>{signing.current=true;++serial.current;pending.current=null;setLoading(false)};
  const finish=()=>{signing.current=false};
  window.addEventListener('erp:historical-signature-started',start);window.addEventListener('erp:historical-signature-finished',finish);window.addEventListener('erp:historical-signature-updated',changed);window.addEventListener('focus',focus);
  return()=>{++serial.current;pending.current=null;window.clearInterval(timer);window.removeEventListener('erp:historical-signature-started',start);window.removeEventListener('erp:historical-signature-finished',finish);window.removeEventListener('erp:historical-signature-updated',changed);window.removeEventListener('focus',focus)};
 },[enabled,ownerId,reload]);
 return {registryQueue:enabled?registryQueue:null,status:enabled?status:null,black53Status:enabled?black53Status:null,black53Draft:enabled?black53Draft:null,black53Error,black136Status:enabled?black136Status:null,black136Draft:enabled?black136Draft:null,black136Error,greyStatus:enabled?greyStatus:null,greyDraft:enabled?greyDraft:null,utilStatus:enabled?utilStatus:null,utilDraft:enabled?utilDraft:null,buyoutStatus:enabled?buyoutStatus:null,buyoutDraft:enabled?buyoutDraft:null,error,greyError,utilError,buyoutError,loading,reload};
}
