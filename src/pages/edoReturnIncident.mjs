import {groupInspectRequest} from './edoReturnGroupInspect.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
export function incidentRequest(g){
 const req=groupInspectRequest(g);
 if(!req||g.kind!=='return_documentary'||g.count!==8||g.preparationAvailable!==false||g.signatureAvailable!==false||!hex(g.incidentKey)||!g.keys.includes(g.incidentKey))return null;
 return {...req,body:{...req.body,action:'packet_status'}};
}
export function verifyIncidentPacket(r,g){
 if(!incidentRequest(g)||r?.version!=='current-return-group-v1'||r.readOnly!==true||r.kind!==g.kind||r.batchId!==g.batchId||r.size!==8||r.prepareEnabled!==false||r.profileProvisionEnabled!==false||r.profileEnableEnabled!==false||r.sendEnabled!==false||r.repeatAllowed!==false||r.packetKnown!==true)return false;
 const p=r.packet,m=p?.members;
 if(!p||!uuid(p.packetId)||p.state!=='stopped'||p.count!==8||p.nextOrdinal!==1||!Array.isArray(m)||m.length!==8||new Set(m.map(x=>x?.ordinal)).size!==8||new Set(m.map(x=>x?.documentKey)).size!==8||!m.every(x=>Number.isInteger(x?.ordinal)&&x.ordinal>=1&&x.ordinal<=8&&g.keys.includes(x.documentKey)&&hex(x.buyerHash)&&x.eventKnown===false&&x.providerStatus===null))return false;
 return m.every(x=>x.ordinal===1?x.documentKey===g.incidentKey&&x.state==='uncertain':x.state==='pending');
}
export function verifyIncidentProof(r,g,now=Date.now()){
 if(!incidentRequest(g)||r?.version!=='return-incident-v1'||r.readOnly!==true||r.documentKey!==g.incidentKey||![3,13].includes(r.providerStatus)||r.titleSigned!==false||r.sourceMatched!==true||r.receiptUnchanged!==true||r.noBuyerOrUnknownEvents!==true||r.storedBuyerHashMatched!==true||r.eventKnown!==false||r.localPreNetworkReject!==true||r.attemptedCount!==1||r.pendingCount!==7||!Number.isSafeInteger(r.attemptDurationMs)||r.attemptDurationMs<0||r.repeatAllowed!==false||r.recoveryEnabled!==false||!Number.isSafeInteger(r.checkedAt)||!Number.isSafeInteger(now)||r.checkedAt>now+10000||now-r.checkedAt>120000)return null;
 return {checkedAt:r.checkedAt,providerStatus:r.providerStatus,attemptedCount:1,pendingCount:7};
}
export async function inspectReturnIncident(g,invoke,now=()=>Date.now()){
 const req=incidentRequest(g);if(!req)throw Error('Точный инцидент не подтверждён. Повтор запрещён.');
 const p=await invoke(req.endpoint,req.body);if(p?.error||!verifyIncidentPacket(p?.data,g))throw Error('Статус остановленного пакета не подтверждён. Повтор запрещён.');
 const response=await invoke(req.endpoint,{...req.body,action:'inspect_incident',documentKey:g.incidentKey});
 const proof=response?.error?null:verifyIncidentProof(response?.data,g,now());
 if(!proof)throw Error('Статус у оператора не подтверждён. Подпись и повторная отправка недоступны.');
 return proof;
}
