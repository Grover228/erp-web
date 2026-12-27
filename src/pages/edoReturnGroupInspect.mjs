// A source-only check: all membership and safety flags must be from the protected feed.
const version='current-return-group-v1';
const kinds=Object.freeze({return_unmarked:{size:3,endpoint:'edo-ozon-unmarked-return-batch'},return_documentary:{size:8,endpoint:'edo-ozon-garment-documentary-batch'}});
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
export const RETURN_GROUP_INSPECTION_AVAILABLE=true;
export function groupInspectRequest(group){
 const config=group&&Object.hasOwn(kinds,group.kind)?kinds[group.kind]:null;
 if(!RETURN_GROUP_INSPECTION_AVAILABLE||!config||group.projectionKnown!==true||group.count!==config.size||!uuid(group.batchId)||!Array.isArray(group.keys)||group.keys.length!==config.size||new Set(group.keys).size!==config.size||!group.keys.every(hex))return null;
 return {endpoint:config.endpoint,body:{action:'inspect_group',batchId:group.batchId,documentKeys:[...group.keys].sort()}};
}
export function verifyGroupInspection(reply,group,now=Date.now()){
 const req=groupInspectRequest(group);
 if(!req||!reply||reply.version!==version||reply.readOnly!==true||reply.kind!==group.kind||reply.batchId!==group.batchId||reply.count!==group.count||reply.sourceVerified!==true||reply.journalGroupMatchedToOperator!==true||reply.allExpiredUnsent!==true||reply.readyForOwnerSignature!==false||reply.prepareEnabled!==false||reply.sendEnabled!==false||!Number.isSafeInteger(reply.checkedAt)||!Number.isSafeInteger(now)||reply.checkedAt>now+10000||now-reply.checkedAt>120000||!Array.isArray(reply.rows)||reply.rows.length!==group.count)return null;
 const seen=new Set();
 for(const r of reply.rows){if(!r||!hex(r.documentKey)||seen.has(r.documentKey)||!req.body.documentKeys.includes(r.documentKey)||r.sourceVerified!==true||r.eventAbsent!==true||r.expiredUnsent!==true||r.journalGroupMatchedToOperator!==true||typeof r.sourceNameAckRequired!=='boolean')return null;seen.add(r.documentKey);}
 return {count:group.count,checkedAt:reply.checkedAt,nameCaveatCount:reply.rows.filter(r=>r.sourceNameAckRequired).length};
}
export async function inspectReturnGroup(group,invoke,now=()=>Date.now()){
 const req=groupInspectRequest(group);if(!req)throw Error('Состав группы не подтверждён.');
 const r=await invoke(req.endpoint,req.body);
 if(r?.error)throw Error('Группа не подтверждена. Нужна сверка источника либо статуса оператора.');
 const proof=verifyGroupInspection(r?.data,group,now());
 if(!proof)throw Error('Доказательство для всей группы не подтверждено. Подготовка и подпись недоступны.');
 return proof;
}
