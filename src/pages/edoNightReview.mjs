// Public-safe, runtime-only review feed. No document identity, sums or evidence baked in.
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const short=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n&&!/[\x00-\x1f]/.test(x);
const iso=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
const types={service:524,return:520,act:null};
export const sourceRoutes=Object.freeze({
 service:{endpoint:'edo-legacy-services-source-review',action:'review_legacy_service',selector:'documentNumber'},
 act:{endpoint:'edo-reconciliation-acts-source-review',action:'review_act',selector:'actKey'},
 return:{endpoint:'edo-returns-source-review',action:'review_return',selector:'documentNumber'}
});
export function validNightFeed(r){
 if(r?.readOnly!==true||r.complete!==true||r.legalReady!==false||r.sendEnabled!==false||!iso(r.asOf)||!Array.isArray(r.rows)||r.rows.length>500)return false;
 const seen=new Set();
 return r.rows.every(x=>{if(!x||!hex(x.documentKey)||seen.has(x.documentKey)||!Object.hasOwn(types,x.sourceKind)||!short(x.sourceSelector,120)||!iso(x.date)||!Number.isSafeInteger(x.totalMinor)||Math.abs(x.totalMinor)>1e14||!['history','matched','hold','receipt'].includes(x.group)||!short(x.label,200)||!short(x.evidence,1200)||!short(x.difference,600)||x.legalReady!==false||x.sendEnabled!==false)return false;
 if(x.sourceKind==='act'?x.number!==null:(!short(x.number,120)||x.number!==x.sourceSelector||x.totalMinor<0))return false;seen.add(x.documentKey);return true;});
}
export function nightMatch(d,docs,feed,number){
 if(!validNightFeed(feed)||!d||d.direction!=='incoming'||!d.needsOurSignature||!hex(d.documentKey)||docs.filter(x=>x.documentKey===d.documentKey).length!==1)return null;
 const r=feed.rows.find(x=>x.documentKey===d.documentKey);
 if(!r||d.date!==r.date||d.type!==types[r.sourceKind]||(r.sourceKind!=='act'&&(d.totalPriceSource!==String(r.totalMinor)||(number&&number!==r.number))))return null;
 return {...r,asOf:feed.asOf};
}
export function verifyNightSource(s,row,key){
 return !!s&&s.readOnly===true&&s.localOnly===true&&s.exactSource===true&&s.receiptsUnchanged===true&&s.legalReady===false&&s.sendEnabled===false&&s.documentKey===key&&hex(s.sellerSignatureHash)&&(row.sourceKind==='act'?s.actKey===row.sourceSelector&&hex(s.sellerPdfHash):s.number===row.number&&s.date===row.date&&s.facts?.totalMinor===row.totalMinor&&hex(s.sellerXmlHash))&&typeof s.sellerFilename==='string'&&/^[^\\/\x00-\x1f]{1,250}\.(xml|pdf)$/i.test(s.sellerFilename);
}

// Protected runtime historical route only; no business facts or private IDs in bundle.
export function historicalManualProfile(row){const x=row?.historicalManualProfile;if(!x||row.group!=='history'||row.sourceKind!=='service'||!['historical_1','historical_2'].includes(x.route)||x.documentKey!==row.documentKey||x.number!==row.number||x.amountMinor!==row.totalMinor||x.date!==row.date||!short(x.name,180)||typeof x.prepareEnabled!=='boolean'||typeof x.sendEnabled!=='boolean')return null;return x;}

// Read-only handoff of PDF acts to the documented official cabinet; never a legal route.
export const ACT_CABINET_URL='https://markirovka.crpt.ru/';
export function actManualReview(row){if(row?.sourceKind!=='act'||!hex(row.documentKey)||!short(row.sourceSelector,120)||row.legalReady!==false||row.sendEnabled!==false)return null;const evidence=row.actOwnerReview;const verified=evidence?.mathematicalSignatureVerified===true&&evidence?.independentAuthorityVerified===false;const owner=evidence?.ownerBalanceAccepted===true&&evidence?.independentBalanceVerified===false;return {cabinet:row.sourceSelector.startsWith('cp_')?'Профиль → Документы от оператора → Закрывающие документы':'ЭДО Лайт → Входящие',signatureMathVerified:verified,ownerBalanceAccepted:owner,legalReady:false,sendEnabled:false,apiSupported:false};}
// Runtime owner-only return group profile. The source itself stays read-only.
export function unmarkedReturnManualProfile(row){
 const x=row?.unmarkedReturnManualProfile;
 if(!x||row.group!=='receipt'||row.sourceKind!=='return'||x.route!=='ozon_unmarked_return_batch'||x.documentKey!==row.documentKey||x.number!==row.number||x.amountMinor!==row.totalMinor||x.date!==row.date||x.receiptDate!==row.date||!short(x.name,180)||!/^\d{1,20}$/.test(x.pilotNumber||'')||!(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x.batchId||''))||typeof x.prepareEnabled!=='boolean'||typeof x.sendEnabled!=='boolean')return null;
 return x;
}

export function garmentReturnManualProfile(row){
 const x=row?.garmentReturnManualProfile;
 if(!x||row.group!=='receipt'||row.sourceKind!=='return'||x.route!=='ozon_garment_documentary_batch'||x.documentKey!==row.documentKey||x.number!==row.number||x.amountMinor!==row.totalMinor||x.date!==row.date||x.receiptDate!==row.date||!short(x.name,180)||!/^\d{1,20}$/.test(x.pilotNumber||'')||!(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x.batchId||''))||x.caveatVersion!=='garment-documentary-receipt-no-kiz-v1'||x.markingMovementConfirmed!==false||x.operatorAutomaticGisForwardingPossible!==true||typeof x.prepareEnabled!=='boolean'||typeof x.sendEnabled!=='boolean')return null;
 return x;
}
