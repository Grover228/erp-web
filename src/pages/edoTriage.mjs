const keyOk=k=>typeof k==='string'&&/^[a-f0-9]{64}$/.test(k);
export function classifyPending(documents,triage){
 const all=documents.filter(d=>d.direction==='incoming'&&d.needsOurSignature===true);
 const map=new Map();
 if(triage?.readOnly===true&&triage?.complete===true&&Array.isArray(triage.documents)){
  for(const row of triage.documents){if(keyOk(row.documentKey)&&typeof row.group==='string'&&/^(?:reconciled_candidate|hold_[a-z_]+)$/.test(row.group)&&row.legalReady===false&&typeof row.reason==='string'&&row.reason.length<=300){if(map.has(row.documentKey))map.set(row.documentKey,null);else map.set(row.documentKey,row)}}
 }
 const reconciled=[],hold=[];
 for(const doc of all){const item=keyOk(doc.documentKey)?map.get(doc.documentKey):null;const reason=item?.reason||'Требуется сверка с учётом';(item?.group==='reconciled_candidate'?reconciled:hold).push({doc,reason,signatureFlow:item?.group==='reconciled_candidate'&&['crpt_november','ozon_fine_fit','ozon_shop_joy'].includes(item.signatureFlow)?item.signatureFlow:null,signingProfile:item?.group==='reconciled_candidate'&&['fine_fit_november','fine_fit_october','shop_november','shop_october'].includes(item.signingProfile)?item.signingProfile:null});}
 return {reconciled,hold};
}
