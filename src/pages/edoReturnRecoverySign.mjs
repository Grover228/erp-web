// Exact evidence-linked existing child only; no packet creation, renewal, recovery, or other groups.
import {groupInspectRequest} from './edoReturnGroupInspect.mjs';
import {verifyGroupReadiness,verifyBuyerPayload,confirmedDispatch} from './edoReturnGroupSign.mjs';
import {sameTitleIdentity,proofFresh} from './edoCurrentTitle.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const must=(v,message='Состояние восстановленного пакета не подтверждено. Подпись остановлена.')=>{if(!v)throw Error(message)};
const keysMatch=(rows,g)=>Array.isArray(rows)&&rows.length===8&&new Set(rows.map(r=>r?.documentKey)).size===8&&rows.every(r=>g.keys.includes(r?.documentKey));
const pinsMatch=(rows,g)=>keysMatch(rows,g)&&new Set(rows.map(r=>r?.buyerHash)).size===8&&rows.every(r=>hex(r.buyerHash)&&g.authorizedRecoveryTitles.some(p=>p.documentKey===r.documentKey&&p.buyerHash===r.buyerHash));
export function exactRecoverySignatureGroup(g){
 if(!groupInspectRequest(g)||g.kind!=='return_documentary'||g.count!==8||g.recoverySignatureAvailable!==true||g.recoveryAvailable!==false||g.preparationAvailable!==false||g.signatureAvailable!==false||!g.recoveryChild||!uuid(g.recoveryChild.parentPacketId)||!uuid(g.recoveryChild.packetId)||g.recoveryChild.parentPacketId===g.recoveryChild.packetId||!keysMatch(g.authorizedRecoveryTitles,g)||!pinsMatch(g.authorizedTitles,g)||!keysMatch(g.members,g)||!g.members.every(m=>typeof m.number==='string'&&m.number.length>0&&m.number.length<=120&&typeof m.receiptDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(m.receiptDate)&&typeof m.name==='string'&&m.name.length>0&&m.name.length<=180&&Number.isSafeInteger(m.amountMinor)&&m.amountMinor>=0))return null;
 return g;
}
function scope(r,g){return r?.version==='current-return-group-v1'&&r.readOnly===true&&r.kind===g.kind&&r.batchId===g.batchId&&r.size===8&&r.recoveryEnabled===false&&r.prepareEnabled===false&&r.profileProvisionEnabled===false&&r.profileEnableEnabled===false&&r.sendEnabled===true;}
export function verifyRecoverySignPacket(r,g,phase,now=Date.now()){
 if(!exactRecoverySignatureGroup(g)||!scope(r,g)||r.packetKnown!==true||r.repeatAllowed!==false)return null;
 const p=r.packet,m=p?.members;
 if(!p||p.packetId!==g.recoveryChild.packetId||p.parentPacketId!==g.recoveryChild.parentPacketId||p.recoveryChild!==true||p.count!==8||!pinsMatch(m,g)||new Set(m.map(x=>x.ordinal)).size!==8||!m.every(x=>Number.isInteger(x.ordinal)&&x.ordinal>=1&&x.ordinal<=8))return null;
 if(phase==='initial'&&!(p.state==='open'&&p.nextOrdinal===1&&Number.isSafeInteger(p.expiresAt)&&p.expiresAt>now&&m.every(x=>x.state==='pending'&&x.eventKnown===false&&x.providerStatus===null)))return null;
 if(phase==='complete'&&!(p.state==='completed'&&p.nextOrdinal===9&&m.every(x=>x.state==='confirmed'&&x.eventKnown===true&&[4,61].includes(x.providerStatus))))return null;
 if(!['initial','complete'].includes(phase))return null;
 return {packetId:p.packetId,expiresAt:p.expiresAt,members:m.slice().sort((a,b)=>a.ordinal-b.ordinal)};
}
async function call(g,action,extra,invoke){const req=groupInspectRequest(g);must(exactRecoverySignatureGroup(g)&&req&&['packet_status','readiness_group','buyer_payload','dispatch'].includes(action));const r=await invoke(req.endpoint,{...req.body,action,...extra});if(r?.error||!r?.data||r.data.error)throw Error('Ответ оператора не подтверждён. Повторная отправка запрещена.');return r.data;}
async function readInitial(g,invoke,now){const p=verifyRecoverySignPacket(await call(g,'packet_status',{},invoke),g,'initial',now());must(p,'Восстановленный пакет не открыт, был использован или просрочен. Повтор запрещён.');return p;}
async function ready(g,invoke,now){const r=await call(g,'readiness_group',{},invoke);const proof=scope(r,g)?verifyGroupReadiness(r,g,now()):null;must(proof,'Не все восемь текущих титулов подтверждены.');return proof;}
export async function checkRecoverySignature(g,invoke,verifyOwner,onStage=()=>{},now=()=>Date.now()){
 must(exactRecoverySignatureGroup(g));onStage({kind:g.kind,phase:'status'});const packet=await readInitial(g,invoke,now);onStage({kind:g.kind,phase:'readiness'});const baseline=await ready(g,invoke,now);must(packet.expiresAt>now());onStage({phase:'owner'});const certificates=await verifyOwner(baseline.ownerHash);must(Array.isArray(certificates)&&certificates.length>0&&packet.expiresAt>now(),'Действующий сертификат не найден или срок пакета истёк.');return {packet,baseline,ownerHash:baseline.ownerHash,certificates};
}
export async function sendRecoverySignature(g,checked,consent,invoke,cryptoOps,onStage=()=>{},now=()=>Date.now()){
 must(exactRecoverySignatureGroup(g)&&consent===true&&checked?.packet?.packetId===g.recoveryChild.packetId&&hex(checked.ownerHash)&&keysMatch(checked.baseline?.proofs,g),'Нет явного подтверждения и точной текущей сверки.');
 onStage({kind:g.kind,phase:'status'});const packet=await readInitial(g,invoke,now);must(packet.expiresAt===checked.packet.expiresAt&&packet.members.every((m,i)=>m.documentKey===checked.packet.members[i]?.documentKey&&m.buyerHash===checked.packet.members[i]?.buyerHash));
 onStage({kind:g.kind,phase:'readiness'});const fresh=await ready(g,invoke,now);must(fresh.ownerHash===checked.ownerHash&&fresh.proofs.every(p=>sameTitleIdentity(p,checked.baseline.proofs.find(x=>x.documentKey===p.documentKey))),'Титул или состав изменился. Подпись остановлена.');
 for(const member of packet.members){
  must(packet.expiresAt>now(),'Срок восстановленного пакета истёк. Не повторяйте.');const expected=fresh.proofs.find(p=>p.documentKey===member.documentKey);must(expected);
  const fields={packetId:packet.packetId,ordinal:member.ordinal,documentKey:member.documentKey,buyerHash:member.buyerHash,sellerHash:expected.sourceHash,confirmed:true};
  onStage({kind:g.kind,documentKey:member.documentKey,phase:'payload'});const buyer=await verifyBuyerPayload(await call(g,'buyer_payload',fields,invoke),g,packet,member,expected,now());must(buyer&&packet.expiresAt>now(),'Байты титула или срок пакета не подтверждены.');
  onStage({kind:g.kind,documentKey:member.documentKey,phase:'sign'});const signature=await cryptoOps.signBytes(buyer.xmlBase64,expected);must(typeof signature==='string'&&signature.length>0,'Подпись отменена. Отправка не началась.');
  onStage({kind:g.kind,documentKey:member.documentKey,phase:'verify'});must(await cryptoOps.verifyBuyerSignature(buyer.xmlBase64,signature,expected)===true&&packet.expiresAt>now(),'Подпись или срок пакета не подтверждены. Отправка не началась.');
  if(!proofFresh(buyer.proof,now())||now()-buyer.proof.checkedAt>90000){onStage({kind:g.kind,documentKey:member.documentKey,phase:'fresh'});const again=await verifyBuyerPayload(await call(g,'buyer_payload',fields,invoke),g,packet,member,expected,now());must(again&&again.xmlBase64===buyer.xmlBase64&&packet.expiresAt>now(),'Титул или срок изменился. Отправка не началась.');}
  onStage({kind:g.kind,documentKey:member.documentKey,phase:'dispatch'});let r;try{r=await call(g,'dispatch',{...fields,signature,buyerLocalVerificationAttested:true,confirmMode:'operator_mchd_valid_at_signing'},invoke)}catch(e){onStage({kind:g.kind,documentKey:member.documentKey,phase:'uncertain'});throw e;}
  if(!confirmedDispatch(r)){onStage({kind:g.kind,documentKey:member.documentKey,phase:'uncertain'});throw Error('Оператор не подтвердил документ. Остальные подписи остановлены; повтор запрещён.');}onStage({kind:g.kind,documentKey:member.documentKey,phase:'confirmed'});
 }
 onStage({kind:g.kind,phase:'packet_status'});must(verifyRecoverySignPacket(await call(g,'packet_status',{},invoke),g,'complete',now()),'Завершение пакета не подтверждено. Повтор запрещён.');return {completed:true,count:8};
}
