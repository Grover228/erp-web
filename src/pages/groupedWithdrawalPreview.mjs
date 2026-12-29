export const groupedPreviewAction='withdrawal_grouped_project_preview';
const hex=/^[a-f0-9]{64}$/;
const counts={'bini-black-54':79,'bini-black-56':73,'bini-black-58':77};
export function validateGroupedPreview(value){
 if(value?.reviewOnly!==true||value?.legalReady!==false||value?.signEnabled!==false||value?.sendEnabled!==false||value?.writeEnabled!==false||value.count!==2143||value.documentCount!==108||value.totalMinor!==60791328||!hex.test(value.allocationDigest)||!hex.test(value.sourceHash)||!Array.isArray(value.documents)||value.documents.length!==108||!Array.isArray(value.remaining)||value.remaining.length!==3||!Array.isArray(value.proofs)||value.proofs.length!==3)return null;
 const seen=new Set(),articles=new Set();
 for(const r of value.remaining){if(!Object.hasOwn(counts,r.article)||articles.has(r.article)||r.count!==counts[r.article])return null;articles.add(r.article)}
 articles.clear();
 for(const p of value.proofs){if(!Object.hasOwn(counts,p.article)||articles.has(p.article)||!hex.test(p.cohortDigest)||!Number.isFinite(Date.parse(p.checkedAt)))return null;articles.add(p.article)}
 for(const d of value.documents){const key=d.date+'|'+d.reference;if(!/^\d{4}-\d{2}-\d{2}$/.test(d.date)||typeof d.reference!=='string'||!/^\d+$/.test(d.reference)||seen.has(key)||!Number.isSafeInteger(d.quantity)||d.quantity<1||!Number.isSafeInteger(d.totalMinor)||d.totalMinor<0||!hex.test(d.payloadHash)||Object.keys(d).some(k=>!['date','reference','quantity','totalMinor','payloadHash'].includes(k)))return null;seen.add(key)}
 if(value.documents.reduce((a,d)=>a+d.quantity,0)!==2143||value.documents.reduce((a,d)=>a+d.totalMinor,0)!==60791328)return null;
 return {count:value.count,documentCount:value.documentCount,totalMinor:value.totalMinor,allocationDigest:value.allocationDigest,remaining:value.remaining.map(r=>({article:r.article,count:r.count})),proofs:value.proofs.map(p=>({article:p.article,checkedAt:p.checkedAt,cohortDigest:p.cohortDigest})),documents:value.documents.map(d=>({date:d.date,reference:d.reference,quantity:d.quantity,totalMinor:d.totalMinor,payloadHash:d.payloadHash}))};
}
