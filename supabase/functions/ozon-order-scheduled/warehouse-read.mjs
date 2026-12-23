// Warehouse-specific read-only reconciliation. No route calls an Ozon write endpoint.
const id=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0?String(v):typeof v==="string"&&/^[1-9][0-9]{0,19}$/.test(v)?v:null;
const qty=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?v:typeof v==="string"&&/^\d+$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
const norm=v=>String(v??"").trim().toLowerCase();
async function pages(call,path,base,key){
 const all=[],seen=new Set();let cursor="";
 for(let i=0;i<30;i++){
  const r=await call(path,{...base,cursor});
  if(!Array.isArray(r?.[key])||typeof r.has_next!=="boolean")throw Error("unexpected_response_shape");
  all.push(...r[key]);if(all.length>6000)throw Error("page_limit");
  if(!r.has_next)return all;
  if(typeof r.cursor!=="string"||!r.cursor||seen.has(r.cursor)||r[key].length===0)throw Error("invalid_cursor");
  seen.add(r.cursor);cursor=r.cursor;
 }
 throw Error("page_limit");
}
export async function readWarehouses(call){
 const rows=await pages(call,"/v2/warehouse/list",{limit:200},"warehouses"),seen=new Set();
 return rows.map(w=>{
  const warehouseId=id(w.warehouse_id);if(!warehouseId||seen.has(warehouseId)||typeof w.is_rfbs!=="boolean")throw Error("invalid_warehouse");
  seen.add(warehouseId);
  return {id:warehouseId,name:String(w.name||warehouseId),status:String(w.status||""),isRfbs:w.is_rfbs,isKgt:w.is_kgt===true};
 });
}
export async function readWarehouseStock(call,warehouseId){
 if(!id(warehouseId))throw Error("invalid_warehouse_id");
 const warehouses=await readWarehouses(call);
 const w=warehouses.find(x=>x.id===warehouseId);
 if(!w||w.isRfbs)throw Error("not_seller_fbs_warehouse");
 // Schema must be confirmed from live response before activation. Unknown fields fail closed.
 const rows=await pages(call,"/v1/product/info/warehouse/stocks",{warehouse_id:warehouseId,limit:200},"stocks");
 const seen=new Set();
 return {warehouse:w,stocks:rows.map(r=>{
  const article=typeof r.offer_id==="string"?r.offer_id:"",sku=id(r.sku),present=qty(r.present),reserved=qty(r.reserved),free=qty(r.free_stock);
  if(!article.trim()||!sku||present===null||reserved===null||free===null||seen.has(norm(article))||r.warehouse_id!=null&&id(r.warehouse_id)!==warehouseId)throw Error("invalid_stock_row");
  seen.add(norm(article));
  return {article,sku,present,reserved,free};
 }),complete:true,fetchedAt:new Date().toISOString()};
}
