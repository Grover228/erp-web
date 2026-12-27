import {nightMatch,validNightFeed,verifyNightSource,sourceRoutes,unmarkedReturnManualProfile,garmentReturnManualProfile,actManualReview} from './edoNightReview.mjs';
import {decodeBytes,hashBytes} from '../integrations/edoRepresentativeCryptoReview.mjs';
// Count expected for this review request, not a whitelist of private records.
export const expectedNightPackage=Object.freeze({service:3,act:7,return:11});
export const packageKinds=Object.freeze(['service','act','return']);
export const packageNames=Object.freeze({service:'УПД услуг',act:'Акты сверки',return:'Возвраты'});
export function buildNightPackage(report,feed){
 if(report?.wholeHistory!==true||!Array.isArray(report.documents)||!validNightFeed(feed))return null;
 const rows=feed.rows.map(row=>{
  const matches=report.documents.filter(d=>d.documentKey===row.documentKey);
  const doc=matches.length===1?matches[0]:null;
  const exact=doc?nightMatch(doc,report.documents,feed):null;
  return {row,archiveStatus:doc?.status??null,closedTitle:doc?.closedPackage===true||doc?.titleSigned===true,exact:!!exact,selectable:!!exact,match:!doc?'unmatched':!doc.needsOurSignature?'not_pending':!exact?'mismatch':'exact'};
 });
 // The current package is expected to contain 21 pending rows. Add an archive-only
 // fallback ONLY if the entire pending set has the exact expected composition,
 // every supplied source key belongs to that set, and each archive key is unique.
 // Do not silently attach unrelated newer incoming documents to this old package.
 const kindOf=d=>d.type===524?'service':d.type===520?'return':d.type===null?'act':null;
 const pending=report.documents.filter(d=>d.direction==='incoming'&&d.needsOurSignature===true);
 const keyOk=k=>typeof k==='string'&&/^[a-f0-9]{64}$/.test(k);
 const expectedCount=Object.values(expectedNightPackage).reduce((a,b)=>a+b,0);
 const completePending=pending.length===expectedCount&&pending.every(d=>keyOk(d.documentKey)&&kindOf(d)&&report.documents.filter(x=>x.documentKey===d.documentKey).length===1)&&packageKinds.every(k=>pending.filter(d=>kindOf(d)===k).length===expectedNightPackage[k])&&feed.rows.every(r=>pending.some(d=>d.documentKey===r.documentKey&&kindOf(d)===r.sourceKind));
 if(completePending){
  const known=new Set(feed.rows.map(r=>r.documentKey));
  for(const d of pending.filter(d=>!known.has(d.documentKey))){
   const sourceKind=kindOf(d),amount=typeof d.totalPriceSource==='string'&&/^\d+$/.test(d.totalPriceSource)&&Number.isSafeInteger(Number(d.totalPriceSource))&&Number(d.totalPriceSource)<=1e14?Number(d.totalPriceSource):null;
   const label=[d.businessName||d.party||'Контрагент не определён',d.typeLabel||packageNames[sourceKind],d.number?'№ '+d.number:''].filter(Boolean).join(' · ');
   rows.push({row:{documentKey:d.documentKey,sourceKind,number:d.number||null,date:d.date||d.createdDate||'Дата не подтверждена',totalMinor:amount,group:'hold',label,evidence:'Метаданные из текущего архива ЭДО. Точный защищённый источник для этой строки не подтверждён.',difference:'Требуется дополнительная сверка',legalReady:false,sendEnabled:false},exact:false,selectable:true,match:'no_source'});
  }
 }
 const counts=Object.fromEntries(packageKinds.map(k=>[k,rows.filter(x=>x.row.sourceKind===k).length]));
 return {rows,counts,total:rows.length,exact:rows.filter(x=>x.exact).length,expected:packageKinds.every(k=>counts[k]===expectedNightPackage[k]),asOf:feed.asOf,unattached:pending.filter(d=>!rows.some(x=>x.row.documentKey===d.documentKey)).length};
}
// Read-only operational projection. Do not infer renewal from capability flags.
export function incomingReviewMatrix(docs,feed){
 if(!Array.isArray(docs)||!validNightFeed(feed))return null;
 const pending=docs.filter(d=>d.direction==='incoming'&&d.needsOurSignature===true&&[3,13].includes(d.status));
 const exact=pending.map(d=>nightMatch(d,docs,feed)).filter(Boolean);
 const uncertain=exact.filter(r=>r.journalProjection?.readOnly===true&&r.journalProjection.state==='uncertain').map(r=>r.documentKey);
 const group=(kind,size,profile)=>{
  const rows=exact.filter(r=>profile(r));
  const profiles=rows.map(profile);
  if(rows.length!==size||new Set(profiles.map(x=>x.batchId)).size!==1||new Set(profiles.map(x=>x.pilotNumber)).size!==size)return null;
  const keys=rows.map(r=>r.documentKey),batchId=profiles[0].batchId;
  const matches=Array.isArray(feed.returnTitleWorkflows)?feed.returnTitleWorkflows.filter(x=>x?.kind===kind):[];
  const proof=matches.length===1?matches[0]:null;
  const complete=proof?.version==='current-return-group-v1'&&proof.readOnly===true&&proof.scope==='group'&&proof.batchId===batchId&&proof.size===size&&Array.isArray(proof.documentKeys)&&proof.documentKeys.length===size&&new Set(proof.documentKeys).size===size&&keys.every(k=>proof.documentKeys.includes(k))&&[true,false].includes(proof.prepareEnabled)&&[true,false].includes(proof.sendEnabled)&&!(proof.prepareEnabled&&proof.sendEnabled);
  const authorizedTitles=complete&&proof.prepareEnabled===false&&proof.sendEnabled===true&&proof.profileProvisionEnabled===false&&proof.profileEnableEnabled===false&&proof.signatureScope==='group'&&Array.isArray(proof.authorizedTitles)&&proof.authorizedTitles.length===size&&new Set(proof.authorizedTitles.map(x=>x?.documentKey)).size===size&&new Set(proof.authorizedTitles.map(x=>x?.buyerHash)).size===size&&proof.authorizedTitles.every(x=>keys.includes(x?.documentKey)&&typeof x.buyerHash==='string'&&/^[a-f0-9]{64}$/.test(x.buyerHash))?proof.authorizedTitles.map(x=>({documentKey:x.documentKey,buyerHash:x.buyerHash})):null;
  const incidentKey=complete&&kind==='return_documentary'&&proof.prepareEnabled===false&&proof.sendEnabled===false&&proof.profileProvisionEnabled===false&&proof.profileEnableEnabled===false&&proof.incidentInspectionAvailable===true&&keys.includes(proof.incidentDocumentKey)&&rows.filter(r=>r.journalProjection?.readOnly===true&&r.journalProjection.state==='uncertain'&&r.journalProjection.eventKnown===false&&r.journalProjection.providerStatus===null&&r.documentKey===proof.incidentDocumentKey).length===1?proof.incidentDocumentKey:null;
  const recoveryScope=complete&&kind==='return_documentary'&&proof.prepareEnabled===false&&(proof.sendEnabled===false||proof.sendEnabled===true&&proof.signatureScope==='recovery_child')&&proof.profileProvisionEnabled===false&&proof.profileEnableEnabled===false&&proof.recoveryScope==='documentary_pre_network_abort';
  const validUuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
  const recoveryChild=recoveryScope&&proof.recoveryChildKnown===true&&validUuid(proof.recoveryParentPacketId)&&validUuid(proof.recoveryChildPacketId)&&proof.recoveryParentPacketId!==proof.recoveryChildPacketId?{parentPacketId:proof.recoveryParentPacketId,packetId:proof.recoveryChildPacketId}:null;
  const recoveryPins=recoveryScope&&(incidentKey&&proof.incidentRecoveryAvailable===true||recoveryChild)&&Array.isArray(proof.authorizedRecoveryTitles)&&proof.authorizedRecoveryTitles.length===size&&new Set(proof.authorizedRecoveryTitles.map(x=>x?.documentKey)).size===size&&new Set(proof.authorizedRecoveryTitles.map(x=>x?.buyerHash)).size===size&&proof.authorizedRecoveryTitles.every(x=>keys.includes(x?.documentKey)&&typeof x.buyerHash==='string'&&/^[a-f0-9]{64}$/.test(x.buyerHash))?proof.authorizedRecoveryTitles.map(x=>({documentKey:x.documentKey,buyerHash:x.buyerHash})):null;
  const childSignaturePins=recoveryChild&&recoveryPins&&proof.signatureScope==='recovery_child'&&proof.sendEnabled===true&&Array.isArray(proof.authorizedTitles)&&proof.authorizedTitles.length===size&&new Set(proof.authorizedTitles.map(x=>x?.documentKey)).size===size&&proof.authorizedTitles.every(x=>recoveryPins.some(p=>p.documentKey===x?.documentKey&&p.buyerHash===x.buyerHash))?proof.authorizedTitles.map(x=>({documentKey:x.documentKey,buyerHash:x.buyerHash})):null;
  return {kind,count:size,keys,batchId,incidentKey,recoverySignatureAvailable:!!childSignaturePins,recoveryChild:recoveryPins?recoveryChild:null,recoveryAvailable:!!recoveryPins&&!!incidentKey&&!recoveryChild,authorizedRecoveryTitles:recoveryPins||[],members:profiles.map(p=>({documentKey:p.documentKey,number:p.number,receiptDate:p.receiptDate,name:p.name,amountMinor:p.amountMinor})),preparationAvailable:!!complete&&proof.prepareEnabled===true&&proof.sendEnabled===false&&proof.profileProvisionEnabled===true&&proof.profileEnableEnabled===true,signatureAvailable:!!authorizedTitles,authorizedTitles:authorizedTitles||childSignaturePins||[],expiredUnsent:!!complete&&proof.sendEnabled===false&&proof.allExpiredUnsent===true,projectionKnown:!!complete&&(!proof.sendEnabled||!!authorizedTitles||!!childSignaturePins)};
 };
 const groups=[group('return_unmarked',3,unmarkedReturnManualProfile),group('return_documentary',8,garmentReturnManualProfile)].filter(Boolean);
 const grouped=new Set(groups.flatMap(x=>x.keys));
 const knownKeys=new Set(exact.map(x=>x.documentKey));
 const actHandoffs=exact.filter(r=>r.sourceKind==='act').flatMap(r=>{
  const d=pending.find(x=>x.documentKey===r.documentKey),handoff=actManualReview(r);
  if(!handoff||!d||d.closedPackage===true||d.titleSigned===true)return [];
  return [{key:r.documentKey,date:r.date,label:r.label,balanceMinor:r.totalMinor,difference:r.difference,cabinet:handoff.cabinet,status:r.group==='matched'?'matched':handoff.ownerBalanceAccepted?'owner_accepted':'hold'}];
 }).sort((a,b)=>({matched:0,owner_accepted:1,hold:2}[a.status]-{matched:0,owner_accepted:1,hold:2}[b.status])||a.date.localeCompare(b.date)||a.key.localeCompare(b.key));

 return {pending:pending.length,exact:exact.length,uncertain,serviceUncertain:exact.filter(r=>r.sourceKind==='service'&&uncertain.includes(r.documentKey)).length,groups,returns:exact.filter(r=>r.sourceKind==='return').length,
  ungroupedReturns:exact.filter(r=>r.sourceKind==='return'&&!grouped.has(r.documentKey)).length,
  acts:exact.filter(r=>r.sourceKind==='act').length,actHandoffs,services:exact.filter(r=>r.sourceKind==='service').length,unmapped:pending.filter(d=>!knownKeys.has(d.documentKey)).length};
}
export function economicState(item){
 const r=item.row;
 if(item.match==='no_source')return {tone:'hold',label:'Требуется дополнительная сверка · источник не подтверждён'};
 if(item.match!=='exact')return {tone:'hold',label:'Не подтверждено по текущему архиву'};
 if(r.group==='matched'&&r.sourceKind==='act')return {tone:'ok',label:/сальдо.*(?:совпал|сверен)|(?:совпал|сверен).*сальдо/iu.test(r.difference)?'Сальдо сверено · отдельный маршрут акта':'Обороты совпали · отдельный маршрут акта'};
 if(r.group==='history')return {tone:'ok',label:'Исторический источник сверён'};
 if(r.group==='receipt')return {tone:'hold',label:'Требуется сверка приёмки'};
 if(r.group==='hold')return {tone:'hold',label:'Требуется уточнение'};
 return {tone:'hold',label:'Отдельная сверка требуется'};
}
// Tone represents current ERP legal-action eligibility, never an economic match.
export function packageActionState(item,signableKeys,current=true,titleRefreshKeys=[]){
 const row=item?.row;
 if(current&&item?.exact===true&&item.match==='exact'&&item.selectable===true&&row?.sourceKind!=='act'&&[3,13].includes(item.archiveStatus)&&item.closedTitle!==true&&Array.isArray(signableKeys)&&signableKeys.includes(row.documentKey))
  return {tone:'ok',label:'Готов к подписи'};
 if(item?.exact===true&&row?.journalProjection?.readOnly===true&&row.journalProjection.state==='uncertain')return {tone:'hold',label:'Статус не определён · нужна сверка'};
 if(item?.exact===true&&row?.sourceKind!=='act'&&titleRefreshKeys.includes(row?.documentKey))return {tone:'hold',label:'Требуется обновить титул'};
 if(current&&item?.exact===true&&row?.sourceKind==='act')
  return {tone:'hold',label:'Подписание отдельно'};
 return {tone:'hold',label:'Требуется проверка'};
}
export function remainingReview(item){
 if(item.match==='no_source')return 'Нужна точная сверка источника и экономического основания; проверка ЭП и полномочий — отдельно. Не готово к подписи.';
 if(!item.exact)return item.match==='not_pending'?'Статус входящего изменился. Обновить историю; этот источник не открываем.':'Точное соответствие архиву не подтверждено. Сверить дату, тип и номер/сумму по оригиналу.';
 const r=item.row;
 return r.sourceKind==='service'?'Проверить исходную ЭП, полномочия представителя и допустимый юридический маршрут УПД услуги.':
 r.sourceKind==='act'?'Проверить исходную ЭП и допустимый отдельный маршрут акта. Совпадение оборотов не означает готовность к подписи.':
 'Подтвердить физическую приёмку, точные позиции и допустимый маршрут возврата; сверка суммы не заменяет эти проверки.';
}
export function selectReviewKeys(pkg){return pkg?.rows.filter(x=>x.selectable).map(x=>x.row.documentKey)||[]}
export async function checkNightPackageSource(item,invoke){
 if(item?.match==='no_source')throw Error('Точный защищённый источник не подтверждён; требуется дополнительная сверка.');
 if(!item?.exact)throw Error('Источник не сопоставлен с архивом');
 const row=item.row,route=sourceRoutes[row.sourceKind];
 if(!route)throw Error('Источник не поддерживается');
 const response=await invoke(route.endpoint,{action:route.action,documentKey:row.documentKey,[route.selector]:row.sourceSelector});
 if(response?.error)throw Error('Источник не подтвердил запрос');
 const data=response?.data;
 if(!verifyNightSource(data,row,row.documentKey))throw Error('Ответ источника не совпал с выбранным документом');
 const content=decodeBytes(data.contentBase64,2*1024*1024),signature=decodeBytes(data.signatureBase64,256*1024);
 if(await hashBytes(content)!==(row.sourceKind==='act'?data.sellerPdfHash:data.sellerXmlHash)||await hashBytes(signature)!==data.sellerSignatureHash)throw Error('Контроль хэшей не совпал');
 // Binary contents deliberately never returned, stored, rendered or logged.
 return {verified:true,legalReady:false,sendEnabled:false};
}
