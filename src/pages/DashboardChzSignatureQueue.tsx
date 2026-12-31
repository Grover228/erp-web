import RegistryWithdrawalQueue from './RegistryWithdrawalQueue';
import WithdrawalBatchOwnerSigning from './WithdrawalBatchOwnerSigning';
import EdoReturnGroupInspection from './EdoReturnGroupInspection';
import EdoBatchSigning from './EdoBatchSigning';
import DashboardEdoUpdQueue from "./DashboardEdoUpdQueue";
import ChzIntroQueuePanel from "./ChzIntroQueuePanel";
import type {SignaturePriorityFeed} from "./useSignaturePriority";
import "./signature-priority.css";
import {useEffect,useRef,useState} from "react";
import {useTaskDisclosure} from "./useTaskDisclosure";
import {PilotHatModal} from "./FbsHatPilotTask";
import "./fbs-hat-pilot.css";
const msk=(stamp:number|null|undefined)=>stamp?new Intl.DateTimeFormat("ru-RU",{timeZone:"Europe/Moscow",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(stamp)+" МСК":"—";
export default function DashboardChzSignatureQueue({priority,openRequest,onOpenIncomingEdo}:{priority:SignaturePriorityFeed;openRequest:number;onOpenIncomingEdo?:()=>void}){
 const active=priority.active,registry=priority.historical.registryQueue;
 const [outcomes,setOutcomes]=useState<Record<string,{variant:string;text:string;error:boolean}>>({});
 useEffect(()=>{const receive=(event:Event)=>{const value=(event as CustomEvent).detail;if(value&&['black','grey','util56','buyout','revision','black53','black136','registry'].includes(value.variant)&&typeof value.text==='string'&&typeof value.error==='boolean')setOutcomes(old=>({...old,[value.variant]:value}))};window.addEventListener('erp:historical-signature-outcome',receive);return()=>window.removeEventListener('erp:historical-signature-outcome',receive)},[]);
 const [checking,setChecking]=useState(false),[pilotOpen,setPilotOpen]=useState(""),[batchEdoOpen,setBatchEdoOpen]=useState(false),[chzBusy,setChzBusy]=useState(false);
 const {open,toggle}=useTaskDisclosure(active.important||!!registry?.length||chzBusy||!!pilotOpen||batchEdoOpen,typeof window!=="undefined"&&new URLSearchParams(window.location.search).get("erp_sign_queue")==="1");
 const lastRequest=useRef(0),direct=useRef(false),lock=useRef(false);
 async function refresh(){
  if(lock.current)return;lock.current=true;setChecking(true);
  try{await Promise.allSettled([priority.chz.reload(),priority.edo.reload(),priority.incoming.reload(),priority.fbsPilot.reload(),priority.historical.reload()])}
  finally{lock.current=false;setChecking(false)}
 }
 useEffect(()=>{if(!direct.current&&new URLSearchParams(window.location.search).get("erp_sign_queue")==="1"){direct.current=true;void refresh()}},[]);
 useEffect(()=>{if(openRequest<=lastRequest.current)return;lastRequest.current=openRequest;if(!open)toggle();void refresh();requestAnimationFrame(()=>document.getElementById("erp-signature-queue")?.scrollIntoView({block:"start"}));},[openRequest,open,toggle]);
 return <section id="erp-signature-queue" className="production-fbs-tasks" aria-label="На подпись" style={{display:"grid",gap:open?9:0,padding:open?undefined:0}}>
  <button type="button" className="signature-priority-header signature-workbench-header" data-important={active.important} aria-expanded={open} disabled={chzBusy||!!pilotOpen||batchEdoOpen} onClick={()=>{toggle();if(!open&&active.unknown)void refresh()}}>
   <span className="signature-priority-count"><b>На подпись</b>{active.count>0?<span className="signature-workbench-count">Готово: {active.count} {active.count===1?"документ":active.count>=2&&active.count<=4?"документа":"документов"}</span>:!active.unknown&&!registry?.length?<small>Нет готовых документов</small>:null}{!!registry?.length&&<small>Реестр: {registry.reduce((n:number,x:any)=>n+x.prepared,0)} черновиков к проверке</small>}{active.unknown&&<small>Готовность части источников не проверена</small>}{(priority.summary.unconfirmedReadyCount??0)>0&&<small>Ранее были готовы: {priority.summary.unconfirmedReadyCount}. Проверить статус.</small>}</span>
   <span aria-hidden="true">{open?"−":"+"}</span>
  </button>
  {Object.values(outcomes).map(result=><div key={result.variant} role={result.error?'alert':'status'} className="signature-incoming-card" style={{overflowWrap:'anywhere'}}><small>{result.text}</small><button type="button" className="signature-secondary-action" onClick={()=>setOutcomes(old=>Object.fromEntries(Object.entries(old).filter(([key])=>key!==result.variant)))}>Закрыть результат</button></div>)}
  {open&&<>
   {active.count===0&&!active.unknown&&!registry?.length&&<small>Сейчас подписывать в ERP ничего не нужно.</small>}
   {active.unknown&&<small role="status">Показаны только подтверждённые документы. Проверьте готовность остальных источников.</small>}
   <small>ЭДО: входящие {msk(priority.incoming.checkedAt)} · исходящие {msk(priority.edo.checkedAt)}.</small>
   <button type="button" className="signature-secondary-action" disabled={checking||priority.incoming.loading} onClick={()=>void refresh()}>Проверить готовность документов</button>
   {active.individual.length>0&&<div className="signature-incoming-card" aria-label="Готовые входящие ЭДО"><b>Входящие ЭДО · {active.individual.length} к подписи</b><button type="button" className="signature-main-action" onClick={()=>setBatchEdoOpen(true)}>Подписать {active.individual.length} документов</button></div>}
   <EdoReturnGroupInspection groups={active.returnGroups} allowSignature signatureOnly/>
   {active.outgoing.length>0&&<DashboardEdoUpdQueue feed={priority.edo}/>}
   <ChzIntroQueuePanel priority={priority} activeOnly onBusyChange={setChzBusy}/>
   {active.fbsReady.length>0&&<div className="signature-incoming-card" aria-label="Готовые документы FBS"><b>Маркировка заказов FBS</b>{active.fbsReady.map(t=><div key={t.postingNumber}><small>{t.postingNumber} · {t.article}</small><button type="button" className="fbs-hat-pilot-order__action" onClick={()=>setPilotOpen(t.postingNumber)}>Документ готов к подписи</button></div>)}</div>}
   <RegistryWithdrawalQueue rows={registry}/>
   {active.historicReady.length>0&&<WithdrawalBatchOwnerSigning activeOnly/>}
   {active.historicGreyReady.length>0&&priority.historical.greyDraft&&<WithdrawalBatchOwnerSigning activeOnly greyDraft={priority.historical.greyDraft}/>}
   {active.historicUtilReady.length===1&&priority.historical.utilDraft&&<WithdrawalBatchOwnerSigning activeOnly utilDraft={priority.historical.utilDraft} initialStatus={priority.historical.utilStatus}/>}
   {active.historicBlack136Ready.length>0&&priority.historical.black136Draft&&<WithdrawalBatchOwnerSigning activeOnly black136Draft={priority.historical.black136Draft} initialStatus={priority.historical.black136Status}/>}
   {active.historicBlack53Ready.length>0&&priority.historical.black53Draft&&<WithdrawalBatchOwnerSigning activeOnly black53Draft={priority.historical.black53Draft} initialStatus={priority.historical.black53Status}/>}
   {active.historicBuyoutReady.length>0&&priority.historical.buyoutDraft&&<WithdrawalBatchOwnerSigning activeOnly {...(priority.historical.buyoutDraft.variant==='revision'?{revisionDraft:priority.historical.buyoutDraft}:{buyoutDraft:priority.historical.buyoutDraft})} initialStatus={priority.historical.buyoutStatus}/>}
  </>}
  {pilotOpen&&<PilotHatModal key={pilotOpen} postingNumber={pilotOpen} onClose={()=>setPilotOpen("")} onState={()=>{}}/>}
  {batchEdoOpen&&active.individual.length>0&&<EdoBatchSigning candidates={active.individual} initialSelected={active.individual.map(c=>c.documentKey)} onClose={()=>{setBatchEdoOpen(false);void priority.incoming.reload()}}/>}
 </section>;
}
