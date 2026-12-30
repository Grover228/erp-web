import {getVerifiedSignatureDocuments} from './fboDocumentsStage.mjs';
import {exactSignaturePacket} from './edoReturnGroupSign.mjs';
import {exactRecoverySignatureGroup} from './edoReturnRecoverySign.mjs';
import {canBegin} from './withdrawalOwnerSigning.mjs';
// Count documents only when the existing, exact signing route is enabled.
// Never infer readiness from mailbox pending counts, physical stock, a scan, or a draft alone.
const validId=x=>typeof x==='string'&&x.length>0;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const unique=(rows,key)=>rows.filter(x=>validId(key(x))&&rows.filter(y=>key(y)===key(x)).length===1);
export function deriveActiveSignature({chz=null,edo=null,incoming=null,incomingConfirmed=false,edoKnown=false,fbs=null,historical=null,historicalGrey=null,chzKnown=false,historicalKnown=false,historicalGreyKnown=false,historicalUtil=null,historicalUtilKnown=true,historicalBuyout=null,historicalBuyoutKnown=true}={}){
 const chzRows=Array.isArray(chz?.documents)?chz.documents:[];
 const chzDocs=chzKnown&&chz?.submitEnabled===true?unique(chzRows,x=>x?.id).filter(x=>x.status==='prepared'&&positive(x.code_count)):[];
 const outgoing=edoKnown&&edo?.sendEnabled===true?getVerifiedSignatureDocuments(edo.documents):[];
 const groups=Array.isArray(incoming?.matrix?.groups)?incoming.matrix.groups:[];
 const packet=incomingConfirmed?exactSignaturePacket(groups):null;
 const recovery=incomingConfirmed?groups.filter(g=>!!exactRecoverySignatureGroup(g)):[];
 // A return packet is indivisible, and a document must only appear once even if
 // more than one readiness projection reports it.
 const groupKeys=new Set([...(packet??[]),...recovery].flatMap(g=>g.keys));
 const individual=incomingConfirmed?unique(Array.isArray(incoming?.signable)?incoming.signable:[],x=>x?.documentKey).filter(x=>!groupKeys.has(x.documentKey)):[];
 const fbsReady=Array.isArray(fbs)?unique(fbs,x=>x?.postingNumber).filter(x=>x.status==='signature'&&x.signable===true&&validId(x.documentId)):[];
 const historicReady=historicalKnown&&canBegin(historical)?historical.batch.documents.filter(x=>x.state==='prepared'):[];
 const historicGreyReady=historicalGreyKnown&&canBegin(historicalGrey)?historicalGrey.batch.documents.filter(x=>x.state==="prepared"):[];
 const historicUtilReady=historicalUtilKnown&&canBegin(historicalUtil)&&historicalUtil.batch?.id==='96442ac3-0b1f-4dfb-906b-ec18050862a4'&&historicalUtil.batch.documents.length===1?historicalUtil.batch.documents.filter(x=>x.state==='prepared'&&x.id==='b3774db1-ede4-4f60-b19c-b2eb0f70a7b5'&&x.payloadHash==='1662c25a86f2637e24f7004a8e30e20ce840653bbb2cd44a7877eebed880e220'&&x.count===1&&x.totalMinor===0):[];
 const historicBuyoutReady=historicalBuyoutKnown&&canBegin(historicalBuyout)&&historicalBuyout.batch?.id==='e03be3dc-dc7e-4cee-bc73-0e30f9b73ed4'&&historicalBuyout.batch.documents.length===3&&historicalBuyout.batch.documents.every((d,i)=>d.id===['78682d09-050c-40f9-b3b5-b87e5176def7','58906aba-bdf1-41e4-bec8-89a9d6fbf540','102448d8-11e1-4f79-aaf2-5dd8009bb974'][i]&&d.reference===['275542820260930','275542820261015','275542820261031'][i]&&d.count===[4,3,1][i]&&d.totalMinor===0)?historicalBuyout.batch.documents.filter(x=>x.state==='prepared'):[];
 const count=chzDocs.length+outgoing.length+individual.length+groupKeys.size+fbsReady.length+historicReady.length+historicGreyReady.length+historicUtilReady.length+historicBuyoutReady.length;
 const incomingPending=Number.isSafeInteger(incoming?.count)?incoming.count:null;
 const sourceKnown={
  marking:chzKnown&&!chzRows.some(x=>!x||typeof x.status!=="string"||x.status==="prepared"&&(!validId(x.id)||!positive(x.code_count)||(chz?.submitEnabled===true&&!chzDocs.includes(x)))),
  outgoing:edoKnown&&Array.isArray(edo?.documents)&&edo.documents.length<500&&!edo.documents.some(x=>!x||typeof x.status!=="string"||(edo.sendEnabled===true&&x.status==="ready_to_sign"&&!outgoing.includes(x))),
  incoming:incomingConfirmed,
  fbs:Array.isArray(fbs)&&!fbs.some(x=>x.status==="signature"&&x.signable!==true&&x.statusUnknown===true),
  historical:historicalKnown,historicalGrey:historicalGreyKnown,historicalUtil:historicalUtilKnown,historicalBuyout:historicalBuyoutKnown,
 };
 const sourceCounts={marking:chzDocs.length,outgoing:outgoing.length,incoming:individual.length+groupKeys.size,fbs:fbsReady.length,historical:historicReady.length,historicalGrey:historicGreyReady.length,historicalUtil:historicUtilReady.length,historicalBuyout:historicBuyoutReady.length};
 const unknown=Object.values(sourceKnown).some(x=>!x);

 return {count,unknown,sourceKnown,sourceCounts,important:count>0,chzDocs,outgoing,individual,returnGroups:packet??recovery,fbsReady,historicReady,historicGreyReady,historicUtilReady,historicBuyoutReady,
  markingCodes:chzDocs.reduce((n,x)=>n+x.code_count,0),incomingReady:individual.length+groupKeys.size,incomingPending,
  reviewCount:incomingPending===null?null:Math.max(0,incomingPending-individual.length-groupKeys.size)};
}

// Retain the last complete source count outside the current actionable count.
export function retainLastKnownReady(previous,active){
 const next={...previous};let unconfirmedReadyCount=0;
 for(const source of Object.keys(active.sourceCounts)){
  if(active.sourceKnown[source])next[source]=active.sourceCounts[source];
  else unconfirmedReadyCount+=Math.max(0,(next[source]??0)-active.sourceCounts[source]);
 }
 return {last:next,unconfirmedReadyCount};
}
