// Public-safe read-only projection of the provider's complete incoming archive.
// No document identity allowlist, lifecycle writes, legal readiness, or new signing route.
import {validNightFeed,nightMatch} from './edoNightReview.mjs';
import {classifyPending} from './edoTriage.mjs';
const keyOk=k=>typeof k==='string'&&/^[a-f0-9]{64}$/.test(k);
const short=(s,n)=>typeof s==='string'&&s.length>0&&s.length<=n&&!/[\x00-\x1f]/.test(s);
const dateOk=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const pendingStatus=d=>[3,13].includes(d.status);
const archiveType=d=>d.type===524?'service_upd':d.type===520?'goods_upd':null;
const safeText=(s,n)=>short(s,n)?s:null;
export const queueReasonLabels=Object.freeze({
 source_required:'Оригинал и подпись продавца ещё не проверены',metadata_incomplete:'Не хватает исходных реквизитов',unknown_type:'Тип документа оператором не подтверждён',unsupported_type:'Для этого типа пока нет подтверждённого маршрута',archive_conflict:'Статус архива и титула противоречат друг другу',source_mismatch:'Оригинал не совпал с реквизитами списка',source_unavailable:'Содержание оригинала недоступно',source_format_unverified:'Формат оригинала не подтверждён',source_identity_verified:'Реквизиты оригинала совпали; УКЭП продавца и основание ещё не проверены',economic_only:'Начисления сверены; требуется проверка оригинала и полномочий',historical_source:'Есть защищённая историческая сверка; текущая юридическая готовность не подтверждена',pdf_separate:'Акт PDF: подписание отдельно, подтверждённого общего маршрута пока нет',uncertain:'Неопределённая отправка: требуется сверка события; повтор запрещён',provider_in_progress:'Ожидается ответ оператора; повтор запрещён',journal_review:'В журнале начата сверка; юридической готовности нет',title_pinned:'Титул сохранён; нужна свежая проверка срока и события',journal_conflict:'Журнал и текущий архив противоречат друг другу',marking_unknown:'Состав маркировки не подтверждён',marking_present:'В оригинале есть маркировка; нужна сверка точного количества и движения',marking_absent:'В оригинале нет КИЗ; это не доказывает отсутствие обязанности по маркировке',business_basis_required:'Нужно подтвердить основание, фактическую приёмку или услуги',service_amount_unverified:'Сумма и основание исходных услуг ещё не сверены с учётом'});
