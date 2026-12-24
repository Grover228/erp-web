// Separate CHZ signature queue. Explicit physical scans only; no historical backfill.
import {normalizeCis,prepareLocal,classify,makeDocument,uuid} from "../chz-fbo-introduction/logic.mjs";
import {prepareSingleMark,resolveSingleMark,readChzStatuses} from "../ozon-fbs-orders/marking-chz.mjs";

export function parseQueueBatch(raw){
 const s=String(raw??"").trim();let v=s;
 if(s.startsWith("{")){try{v=JSON.parse(s)?.batch_number;}catch{throw Error("Некорректный QR пачки.");}}
 if(typeof v!=="string"||!/^PK-[0-9]+$/i.test(v.trim()))throw Error("Нужен QR готовой производственной пачки PK-…");
 return v.trim().toUpperCase();
}
export function requirePhysical(body){if(body?.physicalConfirmed!==true)throw Error("Подтвердите физическое нанесение и наличие маркировки.");}
function one(rows,message){if(!Array.isArray(rows)||rows.length!==1)throw Error(message);return rows[0];}
async function read(query){const {data,error}=await query;if(error||!Array.isArray(data))throw Error("ERP не подтвердила данные очереди Честного ЗНАКА.");return data;}
async function bulk(server,table,columns,field,ids){
 const result=[];const unique=[...new Set(ids)];
 for(let i=0;i<unique.length;i+=75){
   const rows=await read(server.from(table).select(columns).in(field,unique.slice(i,i+75)).limit(1000));
   if(rows.length>=1000)throw Error("Слишком большой результат проверки; разделите документ.");
   result.push(...rows);
 }
 return result;
}
function sameCode(a,b){return a?.cis===b?.cis&&a?.batchId===b?.batch_id&&a?.gtin===b?.gtin;}
export function mergeLocal(parts){
 let inn="";const all=[],seen=new Set();
 for(const part of parts){
   if(!part?.inn||inn&&inn!==part.inn)throw Error("В документе разные производители.");
   inn=part.inn;
   for(const c of part.all){
     if(seen.has(c.cis))throw Error("КИЗ повторяется в документе.");
     seen.add(c.cis);all.push(c);
   }
 }
 if(!all.length||all.length>1000)throw Error("Нужно от 1 до 1000 кодов.");
 return {inn,all};
}
function orderRows(rows){return [...rows].sort((a,b)=>String(a.code_id).localeCompare(String(b.code_id)));}
export function planQueueDocument(rows,local,response){
 if(!Array.isArray(rows)||rows.length!==local.all.length)throw Error("Состав очереди изменился.");
 const known=new Map(rows.map(row=>[row.cis,row]));
 if(known.size!==rows.length||local.all.some(c=>!sameCode(c,known.get(c.cis))))throw Error("Состав КИЗ очереди и ERP не совпадает.");
 const result=classify(local,response),needs=new Set(result.needs.map(c=>c.cis)),already=new Set(result.already.map(c=>c.cis));
 const sorted=orderRows(rows);
 const idsToIntroduce=sorted.filter(row=>needs.has(row.cis)).map(row=>row.code_id);
 const idsAlreadyIntroduced=sorted.filter(row=>already.has(row.cis)).map(row=>row.code_id);
 const codes=new Map(local.all.map(c=>[c.cis,c]));
 if(idsToIntroduce.length+idsAlreadyIntroduced.length!==rows.length)throw Error("Некоторые статусы КИЗ не подтверждены.");
 const documentText=idsToIntroduce.length?makeDocument(local,sorted.filter(row=>needs.has(row.cis)).map(row=>codes.get(row.cis))):null;
 return {idsToIntroduce,idsAlreadyIntroduced,documentText};
}
export function verifyPrepared(doc,plan){
 if(!doc||doc.status!=="prepared"||plan.idsAlreadyIntroduced.length||plan.idsToIntroduce.length!==doc.code_count||plan.documentText!==doc.document_text)
    throw Error("Состав или статус КИЗ изменился. Отмените неподписанный черновик и заново проверьте.");
 return true;
}
function makeEntry(codeId,c,batchId,article,source){return {code_id:codeId,cis:c.cis,batch_id:batchId,article,gtin:c.gtin,source};}

