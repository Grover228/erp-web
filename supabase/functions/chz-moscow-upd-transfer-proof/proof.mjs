const statuses=new Set(["EMITTED","APPLIED","INTRODUCED","WRITTEN_OFF","RETIRED","DISAGGREGATION"]);
const assert=(v,e)=>{if(!v)throw Error(e)};
export const exactCis=(raw)=>{if(typeof raw!=="string")throw Error("source_code");const p=raw.replace(/^\]d2/,"").replace(/^\x1d/,"").split("\x1d");assert(/^01\d{14}21[!-~]{13}$/.test(p[0])&&(p.length===1||(/^91[!-~]+$/.test(p[1])&&p.slice(2).every(x=>/^92[!-~]+$/.test(x)))),"source_code");return p[0]};
export function classifyBatch(cises,answer,seller,recipient){
 const allowed=new Set(cises), rec=new Map(), result=[];
 if(Array.isArray(answer)&&answer.length<=cises.length){for(const row of answer){const x=row?.cisInfo,k=x?.requestedCis??x?.cis;if(!allowed.has(k)||rec.has(k)){return cises.map(()=>({holder:"unknown",status:"unknown"}))}rec.set(k,row)}}
 for(const k of cises){const row=rec.get(k),x=row?.cisInfo;
  const exact=!!x&&!row.errorCode&&!row.errorMessage&&x.cis===k&&(x.requestedCis===undefined||x.requestedCis===k)&&typeof x.gtin==="string"&&/^\d{13,14}$/.test(x.gtin)&&x.gtin.padStart(14,"0")===k.slice(2,16)&&x.productGroup==="lp"&&x.packageType==="UNIT";
  if(!exact){result.push({holder:"unknown",status:"unknown"});continue;}
  const holder=typeof x.ownerInn==="string"&&/^\d{10}(?:\d{2})?$/.test(x.ownerInn)?x.ownerInn===recipient?"recipient":x.ownerInn===seller?"own":"other":"unknown";
  result.push({holder,status:statuses.has(x.status)?x.status:"unknown"});
 }
 return result;
}
export function summarize(results,total,startedAt,checkedAt,error=null){const counts={recipient:0,own:0,other:0,unknown:0},byStatus={};for(const r of results){counts[r.holder]++;byStatus[r.status]=(byStatus[r.status]??0)+1}const unqueried=total-results.length;counts.unknown+=unqueried;if(unqueried)byStatus.unknown=(byStatus.unknown??0)+unqueried;return {readOnly:true,total,checked:results.length,counts,byStatus,allRecipient:counts.recipient===total&&unqueried===0,complete:unqueried===0&&counts.unknown===0,error,startedAt,checkedAt}};
export function verifyMeta(row,meta,returned,pin,owner,seller,recipient){
 assert(row?.id===pin.id&&row.selection_id===pin.selection&&row.edo_id===pin.edo&&row.order_number===pin.order&&row.document_number===pin.number&&row.document_date===pin.date&&row.quantity===42&&row.seller_inn===seller&&row.recipient_inn===recipient&&row.file_hash===pin.original&&row.returned_hash===pin.returned&&row.signing_actor===owner&&Number.isFinite(Date.parse(row.signing_requested_at))&&["sent","delivered_awaiting_recipient","delivered_no_signature","recipient_signed"].includes(row.status),"scope");
 for(const [m,h] of [[meta,pin.original],[returned,pin.returned]])assert(m.sha256===h&&m.codeCount===42&&m.quantity===42&&m.sellerInn===seller&&m.recipientInn===recipient&&m.orderNumber===pin.order&&m.number===pin.number&&m.date===pin.date&&m.codesHash===row.codes_hash,"xml_pin");
}
export function sessionValid(s,now){return typeof s?.gis_token==="string"&&s.gis_token.length>0&&Date.parse(s.gis_expires_at)>now}
export async function runRead(cises,seller,recipient,lookup,{now=()=>new Date().toISOString(),pause=()=>Promise.resolve(),timeBudget=65000,monotonic=()=>Date.now()}={}){
 assert(cises.length===42&&new Set(cises).size===42&&cises.every(x=>exactCis(x)===x),"source_code");
 const started=monotonic(),startedAt=now(),out=[];let err=null;
 for(let i=0;i<cises.length;i+=3){if(monotonic()-started>timeBudget){err="time_budget";break}const batch=cises.slice(i,i+3);try{out.push(...classifyBatch(batch,await lookup(batch),seller,recipient))}catch{err="provider_unconfirmed";break}if(i+3<cises.length)await pause()}
 return summarize(out,cises.length,startedAt,now(),err);
}