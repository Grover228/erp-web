// Preparation only. GIS MT requests are status reads; ERP writes are one atomic queue RPC.
import {prepareSingleMark,readChzStatuses} from '../ozon-fbs-orders/marking-chz.mjs';
import {classify,makeDocument} from '../chz-fbo-introduction/logic.mjs';
export const PREPARE_LIMIT=100;
const validId=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const listed=async q=>{const r=await q;if(r.error||!Array.isArray(r.data))throw Error('ERP не подтвердила состав очереди.');return r.data;};
const unique=a=>[...new Set(a)];
const one=(rows,pred)=>{const found=rows.filter(pred);if(found.length!==1)throw Error('ERP не подтвердила однозначный состав маркировки.');return found[0];};
export async function prepareCapability(server,enabled){
 if(enabled!==true)return false;
 const [g,r]=await Promise.all([server.rpc('chz_intro_queue_guard_ready',{}),server.rpc('chz_intro_queue_prepare_checked_ready',{})]);
 return !g.error&&g.data===true&&!r.error&&r.data===true;
}
export async function readQueuedComposition(server,count){
 if(!Number.isSafeInteger(count)||count<1||count>PREPARE_LIMIT)throw Error('Укажите подтверждённое количество кодов.');
 const q=await listed(server.from('chz_intro_queue').select('code_id,cis,batch_id,article,gtin,source,physically_confirmed_at,status,document_id').eq('status','queued').order('physically_confirmed_at').order('code_id').limit(count));
 if(q.length!==count||new Set(q.map(r=>r.code_id)).size!==count||new Set(q.map(r=>r.cis)).size!==count||q.some(r=>!validId(r.code_id)||!validId(r.batch_id)||r.status!=='queued'||r.document_id!=null||!Number.isFinite(Date.parse(r.physically_confirmed_at))||!['fbs_scan','single_scan','batch_scan'].includes(r.source)))throw Error('Очередь изменилась или подтверждение нанесения неизвестно. Обновите её.');
 const batchIds=unique(q.map(r=>r.batch_id));
 const [codes,batches,admissions]=await Promise.all([
  listed(server.from('chz_marking_codes').select('id,code,production_batch_id,status,printed_at').in('id',q.map(r=>r.code_id))),
  listed(server.from('production_batches').select('id,production_order_id,status,current_operation_order,completed_quantity,chz_gtin').in('id',batchIds)),
  q.some(r=>r.source==='fbs_scan')?listed(server.from('chz_intro_fbs_admissions').select('code_id,seller_client_id,posting_number,sku,warehouse_id').in('code_id',q.filter(r=>r.source==='fbs_scan').map(r=>r.code_id))):Promise.resolve([])
 ]);
 if(codes.length!==q.length||batches.length!==batchIds.length)throw Error('Не все коды и пачки подтверждены.');
 const orderIds=unique(batches.map(b=>b.production_order_id));
 const [orders,operations]=await Promise.all([
  listed(server.from('production_orders').select('id,product_id,product:products(article)').in('id',orderIds)),
  listed(server.from('production_order_operations').select('production_order_id,sort_order').in('production_order_id',orderIds).limit(1000))
 ]);
 if(orders.length!==orderIds.length||operations.length===1000)throw Error('Производственные операции подтверждены не полностью.');
 const productIds=unique(orders.map(o=>o.product_id)),skuIds=unique(admissions.map(a=>a.sku));
 const [mappings,skuMappings]=await Promise.all([
  listed(server.from('chz_product_mappings').select('product_id,gtin,tnved,good_mark_flag,good_turn_flag,raw_data').in('product_id',productIds)),
  skuIds.length?listed(server.from('ozon_sku_mappings').select('sku,article').in('sku',skuIds)):Promise.resolve([])
 ]);
 let inn='';const all=[],byCis=new Map();
 for(const row of q){
  const code=one(codes,c=>c.id===row.code_id),batch=one(batches,b=>b.id===row.batch_id),order=one(orders,o=>o.id===batch.production_order_id),mapping=one(mappings,m=>m.product_id===order.product_id);
  if(row.source==='fbs_scan'){
   const admission=one(admissions,a=>a.code_id===row.code_id);
   const sku=one(skuMappings,s=>String(s.sku)===String(admission.sku));
   if(sku.article!==row.article||!/^\d+-\d+-\d+$/.test(admission.posting_number)||!/^\d+$/.test(String(admission.seller_client_id))||!Number.isSafeInteger(Number(admission.warehouse_id))||Number(admission.warehouse_id)<=0)throw Error('Не подтверждена связь КИЗ с исходным FBS отправлением.');
  }
  const local=prepareSingleMark({eligible:true,offerId:row.article},code.code,code,batch,order,operations.filter(o=>o.production_order_id===order.id),mapping);
  const item=local.all[0];
  if(item.cis!==row.cis||item.gtin!==row.gtin||item.batchId!==row.batch_id||byCis.has(item.cis)||inn&&inn!==local.inn)throw Error('Очередь содержит другой КИЗ, GTIN, пачку или производителя.');
  inn=local.inn;all.push(item);byCis.set(item.cis,row.code_id);
 }
 return {local:{inn,all},byCis};
}
export async function prepareCheckedQueue({server,actor,count,enabled,fetcher=fetch,now=Date.now()}){
 if(!await prepareCapability(server,enabled))throw Error('Подготовка документов пока не включена.');
 const {local,byCis}=await readQueuedComposition(server,count);
 const verified=classify(local,await readChzStatuses(server,local,fetcher,now));
 const needs=verified.needs.map(c=>byCis.get(c.cis)),already=verified.already.map(c=>byCis.get(c.cis));
 if(needs.length+already.length!==count)throw Error('Статусы ЧЗ не подтверждены полностью.');
 const payload=needs.length?makeDocument(local,verified.needs):null;
 const result=await server.rpc('chz_intro_queue_prepare_checked',{p_actor:actor,p_needs:needs,p_already:already,p_payload:payload});
 if(result.error||!result.data||result.data.prepared!==needs.length||result.data.alreadyIntroduced!==already.length||(needs.length?!validId(result.data.documentId):result.data.documentId!==null))throw Error('ERP не подтвердила подготовку. Обновите очередь перед повтором.');
 return {documentId:result.data.documentId,prepared:needs.length,alreadyIntroduced:already.length};
}
