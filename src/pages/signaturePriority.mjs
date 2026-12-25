import {getVerifiedSignatureDocuments} from "./fboDocumentsStage.mjs";
export function summarizeSignaturePriority(chz,edo){
 const count=chz?.awaitingSignature;
 const codes=Number.isSafeInteger(count)&&count>=0?count:null;
 const list=Array.isArray(edo)?edo:null;
 const ready=getVerifiedSignatureDocuments(list);
 const uncertain=!list||list.length>=500||list.some(r=>!r||typeof r.status!=="string"||(r.status==="ready_to_sign"&&!ready.includes(r)));
 const updCount=ready.length;
 return {codes,updCount,updExact:!uncertain,important:(codes??0)>0||updCount>0,unknown:codes===null||uncertain};
}
export function signatureUpdText(summary){return summary.updExact?String(summary.updCount):summary.updCount>0?"≥"+summary.updCount:"—"}
