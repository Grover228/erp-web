import {prepareLocal,classify,normalizeCis} from "../chz-fbo-introduction/logic.mjs";
import {readChzStatuses} from "../ozon-fbs-orders/marking-chz.mjs";
export function one(rows){if(rows.length!==1)throw Error("exact_row_missing");return rows[0]}
export async function readRows(q){const r=await q;if(r.error||!Array.isArray(r.data))throw Error("erp_source_unconfirmed");return r.data}
const gtin14=x=>/^\d{13,14}$/.test(String(x??""))?String(x).padStart(14,"0"):null;
export function validateManifest({manifest,batch,order,operations,mapping,codes,transfer,line,movements,warehouses,queue,fboClaims,otherManifests}){
 const primary=warehouses.filter(w=>w.code==="PRIMARY"&&w.is_active===true),production=warehouses.filter(w=>w.code==="PRODUCTION"&&w.is_active===true);
 if(primary.length!==1||production.length!==1||batch.id!==manifest.batch_id||transfer.id!==manifest.transfer_id||batch.production_order_id!==order.id||order.product_id!==manifest.product_id||mapping.product_id!==manifest.product_id||line.transfer_id!==transfer.id||line.product_id!==manifest.product_id||line.item_type!=="product"||transfer.status!=="posted"||transfer.to_warehouse_id!==primary[0].id||transfer.from_warehouse_id!==production[0].id||Number(batch.quantity)!==Number(manifest.quantity)||Number(batch.completed_quantity)!==Number(manifest.quantity)||!gtin14(manifest.gtin)||gtin14(mapping.gtin)!==gtin14(manifest.gtin)||gtin14(batch.chz_gtin)!==gtin14(manifest.gtin))throw Error("pack_transfer_identity");
 const qty=Number(line.quantity);
 if(!Number.isSafeInteger(qty)||qty<Number(manifest.quantity)||otherManifests.reduce((a,m)=>a+Number(m.quantity),0)>qty)throw Error("manifest_quantity_mismatch");
 const linked=movements.filter(m=>m.source_document_type==="warehouse_transfer"&&m.source_document_id===transfer.id&&m.product_id===manifest.product_id&&m.item_type==="product");
 if(linked.length!==2||linked.filter(m=>m.warehouse_id===primary[0].id&&m.movement_type==="warehouse_transfer_in"&&Number(m.quantity)===qty).length!==1||linked.filter(m=>m.warehouse_id===production[0].id&&m.movement_type==="warehouse_transfer_out"&&Number(m.quantity)===-qty).length!==1)throw Error("transfer_ledger_unconfirmed");
 if(queue.length||fboClaims.length||codes.length!==Number(manifest.quantity)||new Set(codes.map(c=>c.id)).size!==Number(manifest.quantity))throw Error("code_conflict");
 const local=prepareLocal([[batch.id]],[batch],[order],operations,[mapping],codes);
 if(local.all.length!==Number(manifest.quantity))throw Error("code_count_mismatch");
 return local;
}
export async function readManifestProof(server,manifest,{fetcher=fetch}={}){
 const batch=one(await readRows(server.from("production_batches").select("id,production_order_id,batch_number,quantity,current_operation_order,status,completed_quantity,chz_gtin,chz_codes_allocated,product_name,product_article").eq("id",manifest.batch_id).limit(2)));
 const order=one(await readRows(server.from("production_orders").select("id,product_id,product:products(article,name)").eq("id",batch.production_order_id).limit(2)));
 const transfer=one(await readRows(server.from("stock_transfers").select("id,transfer_number,status,from_warehouse_id,to_warehouse_id").eq("id",manifest.transfer_id).limit(2)));
 const [operations,ms,codes,lines,movements,warehouses,queue,fboClaims,otherManifests]=await Promise.all([
  readRows(server.from("production_order_operations").select("production_order_id,sort_order").eq("production_order_id",order.id).limit(100)),
  readRows(server.from("chz_product_mappings").select("product_id,gtin,tnved,good_mark_flag,good_turn_flag,raw_data").eq("product_id",manifest.product_id).limit(2)),
  readRows(server.from("chz_marking_codes").select("id,code,production_batch_id,status,printed_at").eq("production_batch_id",batch.id).limit(1001)),
  readRows(server.from("stock_transfer_items").select("id,transfer_id,product_id,item_type,quantity").eq("transfer_id",transfer.id).eq("product_id",manifest.product_id).limit(2)),
  readRows(server.from("stock_movements").select("id,source_document_id,source_document_type,product_id,item_type,warehouse_id,movement_type,quantity").eq("source_document_id",transfer.id).eq("product_id",manifest.product_id).limit(4)),
  readRows(server.from("warehouses").select("id,code,is_active").in("code",["PRIMARY","PRODUCTION"]).eq("is_active",true).limit(3)),
  readRows(server.from("chz_intro_queue").select("code_id").eq("batch_id",batch.id).limit(1)),
  readRows(server.from("chz_fbo_intro_batch_claims").select("batch_id").eq("batch_id",batch.id).limit(1)),
  manifest.id?readRows(server.from("primary_marked_transfer_manifest").select("quantity").eq("transfer_id",transfer.id).eq("product_id",manifest.product_id).limit(1000)):Promise.resolve([{quantity:manifest.quantity}])
 ]);
 const mapping=one(ms);
 const local=validateManifest({manifest,batch,order,operations,mapping,codes,transfer,line:one(lines),movements,warehouses,queue,fboClaims,otherManifests});
 const gis=classify(local,await readChzStatuses(server,local,fetcher));
 if(gis.needs.length+gis.already.length!==Number(manifest.quantity))throw Error("gis_incomplete");
 const applied=new Set(gis.needs.map(c=>c.cis)),introduced=new Set(gis.already.map(c=>c.cis));
 const proof=codes.map(c=>{const cis=normalizeCis(c.code,mapping.gtin);if(applied.has(cis))return {code_id:c.id,gis_status:"APPLIED"};if(introduced.has(cis))return {code_id:c.id,gis_status:"INTRODUCED"};throw Error("gis_incomplete")});
 return {proof,applied:gis.needs.length,introduced:gis.already.length,article:order.product.article,gtin:gtin14(mapping.gtin),tnved:String(mapping.tnved??"")};
}
