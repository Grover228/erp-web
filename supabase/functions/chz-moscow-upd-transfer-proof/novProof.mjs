import {inspectUpd,decodeXml,fromBase64,sha256} from './edoLiteCore.mjs';
import {exactCis,classifyBatch,sessionValid,summarize} from './proof.mjs';

export const NOV_PIN=Object.freeze({
 owner:"0cca287c-499b-4bd9-95da-9d21dedb36c3",seller:"132770545834",recipient:"7704217370",
 id:"14f5da43-9f4f-4875-b4f4-aba621424bfa",selection:"baa2830c-6eee-4c25-a6f0-4fadcd4ade6e",
 edo:"cf2b05e3-6509-48fa-a7d3-41a57820e7f8",legacy:"dc1f7484-d04a-4e36-b18f-64bb87b78ae9",
 draft:"146263291",orderId:"149544232",order:"2000079657570",number:"311226-1",date:"31.12.2026",
 original:"256f9a2058abe3a6274d24402f787d2171d5da3ede88c70fc26cd78c0b744a64",
 returned:"b829345b2e187adf8d9887bf8de0d7d0a3d141c1c043207a16bd56c5d0d18516",
 codesHash:"5570f8507e0e757ebf65b601ec754d8d1df5218b3e7e7db3d8a50397b3496b1d",
 filename:"ON_NSCHFDOPPR_2BM-7704217370-774301001-201407110916237240124_2LT-11004056311_20261231_6ca85666-7c4d-486d-8652-8ae081762183_0_1_0_0_0_00.xml",
 quantity:84,
});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const require=(v,e)=>{if(!v)throw Error(e)};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const encoder=new TextEncoder(),hashText=s=>sha256(encoder.encode(s));
const eq=(a,b)=>String(a)===String(b);
export function parseNovRequest(body){
 require(body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).sort().join(',')==='action,part,runId'&&body.action==='verify_transfer_novosibirsk'&&uuid.test(body.runId)&&[0,1].includes(body.part),'scope');
 return {runId:body.runId,part:body.part};
}
function docLines(bytes,parse){
 const d=parse(decodeXml(bytes).source),lines=Array.from(d.getElementsByTagName("СведТов"));
 require(lines.length===2,'line_count');
 const seen=new Set(),out=[];
 lines.forEach((line,i)=>{
  const raw=Array.from(line.getElementsByTagName("КИЗ")).map(n=>n.textContent||"");
  require(raw.length===42&&Number((line.getAttribute('КолТов')||'').replace(',','.'))===42,'line_quantity');
  const codes=raw.map(exactCis).sort();
  require(codes.every(c=>!seen.has(c)&&seen.add(c)),'duplicate_cis');
  const gtins=new Set(codes.map(c=>c.slice(2,16)));
  require(gtins.size===1,'line_gtin');
  out.push({line:i+1,gtin:codes[0].slice(2,16),codes});
 });
 require(out[0].gtin!==out[1].gtin&&seen.size===84,'line_gtin_count');
 return out;
}
const confirmedStatus={sent:1,delivered_no_signature:2,delivered_awaiting_recipient:3,recipient_signed:4};
export function verifyNovMeta(row,original,returned,selection,legacy,pin=NOV_PIN){
 require(row?.id===pin.id&&row.selection_id===pin.selection&&row.edo_id===pin.edo&&row.order_number===pin.order&&row.document_number===pin.number&&row.document_date===pin.date&&row.filename===pin.filename&&row.quantity===84&&row.seller_inn===pin.seller&&row.recipient_inn===pin.recipient&&row.file_hash===pin.original&&row.returned_hash===pin.returned&&row.codes_hash===pin.codesHash&&row.signing_actor===pin.owner&&Number.isFinite(Date.parse(row.signing_requested_at))&&Object.hasOwn(confirmedStatus,row.status)&&row.upstream_status===confirmedStatus[row.status],"scope");
 for(const [m,h] of [[original,pin.original],[returned,pin.returned]])require(m.sha256===h&&m.codeCount===84&&m.quantity===84&&m.sellerInn===pin.seller&&m.recipientInn===pin.recipient&&m.orderNumber===pin.order&&m.number===pin.number&&m.date===pin.date&&m.codesHash===pin.codesHash,'xml_pin');
 require(selection?.id===pin.selection&&selection.created_by===pin.owner&&selection.status==='confirmed'&&selection.upstream_status==='CHECKED_OK'&&selection.route==='warehouse'&&eq(selection.summary?.ozonDraftId,pin.draft)&&Number(selection.summary?.total)===84,'selection_pin');
 require(legacy?.id===pin.legacy&&legacy.created_by===pin.owner&&eq(legacy.draft_id,pin.draft)&&eq(legacy.order_id,pin.orderId)&&eq(legacy.supply_id,pin.order)&&Number(legacy.quantity)===84&&legacy.ozon_state==='COMPLETED','supply_pin');
 if(selection.summary.externalPvz){const x=selection.summary.externalPvz;require(eq(x.orderId,pin.orderId)&&eq(x.orderNumber,pin.order)&&x.apiState==='COMPLETED'&&x.verifiedItems===true,'external_conflict')}
}
export async function verifyNovSources(row,selection,legacy,parse,pin=NOV_PIN){
 const a=fromBase64(row?.xml_base64),b=fromBase64(row?.returned_xml_base64),am=await inspectUpd(a,pin.filename,parse),bm=await inspectUpd(b,pin.filename,parse);
 verifyNovMeta(row,am,bm,selection,legacy,pin);
 const lines=docLines(a,parse),returned=docLines(b,parse);
 require(equal(lines,returned),'line_mismatch');
 const text=typeof selection.document_text==='string'?JSON.parse(selection.document_text):selection.document_text;
 const codes=text?.products?.map(p=>p.uit_code);
 require(Array.isArray(codes)&&codes.length===84&&codes.every(c=>typeof c==='string')&&new Set(codes).size===84&&String(text.owner_inn)===pin.seller&&await hashText([...codes].sort().join('\n'))===pin.codesHash,'selection_codes');
 require(equal([...codes].map(exactCis).sort(),lines.flatMap(x=>x.codes).sort()),'selection_canonical');
 const items=[];for(const line of lines)for(const cis of line.codes)items.push({cis,line:line.line,gtin:line.gtin,digest:await hashText(cis)});
 const lineSetHash=await hashText(items.map(x=>x.line+':'+x.digest).join('\n'));
 return {items,lineSetHash};
}
export async function runNovPart({items,lineSetHash},row,{runId,part},lookup,{now=()=>new Date().toISOString(),pause=()=>Promise.resolve(),monotonic=()=>Date.now(),timeBudget=55000,pin=NOV_PIN}={}){
 require(items.length===84&&new Set(items.map(i=>i.digest)).size===84&&items.every(i=>exactCis(i.cis)===i.cis&&i.gtin===i.cis.slice(2,16)),'source_code');
 require([0,1].includes(part)&&uuid.test(runId),'scope');
 const offset=part*42,chunk=items.slice(offset,offset+42);
 require(chunk.length===42&&chunk.every(x=>x.line===part+1),'line_part');
 const started=monotonic(),startedAt=now(),out=[];let error=null;
 for(let i=0;i<chunk.length;i+=3){
  if(monotonic()-started>=timeBudget){error='time_budget';break}
  const batch=chunk.slice(i,i+3);
  try{out.push(...classifyBatch(batch.map(x=>x.cis),await lookup(batch.map(x=>x.cis)),pin.seller,pin.recipient))}catch{error='provider_unconfirmed';break}
  if(i+3<chunk.length)await pause();
 }
 const summary=summarize(out,42,startedAt,now(),error);
 const observations=chunk.map((item,i)=>({index:offset+i,line:item.line,gtin:item.gtin,digest:item.digest,queried:i<out.length,holder:out[i]?.holder??'unknown',status:out[i]?.status??'unknown'}));
 return {...summary,readOnly:true,runId,part,offset,size:42,total:84,partTotal:42,observations,lineSetHash,selectionId:pin.selection,documentId:pin.id,edoId:pin.edo,orderNumber:pin.order,documentNumber:pin.number,sourceSha256:pin.original,returnedSha256:pin.returned,codesHash:pin.codesHash,signatureRequestedAt:row.signing_requested_at,edoStatus:row.status,edoUpstreamStatus:row.upstream_status,interpretation:"Текущий владелец по ГИС МТ, не история операций. Статус ЭДО означает отправку/подпись, но не передачу КИЗ."};
}
const checked=(r,msg)=>{require(!r.error&&r.data,msg);return r.data};
export async function handleNovTransfer({db,body,parse,fetcher=fetch,now=()=>new Date().toISOString(),monotonic=()=>Date.now(),pause=()=>new Promise(r=>setTimeout(r,250)),pin=NOV_PIN}){
 const request=parseNovRequest(body),p=pin;
 const row=checked(await db.from('edo_lite_supply_upd').select('id,selection_id,edo_id,order_number,document_number,document_date,quantity,seller_inn,recipient_inn,file_hash,returned_hash,signing_actor,signing_requested_at,status,upstream_status,filename,xml_base64,returned_xml_base64,codes_hash').eq('id',p.id).single(),'source_unavailable');
 const selection=checked(await db.from('chz_fbo_intro_documents').select('id,created_by,status,upstream_status,route,summary,document_text').eq('id',p.selection).single(),'selection_unavailable');
 const legacy=checked(await db.from('ozon_fbo_drafts').select('id,created_by,draft_id,order_id,supply_id,quantity,ozon_state').eq('id',p.legacy).single(),'supply_unavailable');
 const source=await verifyNovSources(row,selection,legacy,parse,p);
 const session=checked(await db.from('chz_integration_state').select('gis_token,gis_expires_at').eq('key','default').single(),'gis_auth_expired');
 require(sessionValid(session,Date.now()),'gis_auth_expired');
 const start=monotonic();
 const lookup=async batch=>{
  require(sessionValid(session,Date.now())&&monotonic()-start<55000,'unconfirmed');
  const r=await fetcher('https://markirovka.crpt.ru/api/v3/true-api/cises/info?pg=lp',{method:'POST',headers:{Authorization:'Bearer '+session.gis_token,Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(batch),redirect:'error',signal:AbortSignal.timeout(6000)});
  require(r.ok,'unconfirmed');
  const reader=r.body?.getReader();require(reader,'unconfirmed');
  let n=0;const chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;require(n<=256*1024,'unconfirmed');chunks.push(value)}}finally{await reader.cancel().catch(()=>{})}
  const full=new Uint8Array(n);let i=0;for(const c of chunks){full.set(c,i);i+=c.byteLength}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(full));
 };
 return runNovPart(source,row,request,lookup,{now,monotonic,pause,pin:p});
}
