// Reuse the audited FBO CHZ validation/document format for one FBS unit.
// No submission, signature, claim creation, or database changes.
import {normalizeCis,catalogDocument,classify,makeDocument} from "../chz-fbo-introduction/logic.mjs";
import {normalizeMarkedScan,sameRawMark} from "./marking.mjs";

const gtin14=v=>String(v??"").trim().padStart(14,"0");
export function prepareSingleMark(context, value, code, batch, order, operations, mapping){
  if(!context?.eligible||!sameRawMark(value,code?.code))throw Error("ERP не подтвердил точный КИЗ.");
  if(!code?.printed_at||!["printed","applied"].includes(code.status)||code.production_batch_id!==batch?.id)throw Error("КИЗ не закреплён за готовой маркированной пачкой.");
  const last=Math.max(0,...(operations??[]).map(o=>Number(o.sort_order)));
  if(!batch||batch.status!=="done"||!last||Number(batch.current_operation_order)!==last||Number(batch.completed_quantity)<=0||batch.production_order_id!==order?.id)throw Error("Пачка в ERP не завершена.");
  if(!order?.product_id||order.product?.article!==context.offerId||mapping?.product_id!==order.product_id||gtin14(mapping?.gtin)!==gtin14(batch.chz_gtin))throw Error("Артикул заказа Ozon, продукция и GTIN ERP не совпадают.");
  const cis=normalizeCis(code.code,mapping.gtin),document=catalogDocument(mapping);
  return {inn:document.inn,all:[{cis,gtin:gtin14(mapping.gtin),tnved:document.tnved,docs:document.docs,batchId:batch.id}]};
}

export function classifySingleMark(local,response,claimed){
 const status=classify(local,response);
 if(status.already.length===1&&status.needs.length===0)return {status:"INTRODUCED",documentPrepared:false,reason:"Честный ЗНАК подтвердил: КИЗ в обороте."};
 if(status.needs.length===1&&status.already.length===0){
   if(claimed)return {status:"FBO_CLAIM",documentPrepared:false,reason:"Пачка уже привязана к документу ввода FBO. Сначала проверьте его статус, не дублируйте ввод."};
   // Prepare the same official LP_INTRODUCE_GOODS payload format only.
   return {status:"APPLIED",documentPrepared:true,documentType:"LP_INTRODUCE_GOODS",documentText:makeDocument(local,status.needs),reason:"КИЗ нанесён, но не введён в оборот. Документ подготовлен. Для отправки нужна отдельная подтверждённая операция с Рутокеном."};
 }
 throw Error("Честный ЗНАК не подтвердил однозначный статус КИЗ.");
}

function one(data,error,message){if(error||!Array.isArray(data)||data.length!==1)throw Error(message);return data[0];}
export async function resolveSingleMark(server,context,value){
 const raw=normalizeMarkedScan(value);
 if(!raw)throw Error("Нужен полный КИЗ.");
 let rows=[];
 // Read only exact known copies; the printed marker can include a ]d2 framing prefix.
 const read=async query=>{const {data,error}=await query;if(error||!Array.isArray(data))throw Error("Не удалось проверить КИЗ ERP.");return data;};
 const codes=()=>server.from("chz_marking_codes").select("id,code,production_batch_id,status,printed_at,applied_at");
 rows=(await Promise.all([read(codes().eq("code",raw).limit(2)),read(codes().eq("code","]d2"+raw).limit(2))])).flat();
 // Some scanners omit GS. Only try a narrowly bounded alphanumeric CIS-prefix
 // lookup, and accept it only after full raw-code equivalence, including crypto tail.
 if(rows.length===0){
   const head=raw.slice(0,31);
   if(/^01\d{14}21[A-Za-z0-9]{13}$/.test(head)){
     rows=(await Promise.all([read(codes().like("code",head+"%").limit(5)),read(codes().like("code","]d2"+head+"%").limit(5))])).flat().filter(row=>sameRawMark(raw,row.code));
   }
 }
 rows=[...new Map(rows.map(row=>[row.id,row])).values()].filter(row=>sameRawMark(raw,row.code));
 if(rows.length!==1)throw Error("ERP не нашёл один точный, ранее выпущенный КИЗ. Сверьте полную маркировку.");
 const code=rows[0];
 if(!code.production_batch_id)throw Error("КИЗ не закреплён за производственной пачкой.");
 const batchResp=await server.from("production_batches").select("id,production_order_id,status,current_operation_order,completed_quantity,chz_gtin").eq("id",code.production_batch_id).limit(2);
 const batch=one(batchResp.data,batchResp.error,"Не найдена готовая пачка КИЗ.");
 const orderResp=await server.from("production_orders").select("id,product_id,product:products(article)").eq("id",batch.production_order_id).limit(2);
 const order=one(orderResp.data,orderResp.error,"Не найдена продукция КИЗ.");
 const [opsResponse,mapResponse,claims]=await Promise.all([
   server.from("production_order_operations").select("sort_order").eq("production_order_id",order.id),
   server.from("chz_product_mappings").select("product_id,gtin,tnved,good_mark_flag,good_turn_flag,raw_data").eq("product_id",order.product_id).limit(2),
   server.from("chz_fbo_intro_batch_claims").select("batch_id").eq("batch_id",batch.id).limit(1)
 ]);
 if(opsResponse.error||claims.error)throw Error("ERP не подтвердила производственные операции и журнал ввода.");
 const mapping=one(mapResponse.data,mapResponse.error,"Нет единственной карточки Честного ЗНАКА.");
 const actual=context??{eligible:true,offerId:order.product?.article};
 const local=prepareSingleMark(actual,raw,code,batch,order,opsResponse.data,mapping);
 return {local,codeId:code.id,batchId:batch.id,article:order.product?.article,gtin:local.all[0].gtin,claimed:Boolean(claims.data?.length)};
}

export async function readChzToken(server,now=Date.now()){
 const session=await server.from("chz_integration_state").select("gis_token,gis_expires_at").eq("key","default").limit(2);
 const active=one(session.data,session.error,"Нет сессии Честного ЗНАКА.");
 if(!active.gis_token||!Number.isFinite(Date.parse(active.gis_expires_at))||Date.parse(active.gis_expires_at)<=now)throw Error("Сессия ГИС МТ истекла. Войдите в разделе Честный ЗНАК.");
 return String(active.gis_token);
}

export async function readChzStatuses(server,local,fetcher=fetch,now=Date.now()){
 const token=await readChzToken(server,now);
 // Read-only True API status query; do not sign or create a document.
 const res=await fetcher("https://markirovka.crpt.ru/api/v3/true-api/cises/info?pg=lp",{method:"POST",
   headers:{Authorization:"Bearer "+token,Accept:"application/json","Content-Type":"application/json"},
   body:JSON.stringify(local.all.map(c=>c.cis)),redirect:"error",signal:AbortSignal.timeout(35000)});
 if(!res.ok)throw Error("Честный ЗНАК не подтвердил статус (HTTP "+res.status+").");
 const data=await res.json().catch(()=>null);
 if(!data)throw Error("Честный ЗНАК вернул неизвестный ответ.");
 return data;
}

export async function checkFbsChz(server,context,value,fetcher=fetch,now=Date.now()){
 const info=await resolveSingleMark(server,context,value);
 return classifySingleMark(info.local,await readChzStatuses(server,info.local,fetcher,now),info.claimed);
}
