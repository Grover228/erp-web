// Read-only composition of canonical active sources. Never counts codes as documents.
import {getUpdPresentation,isVerifiedFinalUpd} from './fboDocumentsStage.mjs';
const nat=x=>Number.isSafeInteger(x)&&x>=0;
const short=(x,n=180)=>typeof x==='string'&&x.length>0&&x.length<=n&&!/[\x00-\x1f]/.test(x);
const id=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const allUnique=(a,key)=>new Set(a.map(x=>x[key])).size===a.length;
const introKnown=new Set(['prepared','submitting','submitted','uncertain','rejected','confirmed','cancelled']);
const sourceRow=(namespace,key,state,label,reason,meta={})=>({id:namespace+':'+key,source:namespace,state,label,reason,...meta});
export function normalizeOutgoingQueue(list){
 if(!Array.isArray(list)||list.length>=500||list.some(r=>!r||!id(r.id)||!id(r.selection_id)||!short(r.status,60))||!allUnique(list,'id')||!allUnique(list,'selection_id'))return null;
 return list.filter(r=>!isVerifiedFinalUpd(r)).map(r=>{
  const p=getUpdPresentation(r.selection_id,list),state=p.ready?'canonical_signature':p.tone==='waiting'?'awaiting_provider':p.tone==='pending'?'review_required':r.status==='uncertain'?'uncertain':'blocked';
  return sourceRow('edo:outgoing',r.id,state,short(r.order_number,60)?'Поставка '+r.order_number:'Исходящий УПД',p.ready?'К подписи в действующем маршруте поставки':p.label??p.action,{action:'outgoing',selectionId:r.selection_id,signatureViaCanonical:p.ready});
 });
}
export function normalizeMarkingQueue(data){
 if(!data||!nat(data.queued)||!nat(data.awaitingSignature)||data.awaitingSignature<data.queued||!Array.isArray(data.documents)||data.documents.length>=500||data.documents.some(r=>!r||!id(r.id)||!nat(r.code_count)||!short(r.status,60))||!allUnique(data.documents,'id'))return null;
 const rows=data.documents.filter(r=>!['confirmed','cancelled'].includes(r.status)).map(r=>{
  const state=r.status==='prepared'?(data.submitEnabled===true?'canonical_signature':'prepared_unverified'):['submitting','submitted'].includes(r.status)?'awaiting_provider':r.status==='uncertain'?'uncertain':'blocked';
  return sourceRow('chz:introduction',r.id,state,'Ввод в оборот · '+r.code_count+' кодов',!introKnown.has(r.status)?'Статус документа не распознан':state==='canonical_signature'&&data.submitEnabled===true?'Документ подготовлен; владелец подтверждает в действующем маршруте':state==='prepared_unverified'?'Документ подготовлен; отправка не включена':state==='awaiting_provider'?'Ожидается статус ЧЗ':state==='uncertain'?'Ответ не подтверждён; повтор запрещён':'Нужна сверка',{action:'marking',codes:r.code_count,signatureViaCanonical:state==='canonical_signature'&&data.submitEnabled===true});
 });
 // Unallocated codes are not separate documents; source count remains visible independently.
 return {rows,queuedCodes:data.queued,awaitingCodeCount:data.awaitingSignature};
}
export function consolidateSignatureQueue({incoming,outgoing,marking,withdrawal=null}){
 const inRows=incoming?.version==='incoming-review-v1'&&incoming.readOnly===true&&incoming.legalReady===false&&incoming.sendEnabled===false&&Array.isArray(incoming.rows)&&incoming.count===incoming.rows.length&&allUnique(incoming.rows,'id')?incoming.rows.map(r=>({...r,source:'edo:incoming',label:r.typeLabel??'Входящий документ',action:'incoming',signatureViaCanonical:false})):null;
 const out=normalizeOutgoingQueue(outgoing),chz=normalizeMarkingQueue(marking);
 const withdrawalKnown=withdrawal?.version==='historical-distance-sale-review-v1'&&withdrawal.readOnly===true&&withdrawal.legalReady===false&&withdrawal.sendEnabled===false&&Array.isArray(withdrawal.rows)&&allUnique(withdrawal.rows,'id');
 const rows=[...(inRows??[]),...(out??[]),...(chz?.rows??[]),...(withdrawalKnown?withdrawal.rows:[])];
 if(!allUnique(rows,'id'))return null;
 const sources={incoming:inRows?.length??null,outgoing:out?.length??null,marking:chz?.rows.length??null,withdrawal:withdrawalKnown?withdrawal.rows.length:null};
 const canonicalCount=rows.filter(r=>r.source!=='chz:historical-withdrawal').length,knownCore=[sources.incoming,sources.outgoing,sources.marking].every(n=>n!==null);
 return {version:'unified-signature-review-v1',readOnly:true,rows,sources,knownDocumentCount:canonicalCount,documentCountExact:knownCore,readOnlyDraftGroups:withdrawalKnown?withdrawal.rows.length:0,queuedCodes:chz?.queuedCodes??null,awaitingCodeCount:chz?.awaitingCodeCount??null,legalReady:false,sendEnabled:false};
}
