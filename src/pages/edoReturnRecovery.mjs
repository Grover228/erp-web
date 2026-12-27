// Technical recovery of one independently proved pre-network incident; no signing route.
import {incidentRequest,verifyIncidentPacket} from './edoReturnIncident.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const pinsMatch=(pins,g)=>Array.isArray(pins)&&pins.length===8&&new Set(pins.map(p=>p?.documentKey)).size===8&&new Set(pins.map(p=>p?.buyerHash)).size===8&&pins.every(p=>g.keys.includes(p?.documentKey)&&hex(p.buyerHash));
const samePins=(members,g)=>pinsMatch(members,g)&&members.every(m=>g.authorizedRecoveryTitles.some(p=>p.documentKey===m.documentKey&&p.buyerHash===m.buyerHash));
export function recoveryRequest(g){
 const req=incidentRequest(g);
 if(!req||g.recoveryAvailable!==true||!pinsMatch(g.authorizedRecoveryTitles,g))return null;
 return req;
}
export function verifyRecoveryParent(r,g){return !!recoveryRequest(g)&&r?.recoveryEnabled===true&&verifyIncidentPacket(r,g)&&r.packet.parentPacketId===null&&r.packet.recoveryChild===false&&samePins(r.packet.members,g);}
export function verifyRecoveryChild(r,g,childId,parentId,now=Date.now()){
 const p=r?.packet,m=p?.members;
 if(!recoveryRequest(g)||r.version!=='current-return-group-v1'||r.readOnly!==true||r.kind!==g.kind||r.batchId!==g.batchId||r.size!==8||r.prepareEnabled!==false||r.profileProvisionEnabled!==false||r.profileEnableEnabled!==false||r.sendEnabled!==false||r.recoveryEnabled!==true||r.repeatAllowed!==false||r.packetKnown!==true||!p||!uuid(childId)||!uuid(parentId)||childId===parentId||p.packetId!==childId||p.parentPacketId!==parentId||p.recoveryChild!==true||p.state!=='open'||p.count!==8||p.nextOrdinal!==1||!Number.isSafeInteger(p.expiresAt)||p.expiresAt<=now||!samePins(m,g)||new Set(m.map(x=>x.ordinal)).size!==8||!m.every(x=>Number.isInteger(x.ordinal)&&x.ordinal>=1&&x.ordinal<=8&&x.state==='pending'&&x.eventKnown===false&&x.providerStatus===null))return null;
 return {packetId:childId,count:8,expiresAt:p.expiresAt};
}
export async function recoverReturnIncident(g,confirmed,invoke,onStage=()=>{},now=()=>Date.now()){
 const req=recoveryRequest(g);if(!req||confirmed!==true)throw Error('Точный пакет и явное подтверждение восстановления отсутствуют.');
 const read=async()=>{const r=await invoke(req.endpoint,req.body);if(r?.error||!r?.data)throw Error('Журнал не подтверждён. Не повторяйте восстановление.');return r.data};
 onStage('status');const prior=await read();if(!verifyRecoveryParent(prior,g))throw Error('Исходный остановленный пакет не подтверждён. Не повторяйте восстановление.');
 onStage('recover');const r=await invoke(req.endpoint,{...req.body,action:'recover_incident',confirmed:true,authorizedTitles:g.authorizedRecoveryTitles}),d=r?.data;
 if(r?.error||d?.status!=='local_recovery_child_opened'||d.count!==8||!uuid(d.packetId)||d.packetId===prior.packet.packetId||d.sourceProofConfirmed!==true||d.providerAction!==false||d.signed!==false||d.repeatAllowed!==false)throw Error('Результат восстановления не подтверждён. Не повторяйте; сначала проверьте журнал.');
 onStage('child');const child=verifyRecoveryChild(await read(),g,d.packetId,prior.packet.packetId,now());if(!child)throw Error('Новый пакет не подтверждён. Не повторяйте; нужна сверка журнала.');
 return child;
}
