import {canonicalFilename,confirmSupply,fromBase64,inspectUpd,mapEdoStatus,sha256,toBase64} from './edoLiteCore.mjs';
import {diagnoseXml} from './edoXmlDiagnostic.mjs';

// Strictly one source attachment and one completed shipment. The old Moscow
// pilot remains a separate path, with its original identifier and policies.
export const NOV=Object.freeze({
 owner:"0cca287c-499b-4bd9-95da-9d21dedb36c3",
 selection:"baa2830c-6eee-4c25-a6f0-4fadcd4ade6e",
 legacy:"dc1f7484-d04a-4e36-b18f-64bb87b78ae9",
 draft:"146263291",orderId:"149544232",orderNumber:"2000079657570",
 number:"311226-1",date:"31.12.2026",qty:84,
 seller:"132770545834",recipient:"7704217370",
 fileHash:"256f9a2058abe3a6274d24402f787d2171d5da3ede88c70fc26cd78c0b744a64",
 codesHash:"5570f8507e0e757ebf65b601ec754d8d1df5218b3e7e7db3d8a50397b3496b1d",
 filename:"ON_NSCHFDOPPR_2BM-7704217370-774301001-201407110916237240124_2LT-11004056311_20261231_6ca85666-7c4d-486d-8652-8ae081762183_0_1_0_0_0_00.xml",
});
const TABLE="edo_lite_supply_upd";
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hashPattern=/^[0-9a-f]{64}$/;
const required=(ok,msg)=>{if(!ok)throw Error(msg)};
const check=(r,msg)=>{required(!r.error,msg);return r.data};
const now=()=>new Date().toISOString();
const eq=(a,b)=>String(a)===String(b);
const knownStatus=new Set([1,2,3,4]);
const noSign=r=>!r.signing_actor&&!r.signing_requested_at;
const isPinned=r=>hashPattern.test(r.returned_hash||'')&&typeof r.returned_xml_base64==='string'&&r.returned_xml_base64.length>0;

