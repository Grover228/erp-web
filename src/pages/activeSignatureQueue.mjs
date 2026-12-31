import {BLACK53_SCOPE,BLACK136_SCOPE} from './withdrawalOwnerSigning.mjs';
import {getVerifiedSignatureDocuments} from './fboDocumentsStage.mjs';
import {exactSignaturePacket} from './edoReturnGroupSign.mjs';
import {exactRecoverySignatureGroup} from './edoReturnRecoverySign.mjs';
import {canBegin} from './withdrawalOwnerSigning.mjs';
// Count documents only when the existing, exact signing route is enabled.
// Never infer readiness from mailbox pending counts, physical stock, a scan, or a draft alone.
const validId=x=>typeof x==='string'&&x.length>0;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const unique=(rows,key)=>rows.filter(x=>validId(key(x))&&rows.filter(y=>key(y)===key(x)).length===1);
export function deriveActiveSignature({chz=null,edo=null,incoming=null,incomingConfirmed=false,edoKnown=false,fbs=null,historical=null,historicalGrey=null,chzKnown=false,historicalKnown=false,historicalGreyKnown=false,historicalUtil=null,historicalUtilKnown=true,historicalBuyout=null,historicalBuyoutKnown=true,historicalBlack53=null,historicalBlack53Known=true,historicalBlack136=null,historicalBlack136Known=true}={}){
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
 const revisionBuyout=historicalBuyout?.batch?.id==='8aab8dae-8609-4c47-ac96-1f9cf36bac44';const historicBuyoutReady=historicalBuyoutKnown&&canBegin(historicalBuyout)&&(revisionBuyout?historicalBuyout.batch.allocationDigest==='e9e71f13aa481ec1cfd29c740593251eb640be76fde415b643a0c213aabb1e9a':historicalBuyout.batch?.id==='e03be3dc-dc7e-4cee-bc73-0e30f9b73ed4')&&historicalBuyout.batch.documents.length===3&&historicalBuyout.batch.documents.every((d,i)=>d.id===(revisionBuyout?["1a00bdf5-e3c8-4a72-9672-77d18ab0c0bf","30ac6714-e386-4aa5-bfeb-8d74da93b56b","a64afd65-95dd-4fdc-9f42-926459429b49"]:['78682d09-050c-40f9-b3b5-b87e5176def7','58906aba-bdf1-41e4-bec8-89a9d6fbf540','102448d8-11e1-4f79-aaf2-5dd8009bb974'])[i]&&(!revisionBuyout||d.payloadHash===["b597b86a60b1a7dcbc473c9035385d2e162dcf0c9ebf30db15c60d78fb3b96a8","f840833da13617ea9e0ffb163d2a5f8adb94444109d4cd02fbbf6e78321692fd","6df7cdd3d5d4909aa77557e6d661bef1282dfa655ee1c78e689f4bfc0e2342ab"][i])&&d.reference===['275542820260930','275542820261015','275542820261031'][i]&&d.count===[4,3,1][i]&&d.totalMinor===0)?historicalBuyout.batch.documents.filter(x=>x.state==='prepared'):[];
 const historicBlack53Ready=historicalBlack53Known&&canBegin(historicalBlack53)&&historicalBlack53.batch?.id===BLACK53_SCOPE.batch&&historicalBlack53.batch.allocationDigest===BLACK53_SCOPE.allocationDigest&&historicalBlack53.batch.documents.length===5&&historicalBlack53.batch.documents.every((d,i)=>d.id===BLACK53_SCOPE.ids[i]&&d.payloadHash===BLACK53_SCOPE.documents[i].payloadHash&&d.reference===BLACK53_SCOPE.documents[i].number&&d.date===BLACK53_SCOPE.documents[i].date&&d.count===BLACK53_SCOPE.documents[i].quantity&&d.totalMinor===0)?historicalBlack53.batch.documents.filter(x=>x.state==='prepared'):[];
 const historicBlack136Ready=historicalBlack136Known&&canBegin(historicalBlack136)&&historicalBlack136.batch?.id===BLACK136_SCOPE.batch&&historicalBlack136.batch.allocationDigest===BLACK136_SCOPE.allocationDigest&&historicalBlack136.batch.documents.length===32&&historicalBlack136.batch.documents.every((d,i)=>d.id===BLACK136_SCOPE.ids[i]&&d.payloadHash===BLACK136_SCOPE.documents[i].payloadHash&&d.reference===BLACK136_SCOPE.documents[i].reference&&d.date===BLACK136_SCOPE.documents[i].date&&d.count===BLACK136_SCOPE.documents[i].quantity&&d.totalMinor===BLACK136_SCOPE.documents[i].totalMinor)?historicalBlack136.batch.documents.filter(x=>x.state==='prepared'):[];
 const count=chzDocs.length+outgoing.length+individual.length+groupKeys.size+fbsReady.length+historicReady.length+historicGreyReady.length+historicUtilReady.length+historicBuyoutReady.length+historicBlack53Ready.length+historicBlack136Ready.length;
 const incomingPending=Number.isSafeInteger(incoming?.count)?incoming.count:null;
 const sourceKnown={
  marking:chzKnown&&!chzRows.some(x=>!x||typeof x.status!=="string"||x.status==="prepared"&&(!validId(x.id)||!positive(x.code_count)||(chz?.submitEnabled===true&&!chzDocs.includes(x)))),
  outgoing:edoKnown&&Array.isArray(edo?.documents)&&edo.documents.length<500&&!edo.documents.some(x=>!x||typeof x.status!=="string"||(edo.sendEnabled===true&&x.status==="ready_to_sign"&&!outgoing.includes(x))),
  incoming:incomingConfirmed,
  fbs:Array.isArray(fbs)&&!fbs.some(x=>x.status==="signature"&&x.signable!==true&&x.statusUnknown===true),
  historical:historicalKnown,historicalGrey:historicalGreyKnown,historicalUtil:historicalUtilKnown,historicalBuyout:historicalBuyoutKnown,historicalBlack53:historicalBlack53Known,historicalBlack136:historicalBlack136Known,
 };
 const sourceCounts={marking:chzDocs.length,outgoing:outgoing.length,incoming:individual.length+groupKeys.size,fbs:fbsReady.length,historical:historicReady.length,historicalGrey:historicGreyReady.length,historicalUtil:historicUtilReady.length,historicalBuyout:historicBuyoutReady.length,historicalBlack53:historicBlack53Ready.length,historicalBlack136:historicBlack136Ready.length};
 const unknown=Object.values(sourceKnown).some(x=>!x);

 return {count,unknown,sourceKnown,sourceCounts,important:count>0,chzDocs,outgoing,individual,returnGroups:packet??recovery,fbsReady,historicReady,historicGreyReady,historicUtilReady,historicBuyoutReady,historicBlack53Ready,historicBlack136Ready,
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
