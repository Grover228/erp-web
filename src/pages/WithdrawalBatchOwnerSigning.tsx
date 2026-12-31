import {useState,useRef,useEffect} from 'react';
import {supabase} from '../supabase';
import {getCryptoProCertificates,getCryptoProVerificationApi,signDocumentBytesWithCryptoPro} from '../integrations/cryptoproTest';
import {verifyExactPersonalSignature,verifyOwnerCertificateChain,runCryptoStep} from '../integrations/edoRepresentativeCryptoReview.mjs';
import {validateSigningStatus,canBegin,confirmedBlackPackage,confirmedGreyPackage,runOwnerSigning,refreshAccepted,signingOutcome} from './withdrawalOwnerSigning.mjs';
const labels:Record<string,string>={prepared:'Черновик',submitting:'Отправка не подтверждена',submitted:'Принят к обработке',confirmed:'Вывод подтверждён',rejected:'Отклонён',uncertain:'Требует сверки'};
async function invoke(action:string,b:Record<string,unknown>={}){
 const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action,...b}});
 if(error)throw Error('Операция не подтверждена. Обновите статус; повторная отправка не выполняется.');
 return data;
}
export default function WithdrawalBatchOwnerSigning({onStatus,greyDraft,utilDraft,buyoutDraft,revisionDraft,black53Draft,black136Draft,registryDraft,initialStatus,activeOnly=false}:{onStatus?:(status:any)=>void;activeOnly?:boolean;greyDraft?:{manifestHash:string;allocationDigest:string;totalMinor:number};utilDraft?:{manifestHash:string;allocationDigest:string;totalMinor:0};buyoutDraft?:{manifestHash:string;allocationDigest:string;totalMinor:0};revisionDraft?:{manifestHash:string;allocationDigest:string;totalMinor:0};black53Draft?:{manifestHash:string;allocationDigest:string;totalMinor:0};black136Draft?:{manifestHash:string;allocationDigest:string;totalMinor:number};registryDraft?:{batch:string;manifestHash:string;policy:string;docs:number;qty:number;totalMinor:number};initialStatus?:any}={}){
 const registry=!!registryDraft,black136=!!black136Draft,black53=!!black53Draft,revision=!!revisionDraft,buyout=!!buyoutDraft||revision,util=!!utilDraft,grey=!!greyDraft,variant=registry?'registry':black136?'black136':black53?'black53':revision?'revision':buyout?'buyout':util?'util56':grey?'grey':'black',draft=black136Draft||black53Draft||revisionDraft||buyoutDraft||utilDraft||greyDraft,scope=registry?{variant,registryScope:registryDraft}:draft?{variant,expectedManifest:draft.manifestHash,expectedAllocation:draft.allocationDigest,expectedTotalMinor:draft.totalMinor}:{},documentCount=registry?registryDraft!.docs:black136?32:black53?5:buyout?3:util?1:grey?43:108;
 const [status,setStatus]=useState<any>(initialStatus??null),[busy,setBusy]=useState(false),[stage,setStage]=useState(''),[notice,setNotice]=useState(''),[certs,setCerts]=useState<Awaited<ReturnType<typeof getCryptoProCertificates>>>([]),[cert,setCert]=useState('');
 const lock=useRef(false);
 async function read(){const s=await validateSigningStatus(await invoke(registry?'withdrawal_registry_sign_status':black136?'withdrawal_black136_sign_status':black53?'withdrawal_black53_sign_status':revision?'withdrawal_grey_buyout_revision_sign_status':buyout?'withdrawal_grey_buyout_sign_status':util?'withdrawal_grey56_util_sign_status':grey?'withdrawal_grey_sign_status':'withdrawal_sign_status',registry?{id:registryDraft!.batch,manifestHash:registryDraft!.manifestHash}:{}),scope);setStatus(s);onStatus?.(s);return s;}
 useEffect(()=>{if(initialStatus){setStatus(initialStatus);return;}void read().catch(()=>setNotice('Статус пакетной подписи пока не доступен.'))},[initialStatus]);
 async function work(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setNotice('');try{await fn()}catch(e){setNotice(e instanceof Error?e.message:'Результат не подтверждён')}finally{lock.current=false;setBusy(false);setStage('')}}
 async function choose(){await work(async()=>{const list=await getCryptoProCertificates();setCerts(list);setCert(list.find(x=>x.hasPrivateKey)?.thumbprint||'');if(!list.length)setNotice('Подключите Рутокен. Сертификат не найден.')})}
 const patch=(id:string,data:any)=>setStatus((old:any)=>({...old,batch:{...old.batch,documents:old.batch.documents.map((d:any)=>d.id===id?{...d,state:data.state,externalId:data.externalId??d.externalId,upstreamStatus:data.upstreamStatus??d.upstreamStatus}:d)}}));
 async function sign(){
  if(!canBegin(status)||!cert)return;
  const actual=status.batch.documents.filter((d:any)=>d.state==='prepared');
  const info=certs.find(x=>x.thumbprint===cert);if(!info)return;
  if(!window.confirm((registry?'Лично подтверждаете УКЭП и отправку проверенного неизменяемого пакета? Основания и документы указаны в составе. '+(status.individualCodeLink?'Индивидуальное соответствие подтверждено. ':'КИЗ подобраны по согласованному общему признаку, индивидуальная связь неизвестна. '):black136?'Лично подтверждаете УКЭП и отправку 32 документов дистанционной продажи 136 старых чёрных шапок? Фактические отгрузки покупателям РФ по отчётам Ozon, коды отобраны по артикулу и дате без индивидуальной связи. МОД собственного цеха Рабочая 111, 40 кодов остаются. ':black53?'Лично подтверждаете УКЭП и отправку пяти документов ДРУГОЕ на 53 старых КИЗ выкупа Ozon? Отобраны по группе и УПД, индивидуальная связь неизвестна; 176 кодов остаются. ':revision?'Лично подтверждаете УКЭП и отправку трёх ИСПРАВЛЕННЫХ документов на 8 серых КИЗ? Старые отклонённые сохранены. ':buyout?'Лично подтверждаете отправку трёх документов ДРУГОЕ: исправление 8 исторических кодов по УПД выкупа? ':util?'Лично подтверждаете УКЭП и отправку одного документа УТИЛИЗАЦИЯ серой шапки 56? ':'Лично подтверждаете УКЭП и отправку выбранного неизменяемого пакета? ')+' Оставшиеся документы: '+actual.length+' · '+actual.reduce((n:number,d:any)=>n+d.count,0)+' кодов'+(black53||util||buyout?'. Без цены реализации.':' · '+(actual.reduce((n:number,d:any)=>n+d.totalMinor,0)/100).toLocaleString('ru-RU')+' ₽.')+' Отпечаток '+status.batch.manifestHash.slice(0,12)+'… Честный знак обработает вывод из оборота.'))return;
  window.dispatchEvent(new Event("erp:historical-signature-started"));
  let accepted=0,latest:any=null,stopped=true;
  const publish=()=>{const result=signingOutcome(variant,actual.length,accepted,latest,stopped);setNotice(result.text);window.dispatchEvent(new CustomEvent("erp:historical-signature-outcome",{detail:result}))};
  try{await work(async()=>{
   try{
   const {api:plugin}=await runCryptoStep('подключение КриптоПро',getCryptoProVerificationApi,25000);
   await verifyOwnerCertificateChain({plugin,info,expectedInnHash:status.ownerInnHash,onStage:setStage});
   const r=await runOwnerSigning({status,certificate:cert,confirmed:true,invoke,sign:signDocumentBytesWithCryptoPro,
    verify:(base64:string,signature:string,hash:string,certificate:string,innHash:string)=>verifyExactPersonalSignature({plugin,contentBase64:base64,signatureBase64:signature,expectedXmlHash:hash,expectedThumbprint:certificate,expectedInnHash:innHash,onStage:setStage}),
    onState:(id:string,data:any)=>{if(data.state==='submitted')accepted++;patch(id,data)},onStage:setStage,validationScope:scope});
   accepted=r.submitted??accepted;stopped=!r.complete;
   latest=await read();
   if(latest?.prepared&&latest.batch.documents.some((d:any)=>d.state==='submitted')){await refreshAccepted({status:latest,invoke,onState:patch,onStage:setStage,validationScope:scope});latest=await read()}
   publish();
   }catch(e){stopped=true;try{latest=await read()}catch{}publish();return;}
  })}finally{window.dispatchEvent(new Event("erp:historical-signature-finished"));window.dispatchEvent(new Event("erp:historical-signature-updated"))}
 }
 async function refresh(){await work(async()=>{const latest=await read();if(latest?.prepared){await refreshAccepted({status:latest,invoke,onState:patch,onStage:setStage,validationScope:scope});await read()}});window.dispatchEvent(new Event("erp:historical-signature-updated"))}
 if(status?.prepared===false)return null;
 if(!status?.prepared)return <small>{notice||'Проверяем возможность пакетной подписи…'}</small>;
 if(activeOnly&&!busy&&!canBegin(status))return null;
 const docs=status.batch.documents,counts=docs.reduce((o:Record<string,number>,d:any)=>({...o,[d.state]:(o[d.state]||0)+1}),{});
 return <section aria-label={registry?'Подпись проверенного реестра':black136?'Подпись продаж чёрных шапок':black53?'Подпись выкупа чёрных шапок':revision?'Подпись исправления выкупа серых шапок':buyout?'Подпись выкупа серых шапок':util?'Подпись утилизации серой 56':grey?"Пакетная подпись серого исторического вывода":"Пакетная подпись исторического вывода"} style={{display:'grid',gap:5,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:7}}>
  <b>{activeOnly?(registry?'Реестр':black136?'Чёрные продажи':black53?'Чёрный выкуп':revision?'Исправление выкупа':buyout?'Серый выкуп':util?'Утилизация серой 56':grey?"Серый":"Чёрный")+" исторический вывод · готово "+(counts.prepared??0):(registry?'Реестр':black136?'Чёрные продажи · 32 документа':black53?'Чёрный выкуп · 5 документов':revision?'Исправленный выкуп · 3 документа':buyout?'Выкуп · 3 документа':util?"Утилизация · 1 документ":"Пакетная подпись УКЭП · "+documentCount+" документов")}</b>
  {registry&&<small>{status.individualCodeLink?'Индивидуальная связь подтверждена':'Групповой подбор; индивидуальная связь неизвестна'} · {status.groupingCase||'Первичные документы'}</small>}
  {!activeOnly&&<small>{Object.entries(counts).map(([state,n])=>labels[state]+': '+n).join(' · ')}</small>}
  {!activeOnly&&!status.signEnabled&&<small>Пакет сохранён. Подписание и отправка ещё не включены.</small>}
  {canBegin(status)&&<><button type="button" disabled={busy} onClick={()=>void choose()}>Выбрать сертификат Рутокена</button>{certs.length>0&&<select aria-label="Сертификат Рутокена" value={cert} onChange={e=>setCert(e.target.value)}>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName}</option>)}</select>}<button type="button" disabled={busy||!cert} onClick={()=>void sign()}>Подписать и отправить пакет</button><small>Одно подтверждение пакета; КриптоПро подписывает каждый документ отдельно. Рутокен может запросить PIN.</small></>}
  {!activeOnly&&!(registry?docs.every((d:any)=>d.state==='confirmed'&&d.upstreamStatus==='CHECKED_OK'):black136?docs.length===32&&docs.every((d:any)=>d.state==='confirmed'&&d.upstreamStatus==='CHECKED_OK'):black53?docs.length===5&&docs.every((d:any)=>d.state==='confirmed'&&d.upstreamStatus==='CHECKED_OK'):buyout?docs.length===3&&docs.every((d:any)=>d.state==='confirmed'&&d.upstreamStatus==='CHECKED_OK'):util?docs.length===1&&docs[0].state==='confirmed'&&docs[0].upstreamStatus==='CHECKED_OK':grey?confirmedGreyPackage(status):confirmedBlackPackage(status))&&<button type="button" disabled={busy} onClick={()=>void refresh()}>Проверить результаты в ГИС</button>}
  {stage&&<small role="status">{stage}</small>}{notice&&<small role="status">{notice}</small>}
  {!activeOnly&&<details><summary>Результаты {documentCount} документов</summary>{docs.map((d:any)=><small key={d.id} style={{display:'block',overflowWrap:'anywhere'}}>{d.date} · {d.reference} · {d.count} шт. · {labels[d.state]}{d.externalId?' · '+d.externalId:''}</small>)}</details>}
 </section>
}
