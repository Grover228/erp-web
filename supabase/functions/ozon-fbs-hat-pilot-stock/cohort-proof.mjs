import {prepareLocal,classify} from "../chz-fbo-introduction/logic.mjs";
import {readChzStatuses} from "../ozon-fbs-orders/marking-chz.mjs";
import {PILOT} from "../ozon-fbs-hat-pilot/logic.mjs";
export const ATTESTED_COHORT={batchNumber:"PK-739288",transferNumber:"ПРМ-000009",batchId:"4a59c256-715f-4e03-b178-f89bf15536ef",transferId:"9571d193-2a33-4db1-9f49-10dd351a37e1",quantity:21,gtin:"04621208023026"};
function one(rows){if(rows.length!==1)throw Error("Нет единственной подтверждённой записи пачки.");return rows[0]}
async function rows(q){const r=await q;if(r.error||!Array.isArray(r.data))throw Error("ERP не подтвердила состав пачки.");return r.data}
export function preflightCohort({batch,order,operations,mapping,codes,transfer,line,movements,warehouses,stock,queue,fboClaims,productId}){
 const primary=warehouses.filter(w=>w.code==="PRIMARY"&&w.is_active===true),production=warehouses.filter(w=>w.code==="PRODUCTION"&&w.is_active===true);
 if(primary.length!==1||production.length!==1||batch.id!==ATTESTED_COHORT.batchId||batch.batch_number!==ATTESTED_COHORT.batchNumber||transfer.id!==ATTESTED_COHORT.transferId||transfer.transfer_number!==ATTESTED_COHORT.transferNumber||batch.production_order_id!==order.id||order.product_id!==productId||order.product?.article!==PILOT.article||mapping.product_id!==productId||line.transfer_id!==transfer.id||line.product_id!==productId||line.item_type!=="product"||transfer.status!=="posted"||transfer.to_warehouse_id!==primary[0].id||transfer.from_warehouse_id!==production[0].id||Number(batch.quantity)!==ATTESTED_COHORT.quantity||Number(batch.completed_quantity)!==ATTESTED_COHORT.quantity||Number(line.quantity)!==ATTESTED_COHORT.quantity)throw Error("Подтверждённая пачка и перемещение не совпали.");
 const linked=movements.filter(m=>m.source_document_type==="warehouse_transfer"&&m.source_document_id===transfer.id&&m.product_id===productId&&m.item_type==="product");
 const inbound=linked.filter(m=>m.warehouse_id===primary[0].id&&m.movement_type==="warehouse_transfer_in"&&Number(m.quantity)===ATTESTED_COHORT.quantity);
 const outbound=linked.filter(m=>m.warehouse_id===production[0].id&&m.movement_type==="warehouse_transfer_out"&&Number(m.quantity)===-ATTESTED_COHORT.quantity);
 if(linked.length!==2||inbound.length!==1||outbound.length!==1||stock.length!==1||stock[0].warehouse_id!==primary[0].id||stock[0].product_id!==productId||Number(stock[0].quantity_available)!==ATTESTED_COHORT.quantity||Number(stock[0].quantity_reserved)!==0)throw Error("Свободный остаток всей пачки не подтверждён.");
 if(queue.length||fboClaims.length||codes.length!==ATTESTED_COHORT.quantity||new Set(codes.map(c=>c.id)).size!==ATTESTED_COHORT.quantity)throw Error("Коды уже участвуют в другом документе или состав пачки неоднозначен.");
 const local=prepareLocal([[batch.id]],[batch],[order],operations,[mapping],codes);
 if(local.all.length!==ATTESTED_COHORT.quantity)throw Error("Не подтверждены все 21 КИЗ.");
 return {local,ids:codes.map(c=>c.id)};
}
export async function checkAttestedCohort(server,productId,batchNumber,transferNumber,physicalConfirmed,fetcher=fetch){
 if(batchNumber!==ATTESTED_COHORT.batchNumber||transferNumber!==ATTESTED_COHORT.transferNumber||physicalConfirmed!==true)throw Error("Подтвердите именно последнюю субботнюю пачку 288 и перемещение 000009.");
 const batch=one(await rows(server.from("production_batches").select("id,production_order_id,batch_number,quantity,current_operation_order,status,completed_quantity,chz_gtin,chz_codes_allocated,product_name,product_article").eq("batch_number",batchNumber).limit(2)));
 const order=one(await rows(server.from("production_orders").select("id,product_id,product:products(article,name)").eq("id",batch.production_order_id).limit(2)));
 const transfer=one(await rows(server.from("stock_transfers").select("id,transfer_number,status,from_warehouse_id,to_warehouse_id").eq("transfer_number",transferNumber).limit(2)));
 const [operations,ms,codes,lines,movements,warehouses,stock,queue,fboClaims]=await Promise.all([
  rows(server.from("production_order_operations").select("production_order_id,sort_order").eq("production_order_id",order.id).limit(100)),
  rows(server.from("chz_product_mappings").select("product_id,gtin,tnved,good_mark_flag,good_turn_flag,raw_data").eq("product_id",productId).limit(2)),
  rows(server.from("chz_marking_codes").select("id,code,production_batch_id,status,printed_at").eq("production_batch_id",batch.id).limit(22)),
  rows(server.from("stock_transfer_items").select("id,transfer_id,product_id,item_type,quantity").eq("transfer_id",transfer.id).eq("product_id",productId).limit(2)),
  rows(server.from("stock_movements").select("id,source_document_id,source_document_type,product_id,item_type,warehouse_id,movement_type,quantity").eq("source_document_id",transfer.id).eq("product_id",productId).limit(4)),
  rows(server.from("warehouses").select("id,code,is_active").in("code",["PRIMARY","PRODUCTION"]).eq("is_active",true).limit(3)),
  rows(server.from("stock_available_by_warehouse").select("warehouse_id,product_id,quantity_available,quantity_reserved").eq("warehouse_id",transfer.to_warehouse_id).eq("product_id",productId).eq("item_type","product").limit(2)),
  rows(server.from("chz_intro_queue").select("code_id").eq("batch_id",batch.id).limit(1)),
  rows(server.from("chz_fbo_intro_batch_claims").select("batch_id").eq("batch_id",batch.id).limit(1))
 ]);
 const {local,ids}=preflightCohort({batch,order,operations,mapping:one(ms),codes,transfer,line:one(lines),movements,warehouses,stock,queue,fboClaims,productId});
 const gis=classify(local,await readChzStatuses(server,local,fetcher));
 if(gis.needs.length!==ATTESTED_COHORT.quantity||gis.already.length!==0)throw Error("Для этой партии не подтверждены 21 собственный КИЗ в статусе «Нанесён»; ничего не вводилось.");
 return {ids,batchId:batch.id,transferId:transfer.id,quantity:ATTESTED_COHORT.quantity,applied:gis.needs.length};
}
