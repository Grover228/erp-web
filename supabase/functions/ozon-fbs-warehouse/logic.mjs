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
export function reconcile(local,remote,now=Date.now()){
 const fresh=t=>Number.isFinite(Date.parse(t))&&now-Date.parse(t)>=-60000&&now-Date.parse(t)<=600000;
 if(local?.complete!==true||remote?.complete!==true||!fresh(local.loadedAt)||!fresh(remote.fetchedAt)||remote.warehouse?.isRfbs!==false)throw Error("snapshot_not_confirmed");
 const ws=local.warehouses.filter(w=>w.is_active&&w.code==="OZON_FBS");
 if(ws.length!==1)throw Error("local_warehouse_not_unique");
 const rows=[];
 for(const r of remote.stocks){
  const catalog=local.catalog.filter(c=>c.is_active&&norm(c.article)===norm(r.article));
  const mappings=local.mappings.filter(m=>String(m.sku)===r.sku);
  const issues=[];let target=null,reserve=null;
  if(catalog.length!==1||mappings.length!==1||norm(mappings[0].article)!==norm(r.article))issues.push("Нет однозначного сопоставления");
  else{
   const c=catalog[0],s=local.stock.filter(x=>x.warehouse_id===ws[0].id&&x.item_type===c.kind&&(c.kind==="product"?x.product_id:x.item_id)===c.id);
   if(!s.length){target=0;reserve=0;}
   else if(s.length===1){const hand=qty(s[0].quantity_on_hand);reserve=qty(s[0].quantity_reserved);target=qty(s[0].quantity_available);if(hand===null||reserve===null||target===null||hand-reserve!==target){target=null;issues.push("Некорректный остаток ERP");}}
   else issues.push("Дубли остатка ERP");
  }
  if(reserve!==r.reserved)issues.push("Резервы различаются");
  if(target===0&&r.free>0)issues.push("Риск обнуления: требуется сверка");
  rows.push({...r,target,delta:issues.length||target===null?null:target-r.free,issues});
 }
 // Do not treat a missing remote row as zero. Check local stock not returned.
 const unknownLocal=local.catalog.filter(c=>c.is_active&&local.stock.some(s=>s.warehouse_id===ws[0].id&&s.item_type===c.kind&&(c.kind==="product"?s.product_id:s.item_id)===c.id&&Number(s.quantity_available)>0)&&!remote.stocks.some(r=>norm(r.article)===norm(c.article))).map(c=>c.article);
 return {rows,unknownLocal,canPublish:false};
}
// Used by future gated publisher, not wired to a network call.
export function stockRequest(warehouseId,article,stock){
 const wid=id(warehouseId);
 if(!wid||!Number.isSafeInteger(Number(wid))||typeof article!=="string"||!article.trim()||qty(stock)===null)throw Error("invalid_publication");
 return {stocks:[{warehouse_id:Number(wid),offer_id:article,stock:Number(stock)}]};
}
export function verifyWriteResult(result,request){
 const want=request?.stocks?.[0],r=result?.result;
 return !!want&&Array.isArray(r)&&r.length===1&&id(r[0].warehouse_id)===id(want.warehouse_id)&&r[0].offer_id===want.offer_id&&r[0].updated===true&&Array.isArray(r[0].errors)&&r[0].errors.length===0;
}
