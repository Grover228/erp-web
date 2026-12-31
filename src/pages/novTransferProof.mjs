// The exact reviewed 84-unit signed Novosibirsk shipment. The server obtains
// source and owner from the signed document; no code/token is accepted from UI.
export const NOV_TRANSFER=Object.freeze({
 selectionId:"baa2830c-6eee-4c25-a6f0-4fadcd4ade6e",documentId:"14f5da43-9f4f-4875-b4f4-aba621424bfa",
 edoId:"cf2b05e3-6509-48fa-a7d3-41a57820e7f8",orderNumber:"2000079657570",documentNumber:"311226-1",
 sourceSha256:"256f9a2058abe3a6274d24402f787d2171d5da3ede88c70fc26cd78c0b744a64",
 returnedSha256:"b829345b2e187adf8d9887bf8de0d7d0a3d141c1c043207a16bd56c5d0d18516",
 codesHash:"5570f8507e0e757ebf65b601ec754d8d1df5218b3e7e7db3d8a50397b3496b1d",
});
const hash=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const holders=['recipient','own','other','unknown'];
const statuses=['EMITTED','APPLIED','INTRODUCED','WRITTEN_OFF','RETIRED','DISAGGREGATION','unknown'];
const edo={sent:1,delivered_no_signature:2,delivered_awaiting_recipient:3,recipient_signed:4};
const countsFor=items=>Object.fromEntries(holders.map(k=>[k,items.filter(x=>x.holder===k).length]));
const statusCounts=items=>items.reduce((d,x)=>({...d,[x.status]:(d[x.status]||0)+1}),{});
const exactCounts=(a,b)=>a&&Object.keys(a).length===Object.keys(b).length&&Object.entries(b).every(([k,v])=>a[k]===v);
const time=x=>Date.parse(x);
const idMatches=x=>Object.entries(NOV_TRANSFER).every(([k,v])=>x?.[k]===v);
export const eligibleNovTransfer=(row)=>row?.id===NOV_TRANSFER.documentId&&row.selection_id===NOV_TRANSFER.selectionId&&row.edo_id===NOV_TRANSFER.edoId&&row.order_number===NOV_TRANSFER.orderNumber&&row.document_number===NOV_TRANSFER.documentNumber&&row.quantity===84&&Object.hasOwn(edo,row.status)&&row.upstream_status===edo[row.status];
export function validateNovPart(p,runId,part){
 if(!p||!idMatches(p)||p.readOnly!==true||p.runId!==runId||!uuid.test(runId)||p.part!==part||![0,1].includes(part)||p.offset!==part*42||p.total!==84||p.size!==42||p.partTotal!==42||!hash.test(p.lineSetHash)||!Object.hasOwn(edo,p.edoStatus)||p.edoUpstreamStatus!==edo[p.edoStatus]||!Number.isFinite(time(p.signatureRequestedAt))||!Number.isFinite(time(p.startedAt))||!Number.isFinite(time(p.checkedAt))||time(p.checkedAt)<time(p.startedAt)||time(p.checkedAt)-time(p.startedAt)>75000||time(p.startedAt)<time(p.signatureRequestedAt)||!Array.isArray(p.observations)||p.observations.length!==42)return false;
 const rows=p.observations,gtins=new Set(),digests=new Set();
 for(let i=0;i<42;i++){const r=rows[i];if(!r||r.index!==part*42+i||r.line!==part+1||!/^\d{14}$/.test(r.gtin)||!hash.test(r.digest)||digests.has(r.digest)||typeof r.queried!=='boolean'||!holders.includes(r.holder)||!statuses.includes(r.status)||(!r.queried&&(r.holder!=='unknown'||r.status!=='unknown')))return false;gtins.add(r.gtin);digests.add(r.digest)}
 const checked=rows.filter(x=>x.queried).length,counts=countsFor(rows),byStatus=statusCounts(rows);
 return gtins.size===1&&Number.isInteger(p.checked)&&p.checked===checked&&rows.every((r,i)=>r.queried===(i<checked))&&exactCounts(p.counts,counts)&&exactCounts(p.byStatus,byStatus)&&p.allRecipient===(counts.recipient===42&&checked===42)&&p.complete===(checked===42&&counts.unknown===0)&&[null,'time_budget','provider_unconfirmed'].includes(p.error)&&((checked===42&&p.error===null)||(checked<42&&p.error!==null));
}
async function digest(parts){const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(parts)));return [...bytes].map(x=>x.toString(16).padStart(2,'0')).join('')}
export async function combineNovParts(parts,runId,error=null){
 if(!Array.isArray(parts)||parts.length>2||!uuid.test(runId)||new Set(parts.map(x=>x.part)).size!==parts.length||parts.some(x=>!validateNovPart(x,runId,x.part)))throw Error("Ответ ГИС МТ не подтверждён");
 const sorted=[...parts].sort((a,b)=>a.part-b.part);
 if(sorted.length===2){const [p,q]=sorted;if(p.part!==0||q.part!==1||p.lineSetHash!==q.lineSetHash||p.signatureRequestedAt!==q.signatureRequestedAt||time(q.startedAt)<time(p.checkedAt)||time(q.checkedAt)-time(p.startedAt)>180000||p.observations[0].gtin===q.observations[0].gtin)throw Error("Порции не принадлежат одной сверке");
  const all=p.observations.concat(q.observations);
  if(new Set(all.map(x=>x.digest)).size!==84||await digest(all.map(x=>x.line+':'+x.digest).join('\n'))!==p.lineSetHash)throw Error("Состав КИЗ не подтверждён");
 }
 const observations=sorted.flatMap(p=>p.observations);const knownTotals=countsFor(observations);const counts={...knownTotals,unknown:knownTotals.unknown+84-observations.length};
 const checked=observations.filter(x=>x.queried).length,byStatus=statusCounts(observations);
 if(observations.length<84)byStatus.unknown=(byStatus.unknown||0)+84-observations.length;
 const allRecipient=sorted.length===2&&checked===84&&counts.recipient===84;
 const complete=sorted.length===2&&checked===84&&counts.unknown===0;
 return {schema:1,readOnly:true,...NOV_TRANSFER,runId,total:84,checked,counts,byStatus,allRecipient,complete,error:error||sorted.find(p=>p.error)?.error||null,lineSetHash:sorted[0]?.lineSetHash??null,signatureRequestedAt:sorted[0]?.signatureRequestedAt??null,startedAt:sorted[0]?.startedAt??null,checkedAt:sorted.at(-1)?.checkedAt??null,parts:sorted,interpretation:"Текущий владелец в ГИС МТ, не история операций. Статус ЭДО не доказывает передачу КИЗ."};
}
