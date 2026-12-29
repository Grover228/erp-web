export const greyPreviewAction='withdrawal_grey_project_preview';
const sizes=['bini-grey-54','bini-grey-56','bini-grey-58'],gtins=['04621208023088','04621208023071','04621208023064'],hex=/^[a-f0-9]{64}$/;
export function validateGreyPreview(v){
 if(v?.reviewOnly!==true||v?.complete!==true||v?.legalReady!==false||v?.writeEnabled!==false||v?.signEnabled!==false||v?.sendEnabled!==false||v?.groupingBasis!=='SR9471246'||v?.count!==238||v?.documentCount!==43||!Number.isSafeInteger(v?.totalMinor)||v.totalMinor<=0||!hex.test(v?.sourceHash)||!hex.test(v?.allocationDigest)||!Array.isArray(v.documents)||v.documents.length!==43||!Array.isArray(v.remaining)||v.remaining.length!==3||!Array.isArray(v.proofs)||v.proofs.length!==3)return null;
 const docs=v.documents.map(d=>({date:d.date,reference:d.reference,quantity:d.quantity,totalMinor:d.totalMinor,payloadHash:d.payloadHash}));
 if(docs.some(d=>!/^2026-(09|10|11)-\d\d$/.test(d.date)||!/^\d+$/.test(d.reference)||!Number.isSafeInteger(d.quantity)||d.quantity<1||!Number.isSafeInteger(d.totalMinor)||d.totalMinor<0||!hex.test(d.payloadHash))||new Set(docs.map(d=>d.date+'/'+d.reference)).size!==43||docs.reduce((n,d)=>n+d.quantity,0)!==238||docs.reduce((n,d)=>n+d.totalMinor,0)!==v.totalMinor)return null;
 if(v.remaining.some((r,i)=>r.article!==sizes[i]||r.count!==[4,5,5][i])||v.proofs.some((p,i)=>p.article!==sizes[i]||p.gtin!==gtins[i]||p.complete!==true||p.count!==84||!hex.test(p.cohortDigest)||!Number.isFinite(Date.parse(p.checkedAt))||!p.byEligibleDate||Object.values(p.byEligibleDate).some(n=>!Number.isSafeInteger(n)||n<=0)||Object.values(p.byEligibleDate).reduce((n,x)=>n+x,0)!==84))return null;
 return {docs,count:238,documentCount:43,totalMinor:v.totalMinor,allocationDigest:v.allocationDigest,proofs:v.proofs.map(p=>({article:p.article,count:p.count,checkedAt:p.checkedAt,byEligibleDate:p.byEligibleDate})),remaining:[4,5,5]};
}
export function greyFailure(v){
 const reasons={'exact_grey_cohort_unconfirmed':'Точные даты или статус старых КИЗ не подтверждены.','chronology capacity insufficient':'Не хватает кодов с датой ввода до конкретных отгрузок.','local_changed':'Локальный состав кодов изменился.','MOD unverified':'Место деятельности не подтверждено.','mapping_unavailable':'Карточки товаров не подтверждены.'};
 return reasons[v?.error]||'Сверка пока не подтверждена.';
}
export const greyDraftPrepareAction='withdrawal_grey_draft_prepare';
export const greyDraftReadbackAction='withdrawal_grey_draft_readback';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export async function validateGreyDraft(v){
 if(v?.prepared===false&&v.signEnabled===false&&v.sendEnabled===false)return {prepared:false};
 const b=v?.batch;
 if(v?.prepared!==true||v.signEnabled!==false||v.sendEnabled!==false||!uuid.test(b?.id)||!hex.test(b?.manifestHash)||!hex.test(b?.allocationDigest)||!hex.test(b?.proofHash)||!hex.test(b?.sourceHash)||!Number.isFinite(Date.parse(b.sealedAt))||!Array.isArray(b.documents)||b.documents.length!==43)return null;
 const docs=b.documents.map(d=>({id:d.id,date:d.date,reference:d.reference,count:d.count,totalMinor:d.totalMinor,payloadHash:d.payloadHash,state:d.state}));
 if(docs.some(d=>!uuid.test(d.id)||!/^2026-(09|10|11)-\d\d$/.test(d.date)||!/^\d+$/.test(d.reference)||!Number.isSafeInteger(d.count)||d.count<1||!Number.isSafeInteger(d.totalMinor)||d.totalMinor<0||!hex.test(d.payloadHash)||d.state!=='prepared')||new Set(docs.map(d=>d.id)).size!==43||new Set(docs.map(d=>d.date+'/'+d.reference)).size!==43||docs.reduce((n,d)=>n+d.count,0)!==238)return null;
 const totalMinor=docs.reduce((n,d)=>n+d.totalMinor,0);if(!Number.isSafeInteger(totalMinor)||totalMinor<=0)return null;
 const canonical=JSON.stringify([b.id,b.proofHash,docs.map(d=>[d.id,d.payloadHash,d.count,d.totalMinor,d.date,d.reference])]);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical)))).map(x=>x.toString(16).padStart(2,'0')).join('');
 if(digest!==b.manifestHash)return null;
 return {prepared:true,id:b.id,manifestHash:b.manifestHash,allocationDigest:b.allocationDigest,totalMinor,docs};
}