// Names and code payloads never taken from URL, client, or mutable summary
// except exact matching of the stored, originally introduced products.
export async function novSource(bytes,parseXml){
 required(await sha256(bytes)===NOV.fileHash,"Исходный файл не совпадает с согласованным XML Новосибирска");
 const name=canonicalFilename(bytes,parseXml);
 required(name===NOV.filename,"Имя источника не совпадает");
 const m=await inspectUpd(bytes,name,parseXml);
 required(m.sha256===NOV.fileHash&&m.codesHash===NOV.codesHash&&m.number===NOV.number&&m.date===NOV.date&&m.orderNumber===NOV.orderNumber&&m.quantity===NOV.qty&&m.codeCount===NOV.qty&&m.sellerInn===NOV.seller&&m.recipientInn===NOV.recipient,"Реквизиты УПД Новосибирска не совпадают");
 return m;
}
export async function novSupply(meta,selection,legacy){
 required(selection?.id===NOV.selection&&selection?.created_by===NOV.owner&&selection?.status==="confirmed"&&selection?.upstream_status==="CHECKED_OK"&&selection?.route==="warehouse"&&eq(selection?.summary?.ozonDraftId,NOV.draft)&&Number(selection?.summary?.total)===NOV.qty,"Ввод маркировки/связь поставки в ERP не подтверждены");
 required(legacy?.id===NOV.legacy&&legacy?.created_by===NOV.owner&&eq(legacy?.draft_id,NOV.draft)&&eq(legacy?.order_id,NOV.orderId)&&eq(legacy?.supply_id,NOV.orderNumber)&&Number(legacy?.quantity)===NOV.qty&&legacy?.ozon_state==="COMPLETED","Сначала обновите статус именно этой заявки Ozon до «Завершено»");
 const x=selection.summary.externalPvz;
 if(x)required(eq(x.orderId,NOV.orderId)&&eq(x.orderNumber,NOV.orderNumber)&&x.apiState==="COMPLETED"&&x.verifiedItems===true,"Конфликт двух источников о поставке");
 const raw=typeof selection.document_text==="string"?JSON.parse(selection.document_text):selection.document_text;
 await confirmSupply(meta,{orderNumber:NOV.orderNumber,quantity:NOV.qty,expectedCodes:raw?.products?.map(x=>x.uit_code),sellerInn:String(raw?.owner_inn||''),recipientInn:NOV.recipient,completed:true});
 return true;
}
export function novRowMatches(r){
 return !!r&&idPattern.test(r.id)&&r.selection_id===NOV.selection&&r.order_number===NOV.orderNumber&&r.document_number===NOV.number&&r.document_date===NOV.date&&r.quantity===NOV.qty&&r.file_hash===NOV.fileHash&&r.codes_hash===NOV.codesHash&&r.seller_inn===NOV.seller&&r.recipient_inn===NOV.recipient&&r.filename===NOV.filename;
}
const fields=['fileId','version','func','number','date','seller','buyer','orders','qty','rows','rowCodes'];
export const NOV_REVIEWED=Object.freeze({
 rowId:"14f5da43-9f4f-4875-b4f4-aba621424bfa",
 edoId:"cf2b05e3-6509-48fa-a7d3-41a57820e7f8",
 returnedHash:"b829345b2e187adf8d9887bf8de0d7d0a3d141c1c043207a16bd56c5d0d18516",
});
const reviewedSpaces=Object.freeze({
 '/Файл/Документ/СвСчФакт/ДокПодтвОтгрНом':{section:'invoice',length:12,lf:2,space:10},
 '/Файл/Документ/СвСчФакт/ДопСвФХЖ1':{section:'additional',length:38,lf:6,space:32},
 '/Файл/Документ/СвПродПер/СвПер/ОснПер':{section:'transfer',length:12,lf:2,space:10},
});
const exactCounts=(actual,expected)=>actual&&Object.keys(actual).length===Object.keys(expected).length&&Object.entries(expected).every(([k,v])=>actual[k]===v);
export function acceptedNovDiagnosis(d,status,hash,row){
 const m=d?.marking;
 const common=status===0&&d?.transport==='raw_xml'&&d.originalEncoding==='windows-1251'&&d.returnedEncoding==='windows-1251'&&fields.every(k=>d.fields?.[k]===true)&&Object.keys(d.fields||{}).length===fields.length&&m?.originalCount===NOV.qty&&m?.returnedCount===NOV.qty&&m.originalUnique===NOV.qty&&m.returnedUnique===NOV.qty&&m.missing===0&&m.added===0&&m.setEqual===true&&m.lineAssociationEqual===true;
 if(!common)return false;
 // Exact original acceptance remains unchanged, including pre-existing tests.
 if(hash===NOV.fileHash)return d.byteEqual===true&&d.semanticEqual===true&&d.differences?.total===0;
 // No generalization of Moscow normalization: require the observed real row,
 // actual provider ID, exact pinned returned byte hash and all four exact diffs.
 if(!novRowMatches(row)||row.id!==NOV_REVIEWED.rowId||row.edo_id!==NOV_REVIEWED.edoId||hash!==NOV_REVIEWED.returnedHash||d.byteEqual!==false||d.semanticEqual!==false||d.formatOnly!==false||d.formattingOnlyCount!==3||d.unclassifiedOrMaterialCount!==1)return false;
 const dif=d.differences;
 if(dif?.total!==4||dif.details?.length!==4||!exactCounts(dif.sections,{invoice:1,additional:1,transfer:1,signer:1})||!exactCounts(dif.kinds,{added:3,attribute:1}))return false;
 const seen=new Set();
 for(const item of dif.details.filter(x=>x.kind==='added')){
  const w=reviewedSpaces[item.path],n=item.node;
  if(!w||seen.has(item.path)||item.section!==w.section||item.formatWhitespaceOnly!==true||n?.kind!=='text'||n.valueKind!=='text'||n.length!==w.length||n.whitespaceOnly!==true||n.xmlWhitespaceOnly!==true||!exactCounts(n.whitespaceCodepoints,{'U+000A':w.lf,'U+0020':w.space}))return false;
  seen.add(item.path);
 }
 if(seen.size!==3)return false;
 const signer=dif.details.find(x=>x.kind==='attribute');
 const value=(v,w)=>v?.present===true&&v.kind==='number'&&v.value===w;
 return signer?.section==='signer'&&signer.path==='/Файл/Документ/Подписант'&&signer.attribute==='СпосПодтПолном'&&value(signer.before,'2')&&value(signer.after,'1')&&d.signerAuthority?.length===1&&d.signerAuthority[0].before==='2'&&d.signerAuthority[0].after==='1'&&d.signerAuthority[0].changedFromPackagedMchdToSignatureBasis===true;
}
export function isNovAction(action,body,moscowId){
 if(action==="import")return true; // handler asserts owner, exact selection/hash
 if(action==="create_draft")return true;
 return ["refresh","diagnose_xml","signing_payload","send","auto_prepare"].includes(action)&&body.id!==moscowId;
}

