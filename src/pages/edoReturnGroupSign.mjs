// Exact owner-authorized immutable return titles only. No renewal, no preparation.
import {groupInspectRequest} from './edoReturnGroupInspect.mjs';
import {validateTitleProof,sameTitleIdentity,proofFresh} from './edoCurrentTitle.mjs';
import {decodeBytes,hashBytes} from '../integrations/edoRepresentativeCryptoReview.mjs';
const VERSION='current-return-group-v1';
const MODE='operator_mchd_valid_at_signing';
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s);
export const RETURN_GROUP_SIGNATURE_AVAILABLE=true;
const must=(v,message='Точный статус пакета не подтверждён. Дальше не продолжаем.')=>{if(!v)throw Error(message);};
const keysMatch=(rows,g)=>Array.isArray(rows)&&rows.length===g.count&&new Set(rows.map(x=>x?.documentKey)).size===g.count&&rows.every(x=>g.keys.includes(x?.documentKey));
const hashSetMatch=(rows,g)=>keysMatch(rows,g)&&rows.every(x=>hex(x.buyerHash)&&x.buyerHash===g.authorizedTitles.find(y=>y.documentKey===x.documentKey)?.buyerHash);
export function exactSignaturePacket(groups){
 if(!RETURN_GROUP_SIGNATURE_AVAILABLE||!Array.isArray(groups)||groups.length!==2||new Set(groups.map(g=>g.kind)).size!==2||new Set(groups.map(g=>g.batchId)).size!==2||new Set(groups.flatMap(g=>g.keys)).size!==11)return null;
 if(groups.some(g=>!groupInspectRequest(g)||g.signatureAvailable!==true||g.preparationAvailable!==false||!keysMatch(g.authorizedTitles,g)||g.authorizedTitles.some(x=>!hex(x.buyerHash))||!keysMatch(g.members,g)||g.members.some(x=>typeof x.number!=='string'||!x.number||x.number.length>120||!date(x.receiptDate)||typeof x.name!=='string'||!x.name||x.name.length>180||!Number.isSafeInteger(x.amountMinor)||x.amountMinor<0))||new Set(groups.flatMap(g=>g.authorizedTitles.map(x=>x.buyerHash))).size!==11)return null;
 return groups.slice().sort((a,b)=>a.count-b.count);
}
function scope(r,g){return r?.version===VERSION&&r.readOnly===true&&r.kind===g.kind&&r.batchId===g.batchId&&r.size===g.count&&r.prepareEnabled===false&&r.sendEnabled===true&&r.profileProvisionEnabled===false&&r.profileEnableEnabled===false;}
export function groupProof(p,g,now=Date.now()){
 const pin=g.authorizedTitles.find(x=>x.documentKey===p?.documentKey);
 if(!pin||p.documentaryCaveatAcknowledged!==(g.kind==='return_documentary')||p.noMarkingMovementClaim!==true||p.sourceBuyerNameMismatchRequired!==false||p.sourceBuyerNameMismatchAcknowledged!==false)return null;
 return validateTitleProof(p,p.documentKey,{buyerHash:pin.buyerHash},now);
}
export function verifyGroupReadiness(r,g,now=Date.now()){
 if(!scope(r,g)||r.readyForOwnerSignature!==true||!hashSetMatch(r.authorizedTitles,g)||!keysMatch(r.proofs,g)||!hex(r.expectedBuyerInnHash))return null;
 const proofs=r.proofs.map(p=>groupProof(p,g,now));
 if(proofs.some(p=>!p||p.expectedBuyerInnHash!==r.expectedBuyerInnHash)||new Set(proofs.map(p=>p.sourceHash)).size!==g.count)return null;
 return {proofs,ownerHash:r.expectedBuyerInnHash};
}
export function verifyPacketOpened(r,g){
 if(r?.status!=='open'||!uuid(r.packetId)||r.count!==g.count||r.groupSize!==g.count||!hashSetMatch(r.members,g)||new Set(r.members.map(x=>x.ordinal)).size!==g.count||r.members.some(x=>!Number.isSafeInteger(x.ordinal)||x.ordinal<1||x.ordinal>g.count))return null;
 return {packetId:r.packetId,members:r.members.slice().sort((a,b)=>a.ordinal-b.ordinal)};
}
export function verifyPacketStatus(r,g,packetId=undefined){
 if(!scope(r,g)||r.repeatAllowed!==false||typeof r.packetKnown!=='boolean')return null;
 if(r.packet===null)return packetId===undefined&&r.packetKnown===false?{packet:null}:null;
 if(r.packetKnown!==true)return null;
 const p=r.packet;
 if(!p||!uuid(p.packetId)||packetId!==undefined&&p.packetId!==packetId||p.count!==g.count||!hashSetMatch(p.members,g)||new Set(p.members.map(x=>x.ordinal)).size!==g.count||p.members.some(x=>!Number.isSafeInteger(x.ordinal)||x.ordinal<1||x.ordinal>g.count||typeof x.state!=='string'||typeof x.eventKnown!=='boolean'||!(x.providerStatus===null||Number.isInteger(x.providerStatus))))return null;
 return {packet:{packetId:p.packetId,state:p.state,count:p.count,nextOrdinal:p.nextOrdinal,expiresAt:p.expiresAt,members:p.members.slice().sort((a,b)=>a.ordinal-b.ordinal)}};
}
export async function verifyBuyerPayload(r,g,packet,member,expected,now=Date.now()){
 if(r?.status!=='pinned_for_manual_review'||r.packetId!==packet.packetId||r.ordinal!==member.ordinal||r.documentKey!==member.documentKey||r.buyerHash!==member.buyerHash||r.sellerHash!==expected.sourceHash||r.sendEnabled!==true||r.serverSellerSignatureVerified!==false||r.confirmMode!==MODE||r.expectedBuyerInnHash!==expected.expectedBuyerInnHash||typeof r.xmlBase64!=='string')return null;
 const p=groupProof(r.titleProof,g,now);
 if(!sameTitleIdentity(p,expected)||r.expiresAt!==p.buyerExpiresAt||await hashBytes(decodeBytes(r.xmlBase64,256*1024))!==member.buyerHash)return null;
 return {proof:p,xmlBase64:r.xmlBase64};
}
async function call(g,action,extra,invoke){
 const req=groupInspectRequest(g);must(req);
 must(['readiness_group','packet_status','open_packet','buyer_payload','dispatch'].includes(action));
 const r=await invoke(req.endpoint,{...req.body,action,...extra});
 if(r?.error||!r?.data||r.data.error)throw Error('Ответ оператора не подтверждён. Повторная отправка запрещена.');
 return r.data;
}
export async function readSignaturePacketStatus(group,invoke,packetId){
 const status=verifyPacketStatus(await call(group,'packet_status',{},invoke),group,packetId);
 must(status,'Статус пакета не подтверждён. Не подписывайте повторно.');return status;
}
export async function checkSignaturePacket(groups,invoke,verifyOwner,onStage=()=>{},now=()=>Date.now()){
 const packet=exactSignaturePacket(groups);must(packet,'Защищённый список текущих 11 титулов не подтверждён.');
 const results=[];
 for(const g of packet){onStage({kind:g.kind,phase:'status'});const status=await readSignaturePacketStatus(g,invoke);must(status.packet===null,'У этой группы уже существует пакет подписи. Не повторяйте; нужна отдельная сверка статуса.');onStage({kind:g.kind,phase:'readiness'});
  const ready=verifyGroupReadiness(await call(g,'readiness_group',{},invoke),g,now());must(ready,'Не все текущие титулы группы готовы к подписи.');results.push({kind:g.kind,...ready});}
 const ownerHash=results[0].ownerHash;must(results.every(x=>x.ownerHash===ownerHash),'Личность владельца не совпала.');
 onStage({phase:'owner'});const certificates=await verifyOwner(ownerHash);must(Array.isArray(certificates)&&certificates.length>0,'Подходящий действующий сертификат владельца не найден.');
 return {results,ownerHash,certificates};
}
export function confirmedDispatch(r){return r?.status==='provider_confirmed'&&r.providerConfirmed===true&&r.packetStopped===false&&r.repeatAllowed===false;}
export async function sendExactSignaturePacket(groups,checked,consent,invoke,cryptoOps,onStage=()=>{},now=()=>Date.now()){
 const packet=exactSignaturePacket(groups);must(packet&&consent===true&&checked?.results?.length===2&&hex(checked.ownerHash),'Нет явного подтверждения владельца и точной сверки всех 11 титулов.');
 // Sign only a pinned byte sequence; every buyer payload and server proof is fresh.
 for(const g of packet){
  const baseline=checked.results.find(x=>x.kind===g.kind);must(baseline&&baseline.ownerHash===checked.ownerHash&&keysMatch(baseline.proofs,g));
  onStage({kind:g.kind,phase:'readiness'});
  const fresh=verifyGroupReadiness(await call(g,'readiness_group',{},invoke),g,now());must(fresh&&fresh.ownerHash===checked.ownerHash&&fresh.proofs.every(p=>sameTitleIdentity(p,baseline.proofs.find(x=>x.documentKey===p.documentKey))),'Состав или титул изменился. Подпись остановлена.');
  const prior=await readSignaturePacketStatus(g,invoke);must(prior.packet===null,'Пакет уже существует. Не повторяйте.');
  onStage({kind:g.kind,phase:'open'});
  const opened=verifyPacketOpened(await call(g,'open_packet',{confirmed:true,authorizedTitles:g.authorizedTitles},invoke),g);must(opened,'Создание пакета не подтверждено. Не повторяйте.');
  for(const member of opened.members){
   const expected=fresh.proofs.find(p=>p.documentKey===member.documentKey);must(expected);
   const fields={packetId:opened.packetId,ordinal:member.ordinal,documentKey:member.documentKey,buyerHash:member.buyerHash,sellerHash:expected.sourceHash,confirmed:true};
   onStage({kind:g.kind,documentKey:member.documentKey,phase:'payload'});
   const buyer=await verifyBuyerPayload(await call(g,'buyer_payload',fields,invoke),g,opened,member,expected,now());must(buyer,'Титул покупателя не подтверждён.');
   onStage({kind:g.kind,documentKey:member.documentKey,phase:'sign'});
   const signature=await cryptoOps.signBytes(buyer.xmlBase64,expected);must(typeof signature==='string'&&signature.length>0,'Подпись отменена. Отправка не началась.');
   onStage({kind:g.kind,documentKey:member.documentKey,phase:'verify'});
   const verified=await cryptoOps.verifyBuyerSignature(buyer.xmlBase64,signature,expected);must(verified===true,'Созданная подпись не подтверждена. Отправка не началась.');
   // The backend independently re-proves immediately before dispatch. Re-read only
   // if native PIN/verification took long enough to approach proof expiry.
   if(!proofFresh(buyer.proof,now())||now()-buyer.proof.checkedAt>90000){
    onStage({kind:g.kind,documentKey:member.documentKey,phase:'fresh'});
    const again=await verifyBuyerPayload(await call(g,'buyer_payload',fields,invoke),g,opened,member,expected,now());must(again&&again.xmlBase64===buyer.xmlBase64,'Титул изменился после проверки УКЭП. Отправка не началась.');
   }
   onStage({kind:g.kind,documentKey:member.documentKey,phase:'dispatch'});
   let response;
   try{response=await call(g,'dispatch',{...fields,signature,buyerLocalVerificationAttested:true,confirmMode:MODE},invoke)}catch(e){onStage({kind:g.kind,documentKey:member.documentKey,phase:'uncertain'});throw e;}
   if(!confirmedDispatch(response)){onStage({kind:g.kind,documentKey:member.documentKey,phase:'uncertain'});throw Error('Оператор не подтвердил документ. Все оставшиеся подписи остановлены; повтор запрещён.');}
   onStage({kind:g.kind,documentKey:member.documentKey,phase:'confirmed'});
  }
  onStage({kind:g.kind,phase:'packet_status'});
  const final=await readSignaturePacketStatus(g,invoke,opened.packetId);
  must(final.packet&&final.packet.state==='completed'&&final.packet.nextOrdinal===g.count+1&&final.packet.members.every(m=>m.state==='confirmed'&&m.eventKnown===true&&[4,61].includes(m.providerStatus)),'Завершение группы не подтверждено. Следующую группу не открываем.');
 }
 return {completed:true,count:11};
}
