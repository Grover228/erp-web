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
export const groupedDraftPrepareAction='withdrawal_grouped_draft_prepare';
export const groupedDraftReadbackAction='withdrawal_grouped_draft_readback';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export async function validatePreparedDraft(value){
 if(value?.prepared===false&&value.signEnabled===false&&value.sendEnabled===false)return {prepared:false};
 const b=value?.batch;
 if(value?.prepared!==true||value.signEnabled!==false||value.sendEnabled!==false||!uuid.test(b?.id)||!hex.test(b?.manifestHash)||!hex.test(b?.allocationDigest)||!hex.test(b?.sourceHash)||!hex.test(b?.proofHash)||!Number.isFinite(Date.parse(b?.sealedAt))||!Array.isArray(b?.documents)||b.documents.length!==108)return null;
 const ids=new Set(),refs=new Set();
 for(const d of b.documents){const key=d.date+'|'+d.reference;if(!uuid.test(d.id)||ids.has(d.id)||refs.has(key)||!/^\d{4}-\d{2}-\d{2}$/.test(d.date)||!/^\d+$/.test(d.reference)||!Number.isSafeInteger(d.count)||d.count<1||!Number.isSafeInteger(d.totalMinor)||d.totalMinor<0||!hex.test(d.payloadHash)||d.state!=='prepared'||Object.keys(d).some(k=>!['id','date','reference','count','totalMinor','payloadHash','state'].includes(k)))return null;ids.add(d.id);refs.add(key)}
 if(b.documents.reduce((a,d)=>a+d.count,0)!==2143||b.documents.reduce((a,d)=>a+d.totalMinor,0)!==60791328)return null;
 const canonical=JSON.stringify([b.id,b.proofHash,b.documents.map(d=>[d.id,d.payloadHash,d.count,d.totalMinor,d.date,d.reference])]);
 const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical)))].map(x=>x.toString(16).padStart(2,'0')).join('');
 if(hash!==b.manifestHash)return null;
 return {prepared:true,id:b.id,manifestHash:b.manifestHash,allocationDigest:b.allocationDigest,sealedAt:b.sealedAt,documents:b.documents.map(d=>({id:d.id,date:d.date,reference:d.reference,count:d.count,totalMinor:d.totalMinor,payloadHash:d.payloadHash,state:d.state}))};
}
