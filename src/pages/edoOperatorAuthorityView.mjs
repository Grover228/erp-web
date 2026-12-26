const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const guards=['exactDocument','documentTypeMatch','sourceFilenameMatch','delegationIdMatch','principalMatch','representativeMatch','validAtSignature','dateRangeConfirmed','operatorAuthorityAtSignatureConfirmed'];
export function canReviewOperatorAuthority(row,key){
 return !!row&&row.sourceKind==='service'&&row.group==='history'&&hex(key)&&row.documentKey===key&&row.legalReady===false&&row.sendEnabled===false;
}
export function validOperatorAuthorityResponse(reply,key){
 return !!reply&&reply.readOnly===true&&reply.scope==='operator_authority_at_signature'&&hex(key)&&reply.documentKey===key&&reply.operatorMetadataVerified===true&&reply.independentRegistryVerified===false&&reply.sellerTrustVerified===false&&reply.legalReady===false&&reply.sendEnabled===false&&['ACTIVE','CREATED','PROCESSING','EXPIRED','REVOKED','REJECTED','NONE','unknown'].includes(reply.status)&&Number.isSafeInteger(reply.recordCount)&&reply.recordCount>=0&&reply.recordCount<=10&&guards.every(k=>typeof reply[k]==='boolean')&&(!reply.operatorAuthorityAtSignatureConfirmed||(reply.recordCount===1&&reply.status==='ACTIVE'&&guards.every(k=>reply[k]===true)));
}