export function validateCompleteIncomingArchive(report){
 const p=report?.results?.incoming,docs=report?.documents;
 if(report?.readOnly!==true||report.complete!==true||p?.complete!==true||p.startOffset!==0||!Array.isArray(docs)||docs.length!==report.total||!Number.isSafeInteger(report.needsOurSignature)||report.needsOurSignature<0||docs.some(d=>!d||d.direction!=='incoming'||!keyOk(d.documentKey)||typeof d.needsOurSignature!=='boolean'||d.needsOurSignature!==pendingStatus(d))||new Set(docs.map(d=>d.documentKey)).size!==docs.length)return null;
 const pending=docs.filter(pendingStatus);return pending.length===report.needsOurSignature?{docs,pending}:null;
}
// Identity of a metadata observation; not a legally authoritative source hash. No persistence.
export function sourceObservationKey(d){return JSON.stringify([d.documentKey,d.direction,d.type,d.status,d.needsOurSignature,d.date,d.createdDate,d.number,d.totalPriceSource,d.totalVatSource,d.closedPackage,d.titleSigned]);}
export function inspectGenericDetail(doc,reply){
 const blocked=(reason)=>({state:'review_required',reason,sourceIdentityVerified:false,legalReady:false,sendEnabled:false});
 if(!doc||!keyOk(doc.documentKey)||doc.direction!=='incoming'||!pendingStatus(doc)||doc.needsOurSignature!==true||doc.closedPackage===true||doc.titleSigned===true)return blocked('archive_conflict');
 const m=reply?.metadata;
 if(reply?.readOnly!==true||!m||m.documentKey!==doc.documentKey||m.direction!=='incoming'||m.type!==doc.type||m.status!==doc.status||m.needsOurSignature!==true||m.date!==doc.date||m.totalPriceSource!==doc.totalPriceSource||m.closedPackage===true||m.titleSigned===true||reply.integrityStop===true)return blocked('source_mismatch');
 const c=reply.content;
 if(c===null){const f=reply.archiveMetadata?.fileTypes;if(doc.type===null&&f&&Number.isSafeInteger(f.pdf)&&f.pdf>0&&(!f.sellerTitle||f.sellerTitle===0)&&(!f.buyerTitle||f.buyerTitle===0))return {...blocked('pdf_separate'),kind:'pdf_document'};return blocked('source_unavailable');}
 if(!c||typeof c!=='object'||c.reviewOnly!==true||c.identityVerified!==true||c.numberCheck!=='exact'||!short(c.number,120)||!dateOk(c.date)||c.date!==doc.date)return blocked('source_mismatch');
 const kind=archiveType(doc);if(!kind||c.function!==(doc.type===524?'СЧФДОП':'ДОП')||reply.diagnostic?.functionMatch!==true||reply.diagnostic?.dateMatch!==true||!Array.isArray(c.goods)||!Number.isSafeInteger(c.goodsCount)||c.goodsCount<0||c.goods.length!==c.goodsCount)return blocked('source_format_unverified');
 const counts=c.markingAggregate;
 const markerKnown=counts&&['kiz','package','transport','volumetric','gtin','media','stateSystems','accountingUnits'].every(k=>Number.isSafeInteger(counts[k])&&counts[k]>=0);
 const marking=markerKnown?['kiz','package','transport','volumetric','media','stateSystems','accountingUnits'].some(k=>counts[k]>0)?'marking_present':'marking_absent':'marking_unknown';
 return {state:'review_required',reason:'source_identity_verified',sourceIdentityVerified:true,markingReason:marking,businessReason:kind==='service_upd'?'service_amount_unverified':'business_basis_required',legalReady:false,sendEnabled:false};
}
export function normalizeIncomingQueue(report,triage=null,nightFeed=null,preflights=new Map(),now=Date.now()){
 const archive=validateCompleteIncomingArchive(report);if(!archive)return null;
 const {docs,pending}=archive,validFeed=validNightFeed(nightFeed),known=classifyPending(pending,triage),economic=new Set(known.reconciled.map(x=>x.doc.documentKey));
 const rows=pending.map(d=>{
  const exact=validFeed?nightMatch(d,docs,nightFeed):null,claimed=validFeed&&nightFeed.rows.some(r=>r.documentKey===d.documentKey),journal=exact?.journalProjection;
  const kind=exact?.sourceKind==='act'?'pdf_document':archiveType(d)??'unknown';
  let state='review_required',reason='source_required',details=[];
  const statusKnown=journal?.readOnly===true&&[true,false].includes(journal.eventKnown)&&('providerStatus' in journal);
  if(d.closedPackage===true||d.titleSigned===true){state='blocked';reason='archive_conflict';}
  else if(claimed&&!exact){state='blocked';reason='source_mismatch';}
  else if(statusKnown&&['uncertain','needs_review'].includes(journal.state)){state='uncertain';reason='uncertain';}
  else if(statusKnown&&journal.state==='sending'){state='awaiting_provider';reason='provider_in_progress';}
  else if(statusKnown&&(journal.state==='provider_confirmed'||journal.eventKnown===true||journal.providerStatus!==null)){state='blocked';reason='journal_conflict';}
  else if(exact?.sourceKind==='act'){state='separate_route';reason='pdf_separate';}
  else if(statusKnown&&journal.state==='pinned_for_manual_review'){state='prepared_unverified';reason='title_pinned';}
  else if(statusKnown&&journal.state==='review'){reason='journal_review';}
  else if(d.type===null||typeof d.type==='undefined'){reason='unknown_type';}
  else if(!archiveType(d)){reason='unsupported_type';}
  else if(!dateOk(d.date)||!/^\d+$/.test(d.totalPriceSource??'')||!Number.isSafeInteger(Number(d.totalPriceSource))){reason='metadata_incomplete';}
  else if(exact){reason='historical_source';}
  else if(economic.has(d.documentKey)){reason='economic_only';}
  const observation=sourceObservationKey(d),cached=preflights.get(d.documentKey);
  if(state==='review_required'&&['source_required','metadata_incomplete','unknown_type','unsupported_type','economic_only','historical_source'].includes(reason)&&cached?.observation===observation&&(!Number.isSafeInteger(cached.checkedAt)||now-cached.checkedAt>=0&&now-cached.checkedAt<=600000)){const p=cached.result;if(p?.legalReady===false&&p.sendEnabled===false&&Object.hasOwn(queueReasonLabels,p.reason)){reason=p.reason;state=reason==='pdf_separate'?'separate_route':'review_required';details=[p.markingReason,p.businessReason].filter(x=>Object.hasOwn(queueReasonLabels,x));}}
  return {id:'edo:incoming:'+d.documentKey,documentKey:d.documentKey,kind:reason==='pdf_separate'?'pdf_document':kind,state,reason,details,number:safeText(d.number,120),date:dateOk(d.date)?d.date:null,party:safeText(d.businessName,180)||safeText(d.party,180),typeLabel:safeText(d.typeLabel,120),operatorStatus:d.status,observation,source:'edo-lite-archive',legalReady:false,sendEnabled:false};
 }).sort((a,b)=>Number(['blocked','uncertain'].includes(b.state))-Number(['blocked','uncertain'].includes(a.state))||String(b.date??'').localeCompare(String(a.date??''))||a.id.localeCompare(b.id));
 const counts=Object.fromEntries(['review_required','blocked','separate_route','uncertain','awaiting_provider','prepared_unverified'].map(k=>[k,rows.filter(r=>r.state===k).length]));
 return {version:'incoming-review-v1',readOnly:true,count:rows.length,counts,rows,legalReady:false,sendEnabled:false};
}
// An explicit bounded source-reader for the next stage, not called by the current dashboard.
// No write actions, raw content returned/stored, no retry after failed/ambiguous source proof.
export async function readNextIncomingPreflights(report,queue,previous,invoke,{limit=4,signal,automatic=false,canContinue=()=>true,now=()=>Date.now()}={}){
 const source=validateCompleteIncomingArchive(report);if(!source||queue?.version!=='incoming-review-v1'||queue.readOnly!==true||queue.legalReady!==false||queue.sendEnabled!==false||!Array.isArray(queue.rows)||queue.rows.length!==source.pending.length||new Set(queue.rows.map(r=>r.documentKey)).size!==source.pending.length||!source.pending.every(d=>queue.rows.some(r=>r.documentKey===d.documentKey&&r.observation===sourceObservationKey(d)))||!(previous instanceof Map)||!Number.isSafeInteger(limit)||limit<1||limit>8)return null;
 const next=new Map();for(const d of source.pending){const p=previous.get(d.documentKey);if(p?.observation===sourceObservationKey(d)&&(!Number.isSafeInteger(p.checkedAt)||now()-p.checkedAt>=0&&now()-p.checkedAt<=600000))next.set(d.documentKey,p)}
 const todo=queue.rows.filter(r=>r.state==='review_required'&&['source_required','metadata_incomplete','unknown_type','unsupported_type','economic_only','historical_source'].includes(r.reason)&&!next.has(r.documentKey)&&(!automatic||['service_upd','goods_upd'].includes(r.kind)&&['source_required','economic_only'].includes(r.reason))).slice(0,limit);
 for(const row of todo){if(signal?.aborted||!canContinue())break;const doc=source.pending.find(d=>d.documentKey===row.documentKey);let result;try{const r=await invoke('edo-lite-archive',{action:'detail',documentKey:doc.documentKey});if(signal?.aborted||!canContinue())break;result=r?.error?{state:'review_required',reason:'source_unavailable',sourceIdentityVerified:false,legalReady:false,sendEnabled:false}:inspectGenericDetail(doc,r?.data);}catch{if(signal?.aborted||!canContinue())break;result={state:'review_required',reason:'source_unavailable',sourceIdentityVerified:false,legalReady:false,sendEnabled:false};}next.set(doc.documentKey,{observation:sourceObservationKey(doc),result,checkedAt:now()});if(['source_mismatch','source_unavailable'].includes(result.reason))break;}
 return next;
}
