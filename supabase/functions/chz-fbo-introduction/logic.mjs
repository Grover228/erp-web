// CHZ True API v774: sections 2.2, 4.1.1, 4.1.4.1, 5.1.2, 6.3.
const gtin14=v=>String(v||"").trim().padStart(14,"0");
export const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export function packing(boxes) {
 if(!Array.isArray(boxes)||!boxes.length||boxes.length>30)throw Error("Закройте от 1 до 30 коробок.");
 const ids=boxes.flat();
 if(boxes.some(b=>!Array.isArray(b)||!b.length)||ids.length>45||!ids.every(uuid)||new Set(ids).size!==ids.length)throw Error("Проверьте пачки: дубли, пустая коробка или более 45 пачек.");
 return ids;
}
export function normalizeCis(raw,gtin){
 const s=String(raw||"").replace(/^\]d2/,"");
 const [head,tail]=s.split("\x1d");
 if(!/^01\d{14}21[!-~]{13}$/.test(head)||head.slice(2,16)!==gtin14(gtin)||!tail?.startsWith("91"))throw Error("Код не соответствует GTIN или формату Data Matrix.");
 return head;
}
export function catalogDocument(mapping){
 const raw=mapping?.raw_data;
 const inn=String(raw?.producer_inn||"");
 if(!/^\d{10}(?:\d{2})?$/.test(inn)||!/^\d{10}$/.test(String(mapping?.tnved))||mapping.good_mark_flag!==true||mapping.good_turn_flag!==true)throw Error("Карточка ЧЗ не готова к обороту: проверьте ИНН, ТН ВЭД и статус.");
 const attrs=Array.isArray(raw.good_attrs)?raw.good_attrs:[];
 const docs=attrs.flatMap(a=>{
  const name=String(a.attr_name||"").trim().toLowerCase();
  const type=name==="декларация о соответствии"?"CONFORMITY_DECLARATION":name==="сертификат соответствия"?"CONFORMITY_CERTIFICATE":null;
  if(!type)return [];
  const [number,date,...rest]=String(a.attr_value||"").split(":::");
  if(rest.length||!number||!/^\d{4}-\d{2}-\d{2}$/.test(date||"")||!Number.isFinite(Date.parse(date)))throw Error("В карточке ЧЗ неполный разрешительный документ.");
  return [{certificate_type:type,certificate_number:number.trim(),certificate_date:date}];
 });
 const unique=[...new Map(docs.map(d=>[JSON.stringify(d),d])).values()];
 if(!unique.length)throw Error("Не найден разрешительный документ в карточке ЧЗ.");
 return {inn,tnved:String(mapping.tnved),docs:unique};
}
export function prepareLocal(boxes,batches,orders,operations,mappings,codes){
 const ids=packing(boxes);const packRows=[],all=[],seen=new Set();let inn="";
 for(const id of ids){
  const batch=batches.find(b=>b.id===id);const order=orders.find(o=>o.id===batch?.production_order_id);
  const last=Math.max(0,...operations.filter(o=>o.production_order_id===order?.id).map(o=>Number(o.sort_order)));
  const number=batch?.batch_number||id;
  if(!batch||!order||!last||batch.status!=="done"||Number(batch.current_operation_order)!==last)throw Error(number+": пачка не завершена.");
  const qty=Number(batch.completed_quantity);
  if(!Number.isSafeInteger(qty)||qty<=0||qty>Number(batch.quantity))throw Error(number+": ошибка количества.");
  const mapping=mappings.find(m=>m.product_id===order.product_id);
  if(!mapping||gtin14(mapping.gtin)!==gtin14(batch.chz_gtin))throw Error(number+": отсутствует точная связь GTIN.");
  const doc=catalogDocument(mapping);if(inn&&inn!==doc.inn)throw Error("Разные производители в одной подборке.");inn=doc.inn;
  const selected=codes.filter(c=>c.production_batch_id===id);
  if(selected.length!==qty||Number(batch.chz_codes_allocated)!==qty||selected.some(c=>!c.printed_at||!["printed","applied"].includes(c.status)))throw Error(number+": готово "+qty+" шт., привязано "+selected.length+" кодов, напечатано "+selected.filter(c=>c.printed_at&&["printed","applied"].includes(c.status)).length+". Выберите полностью маркированную пачку.");
  for(const code of selected){
   const cis=normalizeCis(code.code,mapping.gtin);
   if(seen.has(cis))throw Error("В подборке повторяется код маркировки.");seen.add(cis);
   all.push({cis,tnved:doc.tnved,docs:doc.docs,gtin:gtin14(mapping.gtin),batchId:id});
  }
  packRows.push({id,number,quantity:qty,name:order.product?.name||batch.product_name||number,article:order.product?.article||batch.product_article,gtin:gtin14(mapping.gtin),documents:doc.docs});
 }
 if(all.length>1000)throw Error("На первом этапе — не более 1000 изделий за документ.");
 return {inn,packRows,all};
}
export function classify(local,response){
 const items=Array.isArray(response)?response:[response];
 if(items.length!==local.all.length)throw Error("ЧЗ не подтвердил статусы всех кодов.");
 const index=new Map(items.map(x=>[x?.cisInfo?.requestedCis||x?.cisInfo?.cis,x]));
 const needs=[],already=[];
 for(const code of local.all){
  const row=index.get(code.cis),v=row?.cisInfo;
  if(!v||row.errorCode||row.errorMessage||v.cis!==code.cis||gtin14(v.gtin)!==code.gtin||String(v.ownerInn)!==local.inn||String(v.producerInn)!==local.inn||v.emissionType!=="LOCAL"||v.packageType!=="UNIT"||v.productGroup!=="lp"||v.markWithdraw===true||v.parent|| (v.statusEx && v.statusEx!=="EMPTY"))throw Error("ЧЗ не подтвердил принадлежность или допустимое состояние одного из кодов.");
  if(v.status==="INTRODUCED")already.push(code);
  else if(v.status==="APPLIED") needs.push(code);
  else throw Error("Код ещё не готов к вводу. Статус ЧЗ: "+String(v.status||"неизвестный"));
 }
 return {needs,already};
}
export function makeDocument(local,needs){
 return JSON.stringify({participant_inn:local.inn,producer_inn:local.inn,owner_inn:local.inn,production_type:"OWN_PRODUCTION",products:needs.map(c=>({uit_code:c.cis,tnved_code:c.tnved,certificate_document_data:c.docs}))});
}
export function responseId(v){
 const id=typeof v==="string"?v:(v?.id||v?.documentId||v?.uuid||v?.number);
 if(!uuid(id))throw Error("ЧЗ не вернул однозначный номер документа. Повтор запрещён до сверки.");
 return id;
}
export function docStatus(v,id){
 const rows=Array.isArray(v)?v:[v];
 const row=rows.find(x=>String(x?.number||x?.id||x?.documentId)===id);
 if(!row||row.type!=="LP_INTRODUCE_GOODS")throw Error("ЧЗ не подтвердил номер и тип документа.");
 return String(row.status||"");
}
