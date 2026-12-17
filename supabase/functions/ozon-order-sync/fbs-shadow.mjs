import {readWarehouseStock} from "./warehouse-read.mjs";
// Use only the existing read-only warehouse endpoints, never a write transport.
export async function runFbsShadow(db,seller,call){
 const {data:b,error:be}=await db.from("ozon_stock_cutover_baselines").select("snapshot_id").eq("seller_client_id",seller).maybeSingle();
 if(be||!b)throw Error("opening_baseline_missing");
 const {data:s,error:se}=await db.from("ozon_opening_stock_snapshots").select("warehouse_id").eq("id",b.snapshot_id).maybeSingle();
 if(se||!s)throw Error("opening_snapshot_missing");
 const remote=await readWarehouseStock(async(path,body)=>{
  if(!["/v2/warehouse/list","/v1/product/info/warehouse/stocks"].includes(path))throw Error("read_only");
  return call(path,body);
 },s.warehouse_id);
 const {data,error}=await db.rpc("ozon_fbs_publish_preview",{p_seller:seller,p_remote:remote});
 if(error)throw Error("publication_preview_failed");
 return data;
}