export async function handleNov({db,user,body,action,parseXml,client,publicRow,flags}){
 required(user?.id===NOV.owner,"Только владелец может подготовить согласованное УПД Новосибирска");
 required(action!=="auto_prepare","Для Новосибирска используйте проверку фактического черновика");
 async function supply(meta){
  const s=check(await db.from("chz_fbo_intro_documents").select("id,created_by,status,upstream_status,route,summary,document_text").eq("id",NOV.selection).single(),"Не удалось подтвердить исходные КИЗ");
  const l=check(await db.from("ozon_fbo_drafts").select("id,created_by,draft_id,order_id,supply_id,quantity,ozon_state").eq("id",NOV.legacy).single(),"Заявка Ozon в ERP не найдена");
  return novSupply(meta,s,l);
 }
 async function read(){
  const row=check(await db.from(TABLE).select("*").eq("selection_id",NOV.selection).maybeSingle(),"Не удалось прочитать УПД Новосибирска");
  if(row)required(novRowMatches(row),"УПД Новосибирска требует сверки");
  return row;
 }
 async function change(r,values,{unsigned=false}={}){
  let q=db.from(TABLE).update({...values,checked_at:now()}).eq("id",r.id).eq("selection_id",NOV.selection).eq("file_hash",NOV.fileHash).eq("codes_hash",NOV.codesHash).eq("status",r.status);
  for(const k of ["edo_id","returned_hash","signing_actor","signing_requested_at","upstream_status"])q=r[k]===null||r[k]===undefined?q.is(k,null):q.eq(k,r[k]);
  if(!r.returned_xml_base64)q=q.is("returned_xml_base64",null);
  if(unsigned)required(noSign(r),"Уже была попытка подписи; повтор недопустим");
  const saved=check(await q.select("id").maybeSingle(),"Не удалось сохранить состояние УПД");
  required(saved?.id===r.id,"Состояние УПД изменилось; обновите карточку");
 }
 async function verifyRow(row){
  required(novRowMatches(row),"Неверное УПД Новосибирска");
  const bytes=fromBase64(row.xml_base64),m=await novSource(bytes,parseXml);
  await supply(m);return bytes;
 }
 async function inspect(edo,row,original){
  const raw=await edo.content(row.edo_id);
  const status=await edo.status(row.edo_id,{recipientInn:NOV.recipient,createdFrom:0});
  const hash=await sha256(raw),diagnosis=await diagnoseXml(original,raw,parseXml);
  const remoteStatus=status?.code??null;
  return {raw,hash,diagnosis,remoteStatus,approved:acceptedNovDiagnosis(diagnosis,remoteStatus,hash,row)};
 }
 const result=async (row,extra={})=>({document:await publicRow(row.id),...flags,...extra});
 async function consider(edo,row,original,write){
  const x=await inspect(edo,row,original);
  if(write&&noSign(row)){
   if(x.approved&&["draft_received","needs_review"].includes(row.status)&&!row.returned_hash&&!row.returned_xml_base64){
    await change(row,{status:"ready_to_sign",returned_xml_base64:toBase64(x.raw),returned_hash:x.hash,upstream_status:0,last_error:null},{unsigned:true});
    return result(row,{diagnosis:x.diagnosis,remoteStatus:x.remoteStatus,diagnosticApproved:true,autoPrepared:true});
   }
   if(!x.approved&&!["needs_review","ready_to_sign"].includes(row.status)){
    await change(row,{status:"needs_review",upstream_status:x.remoteStatus,last_error:"ЭДО вернул другой XML или статус. Нужна сверка перед подписью."},{unsigned:true});
   } else if(!x.approved&&row.status==="ready_to_sign"){
    await change(row,{status:"needs_review",upstream_status:x.remoteStatus,last_error:"Черновик изменился после проверки. Подпись заблокирована."},{unsigned:true});
   }
  }
  return result(row,{diagnosis:x.diagnosis,remoteStatus:x.remoteStatus,diagnosticApproved:x.approved,autoPrepared:false});
 }
 if(action==="import"){
  required(body.selectionId===NOV.selection,"Импорт разрешён только для согласованной поставки Новосибирска");
  required(typeof body.filename==="string"&&body.filename.length>0&&body.filename.length<=255&&!/[\\/\u0000-\u001f]/.test(body.filename),"Некорректное исходное имя XML");
  const bytes=fromBase64(body.xmlBase64),m=await novSource(bytes,parseXml);
  await supply(m);
  const existing=await read();
  if(existing)return result(existing);
  const inserted=check(await db.from(TABLE).insert({
   selection_id:NOV.selection,original_filename:body.filename,filename:m.filename,xml_base64:toBase64(bytes),
   file_hash:m.sha256,order_number:m.orderNumber,document_number:m.number,document_date:m.date,quantity:m.quantity,
   codes_hash:m.codesHash,seller_inn:m.sellerInn,recipient_inn:m.recipientInn,status:"imported"
  }).select("id").single(),"Не удалось сохранить; сначала проверьте, не существует ли уже документ");
  required(idPattern.test(inserted?.id||''),"Сохранение УПД не подтверждено");
  return result(inserted);
 }
 const row=await read();
 required(row&&row.id===body.id,"Действие разрешено только для согласованного документа Новосибирска");
 // Exact observed unsigned draft: diagnostic evidence only, never a write.
 if(action==="diagnose_xml"&&body.reviewEvidence===true){
  const proofRow=NOV_REVIEWED.rowId,proofEdo=NOV_REVIEWED.edoId;
  required(row.id===proofRow&&row.edo_id===proofEdo&&body.edoId===proofEdo&&row.status==="needs_review"&&row.upstream_status===0&&!row.returned_hash&&!row.returned_xml_base64&&noSign(row),"Диагностика разрешена только для наблюдаемого неподписанного черновика");
  const original=await verifyRow(row),edo=await client(),x=await inspect(edo,row,original);
  const after=await read();
  required(after?.id===proofRow&&after.edo_id===proofEdo&&after.status==="needs_review"&&after.upstream_status===0&&!after.returned_hash&&!after.returned_xml_base64&&noSign(after),"Черновик изменился, диагностика не подтверждена");
  return {readOnly:true,reviewEvidence:{rowId:proofRow,edoId:proofEdo,sourceSha256:NOV.fileHash,returnedSha256:x.hash,remoteStatus:x.remoteStatus,approved:x.approved,diagnosis:x.diagnosis}};
 }
 if(action==="create_draft"){
  required(body.confirmed===true&&row.status==="imported"&&!row.edo_id&&!row.returned_hash&&!row.returned_xml_base64&&noSign(row),"Нужен проверенный импорт и подтверждение загрузки владельцем");
  const bytes=await verifyRow(row),edo=await client();
  // Complete read-only preflight; if duplicate, mismatch, incomplete list,
  // or any uncertainty, never POST. CAS closes concurrent create attempts.
  const prior=await edo.reconcileNumber({recipientInn:NOV.recipient,number:NOV.number,fileHash:NOV.fileHash});
  required(prior?.complete===true&&Array.isArray(prior.matches)&&prior.matches.length===0,"ЭДО не подтвердил отсутствие УПД с этим номером. Повторная загрузка запрещена до сверки.");
  await change(row,{status:"uploading",last_error:null},{unsigned:true});
  const uploading={...row,status:"uploading"};
  let remoteId;
  try{remoteId=await edo.createDraft({filename:NOV.filename,bytes});required(idPattern.test(remoteId),"ID черновика не подтверждён")}
  catch(e){
   await change(uploading,{status:"uncertain",last_error:"Результат загрузки не подтверждён. Не загружайте повторно до сверки ЭДО."},{unsigned:true});
   return result(row);
  }
  // The only POST already occurred. If DB write fails, leave uploading;
  // another call cannot retry create. Preserve returned ID when possible.
  await change(uploading,{status:"draft_received",edo_id:remoteId,last_error:null},{unsigned:true});
  const received={...row,status:"draft_received",edo_id:remoteId};
  try{return await consider(edo,received,bytes,true)}catch(e){
   // ID pinned already: allow read-only recheck, not draft re-creation.
   return result(row,{remoteStatusError:"Черновик создан, проверка его содержимого не завершена."});
  }
 }
 if(["refresh","diagnose_xml"].includes(action)){
  required(idPattern.test(row.edo_id||'')&&!["uploading","sending"].includes(row.status),"Черновик ещё не подтверждён или операция в процессе");
  const bytes=await verifyRow(row),edo=await client();
  if(!noSign(row)){
   const remote=await edo.status(row.edo_id,{recipientInn:NOV.recipient,createdFrom:0});
   const transitions={uncertain:[1,2,3,4],sent:[1,2,3,4],delivered_awaiting_recipient:[3,4],delivered_no_signature:[2],recipient_signed:[4]};
   if(action==="refresh"&&row.signing_actor===NOV.owner&&Number.isFinite(Date.parse(row.signing_requested_at))&&isPinned(row)&&await sha256(fromBase64(row.returned_xml_base64))===row.returned_hash&&transitions[row.status]?.includes(remote?.code)){
    const next=mapEdoStatus(remote.code);
    if(row.status!==next||row.upstream_status!==remote.code||row.last_error)await change(row,{status:next,upstream_status:remote.code,last_error:null});
   }
   return result(row,{remoteStatus:remote?.code??null});
  }
  required(["draft_received","needs_review","ready_to_sign"].includes(row.status),"Черновик требует ручной сверки");
  return consider(edo,row,bytes,action==="refresh");
 }
 required(["signing_payload","send"].includes(action)&&body.confirmed===true&&body.edoId===row.edo_id&&idPattern.test(row.edo_id||'')&&row.status==="ready_to_sign"&&row.upstream_status===0&&isPinned(row)&&noSign(row),"Подтверждение владельца, точный черновик и актуальная сверка обязательны");
 const original=await verifyRow(row);
 required(await sha256(fromBase64(row.returned_xml_base64))===row.returned_hash,"Закреплённый XML изменился");
 const edo=await client(),x=await inspect(edo,row,original);
 required(x.approved&&x.hash===row.returned_hash,"Черновик изменился после проверки. Подпись заблокирована.");
 if(action==="signing_payload")return result(row,{xmlBase64:toBase64(x.raw),sha256:x.hash});
 required(body.sha256===row.returned_hash&&typeof body.signature==="string"&&body.signature.length>0&&body.signature.length<200000&&body.signature.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(body.signature),"Подпись или контрольная сумма не подтверждены");
 // This is reachable only by manual owner action on the pinned bytes.
 // No automatic signing/dispatch and never a repeat after ambiguous results.
 const requested=now();
 await change(row,{status:"sending",signing_actor:NOV.owner,signing_requested_at:requested,last_error:null},{unsigned:true});
 const sending={...row,status:"sending",signing_actor:NOV.owner,signing_requested_at:requested};
 try{
  await edo.sign(row.edo_id,body.signature,{confirmed:true,sendEnabled:true});
  const status=await edo.status(row.edo_id,{recipientInn:NOV.recipient,createdFrom:0});
  const code=status?.code;
  if(knownStatus.has(code))await change(sending,{status:mapEdoStatus(code),upstream_status:code,last_error:null});
  else await change(sending,{status:"uncertain",last_error:"Подпись передана, итоговый статус не подтверждён. Повтор заблокирован."});
 }catch(e){
  // If persistence failed after remote sign, leave sending/uncertain;
  // never invoke sign again, even if current update itself fails.
  await change(sending,{status:"uncertain",last_error:"Итог отправки не подтверждён. Повтор заблокирован."});
 }
 return result(row);
}
