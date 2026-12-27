import {verifiedReadyTitleCandidates,hasPreparationOnlyProfile,hasSignatureOnlyProfile} from './edoCurrentTitle.mjs';
import {nightMatch,validNightFeed,historicalManualProfile,unmarkedReturnManualProfile,garmentReturnManualProfile} from './edoNightReview.mjs';
// Only explicitly enabled, transaction-specific document profiles.
// Backend still checks exact opaque key and frozen original hash before preparation.
export const SIGNING_PROFILES=Object.freeze({
 fine_fit_november:Object.freeze({number:'149488821',amountMinor:13500,date:'2026-11-30',name:'Хранение · Fine Fit · ноябрь',endpoint:'edo-verified-ozon-incoming'}),
 fine_fit_october:Object.freeze({number:'127081057',amountMinor:15750,date:'2026-10-31',name:'Хранение · Fine Fit · октябрь',endpoint:'edo-verified-ozon-october'}),
 shop_november:Object.freeze({number:'149406170',amountMinor:6795284,date:'2026-11-30',name:'Услуги · Shop & Joy · ноябрь',endpoint:'edo-verified-shop-november'}),
 shop_october:Object.freeze({number:'126840101',amountMinor:21633328,date:'2026-10-31',name:'Услуги · Shop & Joy · октябрь',endpoint:'edo-verified-shop-october'})
});
export function signableCandidates(groups,docs=[],nightFeed=null){
 const result=[];const seen=new Set();
 for(const {doc,signingProfile} of groups.reconciled){const p=SIGNING_PROFILES[signingProfile];
  if(!p||typeof doc.documentKey!=='string'||!/^[a-f0-9]{64}$/.test(doc.documentKey)||doc.date!==p.date||doc.type!==524||doc.direction!=='incoming'||doc.needsOurSignature!==true||String(doc.totalPriceSource)!==String(p.amountMinor)||seen.has(signingProfile))continue;
  seen.add(signingProfile);result.push({documentKey:doc.documentKey,profile:signingProfile,...p});
 }
 if(validNightFeed(nightFeed)&&Array.isArray(docs)){const seenKeys=new Set(result.map(x=>x.documentKey));const history=[];for(const doc of docs){const r=nightMatch(doc,docs,nightFeed),x=historicalManualProfile(r);if(!x||x.prepareEnabled!==true||x.sendEnabled!==true||doc.status!==3&&doc.status!==13||doc.closedPackage===true||seenKeys.has(x.documentKey))continue;const endpoint=x.route==='historical_1'?'edo-verified-historical-1':'edo-verified-historical-2';history.push({documentKey:x.documentKey,profile:x.route,number:x.number,amountMinor:x.amountMinor,date:x.date,name:x.name,endpoint,historical:true});}for(const x of history)if(history.filter(y=>y.profile===x.profile).length===1&&!seenKeys.has(x.documentKey)){seenKeys.add(x.documentKey);result.push(x);}}
 // A return batch is indivisible. Never expose one or two return titles independently.
 if(validNightFeed(nightFeed)&&Array.isArray(docs)){
  const seenKeys=new Set(result.map(x=>x.documentKey)),returns=[];
  for(const doc of docs){
   const x=unmarkedReturnManualProfile(nightMatch(doc,docs,nightFeed));
   if(!x||x.prepareEnabled!==true||x.sendEnabled!==true||![3,13].includes(doc.status)||doc.closedPackage===true||doc.titleSigned===true||seenKeys.has(x.documentKey))continue;
   returns.push({...x,profile:'ozon_unmarked_return_batch',endpoint:'edo-ozon-unmarked-return-batch',returnGoods:true});
  }
  if(returns.length===3&&new Set(returns.map(x=>x.batchId)).size===1&&new Set(returns.map(x=>x.pilotNumber)).size===3&&new Set(returns.map(x=>x.documentKey)).size===3)result.push(...returns.sort((a,b)=>a.pilotNumber.localeCompare(b.pilotNumber)));
 }
 // Marking-category returns are a separate indivisible documentary batch.
 if(validNightFeed(nightFeed)&&Array.isArray(docs)){
  const seenKeys=new Set(result.map(x=>x.documentKey)),garments=[];
  for(const doc of docs){const x=garmentReturnManualProfile(nightMatch(doc,docs,nightFeed));
   if(!x||x.prepareEnabled!==true||x.sendEnabled!==true||![3,13].includes(doc.status)||doc.closedPackage===true||doc.titleSigned===true||seenKeys.has(x.documentKey))continue;
   garments.push({...x,profile:'ozon_garment_documentary_batch',endpoint:'edo-ozon-garment-documentary-batch',returnGoods:true,garmentDocumentary:true});
  }
  if(garments.length===8&&new Set(garments.map(x=>x.batchId)).size===1&&new Set(garments.map(x=>x.pilotNumber)).size===8&&new Set(garments.map(x=>x.documentKey)).size===8)result.push(...garments.sort((a,b)=>a.pilotNumber.localeCompare(b.pilotNumber)));
 }
 return result;
}
export const formatMoney=minor=>(minor/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
export function formatBatchTotals(candidates){
 const goods=candidates.filter(x=>x.returnGoods),services=candidates.filter(x=>!x.returnGoods),out=[];
 if(services.length)out.push('Услуги: '+formatMoney(services.reduce((s,x)=>s+x.amountMinor,0)));
 if(goods.length)out.push('Оценка возвращённых товаров: '+formatMoney(goods.reduce((s,x)=>s+x.amountMinor,0))+' (не платёж и не долг)');
 return out.join(' · ');
}
export function normalizeBatchSelection(rows,selected,toggleKey){
 const next=new Set(selected.filter(k=>rows.some(x=>x.documentKey===k)));
 const ids=new Set(rows.filter(c=>c.returnGoods).map(c=>c.batchId));
 for(const id of ids){const groups=rows.filter(c=>c.returnGoods&&c.batchId===id);
 if(groups.length&&(groups.some(c=>next.has(c.documentKey))||groups.some(c=>c.documentKey===toggleKey))){
  if(toggleKey&&groups.some(c=>c.documentKey===toggleKey)&&!next.has(toggleKey))for(const x of groups)next.delete(x.documentKey);
  else for(const x of groups)next.add(x.documentKey);
 }}

 return rows.filter(x=>next.has(x.documentKey)).map(x=>x.documentKey);
}
export function batchConsent(candidates,date){
 if(!Array.isArray(candidates)||!candidates.length||new Set(candidates.map(x=>x.documentKey)).size!==candidates.length)throw Error('Список документов не подтверждён');
 const goods=candidates.filter(x=>x.returnGoods),services=candidates.filter(x=>!x.returnGoods);
 for(const id of new Set(goods.map(x=>x.batchId))){const g=goods.filter(x=>x.batchId===id),n=g[0].garmentDocumentary?8:3;if(g.length!==n||new Set(g.map(x=>x.pilotNumber)).size!==n||g.some(x=>!!x.garmentDocumentary!==!!g[0].garmentDocumentary))throw Error('Состав возвратного пакета не подтверждён');}
 // The complete checked list (number, amount, receipt date and caveats) remains visible in the batch modal. Native confirmations must stay short, independent of row names or count.
 const n=candidates.length,word=n%100>=11&&n%100<=14?'документов':n%10===1?'документ':n%10>=2&&n%10<=4?'документа':'документов';
 const historical=services.filter(x=>x.historical).length;
 const lines=['Подписать и отправить '+n+' '+word+' УКЭП?',formatBatchTotals(candidates)+'.'];
 if(services.length)lines.push('Подтверждаю принятие услуг '+date+(historical?'; исторические ('+historical+'): акт совпал, ERP до мая нет, текущий долг не подтверждён.':' без расхождений.'));
 if(goods.length)lines.push('Подтверждаю фактическое получение возвратов по датам в списке, без расхождений.');
 if(goods.some(x=>x.garmentDocumentary))lines.push('КИЗ в исходных УПД не указаны; переход не подтверждаю. Оператор может автоматически передать документ в ГИС МТ.');
 lines.push('Принимаю подтверждение доверенности оператором на дату подписи; реестр ФНС не проверен.');
 return lines.join('\n');
}

// Current profile flags establish route eligibility, NOT a fresh buyer title.
// Until the authoritative per-record renewal/status contract is released, there
// is no evidence of issue date, expiry, valid FIO or an unambiguous event.
// Never infer legal readiness from prepareEnabled/sendEnabled or archive status.
export const CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE=false;
// Individual renewal has a separate release approval; no candidate route may self-enable it.
export const CURRENT_INCOMING_TITLE_RENEWAL_AVAILABLE=false;
export const CURRENT_HISTORICAL_1_PREPARATION_AVAILABLE=false;
// Separate exact read-only feed route, never added to signableCandidates.
export function preparationOnlyKeys(docs,feed){
 if(!CURRENT_HISTORICAL_1_PREPARATION_AVAILABLE||!Array.isArray(docs)||!validNightFeed(feed))return [];
 const rows=docs.filter(doc=>[3,13].includes(doc.status)&&doc.closedPackage!==true&&doc.titleSigned!==true&&doc.direction==='incoming'&&doc.type===524&&doc.needsOurSignature===true).filter(doc=>{const x=historicalManualProfile(nightMatch(doc,docs,feed));return hasPreparationOnlyProfile(x,doc.documentKey);});
 return rows.length===1?[rows[0].documentKey]:[];
}
// The individual service pilot is mutually exclusive with preparation and not part of any batch.
export const CURRENT_HISTORICAL_1_SIGNATURE_AVAILABLE=false;
export function signatureOnlyKeys(docs,feed){
 if(!CURRENT_HISTORICAL_1_SIGNATURE_AVAILABLE||!Array.isArray(docs)||!validNightFeed(feed))return [];
 const rows=docs.filter(doc=>[3,13].includes(doc.status)&&doc.closedPackage!==true&&doc.titleSigned!==true&&doc.direction==='incoming'&&doc.type===524&&doc.needsOurSignature===true).filter(doc=>{const x=historicalManualProfile(nightMatch(doc,docs,feed));return hasSignatureOnlyProfile(x,doc.documentKey);});
 return rows.length===1?[rows[0].documentKey]:[];
}
export const CURRENT_INCOMING_TITLE_SIGNATURE_AVAILABLE=false;
export function readyTitleCandidates(routeCandidates,authoritativeReplies=[],now=Date.now()){return CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE?verifiedReadyTitleCandidates(routeCandidates,authoritativeReplies,now):[];}