export async function inspectEnqueueSingle(server,raw,source,fetcher=fetch,now=Date.now()){
 const info=await resolveSingleMark(server,null,raw);
 const result=classify(info.local,await readChzStatuses(server,info.local,fetcher,now));
 if(result.already.length)return {entries:[],alreadyIntroduced:1};
 if(info.claimed)throw Error("Пачка уже входит в документ ввода FBO. Не дублируйте ввод.");
 return {entries:[makeEntry(info.codeId,result.needs[0],info.batchId,info.article,source)],alreadyIntroduced:0};
}
const codeCols="id,code,production_batch_id,status,printed_at,applied_at";
const batchCols="id,batch_number,production_order_id,status,current_operation_order,quantity,completed_quantity,chz_gtin,chz_codes_allocated,product_name,product_article";
const orderCols="id,product_id,product:products(article,name)";
const mapCols="product_id,gtin,tnved,good_mark_flag,good_turn_flag,raw_data";
export async function inspectEnqueueBatch(server,raw,fetcher=fetch,now=Date.now()){
 const number=parseQueueBatch(raw);
 const batch=one(await read(server.from("production_batches").select(batchCols).eq("batch_number",number).limit(2)),"Не найдена единственная готовая пачка.");
 const order=one(await bulk(server,"production_orders",orderCols,"id",[batch.production_order_id]),"Не найдена продукция пачки.");
 const [operations,mappings,codes,claims]=await Promise.all([
  bulk(server,"production_order_operations","production_order_id,sort_order","production_order_id",[order.id]),
  bulk(server,"chz_product_mappings",mapCols,"product_id",[order.product_id]),
  read(server.from("chz_marking_codes").select(codeCols).eq("production_batch_id",batch.id).limit(1000)),
  read(server.from("chz_fbo_intro_batch_claims").select("batch_id").eq("batch_id",batch.id).limit(1))
 ]);
 if(codes.length>=1000)throw Error("Пачка слишком большая для пилота.");
 const local=prepareLocal([[batch.id]],[batch],[order],operations,mappings,codes);
 const classified=classify(local,await readChzStatuses(server,local,fetcher,now));
 if(claims.length&&classified.needs.length)throw Error("Пачка уже входит в документ FBO, не дублируйте ввод.");
 const byCis=new Map(codes.map(c=>[normalizeCis(c.code,batch.chz_gtin),c.id]));
 return {entries:classified.needs.map(c=>makeEntry(byCis.get(c.cis),c,batch.id,order.product.article,"batch_scan")),alreadyIntroduced:classified.already.length};
}

export async function evaluateQueueRows(server,rows,fetcher=fetch,now=Date.now()){
 if(!Array.isArray(rows)||!rows.length||rows.length>1000||rows.some(x=>!uuid(x.code_id)||!uuid(x.batch_id)))throw Error("Нет корректных КИЗ очереди.");
 const codes=await bulk(server,"chz_marking_codes",codeCols,"id",rows.map(x=>x.code_id));
 const batches=await bulk(server,"production_batches",batchCols,"id",rows.map(x=>x.batch_id));
 const orders=await bulk(server,"production_orders",orderCols,"id",batches.map(x=>x.production_order_id));
 const [operations,mappings]=await Promise.all([
   bulk(server,"production_order_operations","production_order_id,sort_order","production_order_id",orders.map(x=>x.id)),
   bulk(server,"chz_product_mappings",mapCols,"product_id",orders.map(x=>x.product_id))
 ]);
 const local=mergeLocal(orderRows(rows).map(row=>{
   const code=one(codes.filter(c=>c.id===row.code_id),"Не найден КИЗ очереди.");
   const batch=one(batches.filter(b=>b.id===row.batch_id),"Не найдена пачка очереди.");
   const order=one(orders.filter(o=>o.id===batch.production_order_id),"Не найдено изделие очереди.");
   const mapping=one(mappings.filter(m=>m.product_id===order.product_id),"Нет единственной карточки ЧЗ.");
   const result=prepareSingleMark({eligible:true,offerId:row.article},code.code,code,batch,order,operations.filter(o=>o.production_order_id===order.id),mapping);
   if(!sameCode(result.all[0],row))throw Error("КИЗ или GTIN очереди изменился.");
   return result;
 }));
 return planQueueDocument(rows,local,await readChzStatuses(server,local,fetcher,now));
}
