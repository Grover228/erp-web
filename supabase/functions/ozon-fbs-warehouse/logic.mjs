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

// Full catalogue stock capture for a one-time opening balance. Never sends a write to Ozon.
export async function collectOpeningStock(call,warehouseId){
 const startedAt=new Date().toISOString();
 const warehouses=(await readWarehouses(call)).filter(w=>!w.isRfbs);
 if(!warehouses.some(w=>w.id===warehouseId))throw Error("fbs_warehouse_selection_incomplete");
 const fbs=await readWarehouseStock(call,warehouseId);
 const extraWarehouses=[];
 for(const w of warehouses.filter(w=>w.id!==warehouseId))extraWarehouses.push(await readWarehouseStock(call,w.id));
 const products=[],seenArticle=new Set(),seenId=new Set();
 for(const visibility of ["ALL","ARCHIVED"]){
  let cursor="",total=null;const cursors=new Set();let count=0,done=false;
  for(let i=0;i<30;i++){
   const r=await call("/v4/product/info/stocks",{filter:{visibility},limit:200,cursor});
   const n=qty(r?.total_items??r?.total);
   if(n===null||!Array.isArray(r?.items)||r.cursor!=null&&typeof r.cursor!=="string"||total!==null&&total!==n)throw Error("catalog_page_invalid");
   total=n;
   for(const row of r.items){
    const article=typeof row.offer_id==="string"?row.offer_id.trim():"",pid=id(row.product_id);
    if(!article||!pid||seenArticle.has(norm(article))||seenId.has(pid)||!Array.isArray(row.stocks))throw Error("catalog_duplicate_or_invalid");
    seenArticle.add(norm(article));seenId.add(pid);
    const channels={};
    for(const s of row.stocks){
     const type=norm(s.type),present=qty(s.present),reserved=qty(s.reserved);
     if(!["fbs","fbo","rfbs","fbp"].includes(type)||present===null||reserved===null||reserved>present)throw Error("catalog_stock_invalid");
     if((type==="rfbs"||type==="fbp")&&(present>0||reserved>0))throw Error("other_channel_stock_requires_review");
     if(!["fbs","fbo"].includes(type))continue;
     if(s.shipment_type&&s.shipment_type!=="SHIPMENT_TYPE_GENERAL"&&(present>0||reserved>0))throw Error("nonunit_stock_requires_review");
     if(channels[type])throw Error("duplicate_channel_stock");
     const sku=id(s.sku);
     if(!sku&&(present>0||reserved>0))throw Error("missing_stock_sku");
     channels[type]={sku,present,reserved,free:present-reserved};
    }
    products.push({article,productId:pid,visibility,channels});count++;
   }
   if(count>total||products.length>6000)throw Error("catalog_count_invalid");
   if(count===total){done=true;break;}
   if(!r.cursor||cursors.has(r.cursor)||!r.items.length)throw Error("catalog_cursor_invalid");
   cursors.add(r.cursor);cursor=r.cursor;
  }
  if(!done)throw Error("catalog_page_limit");
 }
 const fm=new Map(fbs.stocks.map(r=>[norm(r.article),r])),pm=new Map(products.map(r=>[norm(r.article),r]));
 const issues=[];
 for(const w of extraWarehouses){if(w.stocks.some(r=>r.present>0||r.reserved>0))issues.push({warehouseId:w.warehouse.id,reason:"other_fbs_warehouse_has_stock"});}
 for(const r of fbs.stocks){
  if(r.present!==r.free+r.reserved)throw Error("fbs_stock_arithmetic");
  const p=pm.get(norm(r.article)),s=p?.channels.fbs;
  if(!p||!s&&r.present>0||s&&(s.present!==r.present||s.reserved!==r.reserved||s.sku&&s.sku!==r.sku))issues.push({article:r.article,reason:"fbs_aggregate_mismatch"});
 }
 for(const p of products){
  const f=p.channels.fbs;
  if(f&&f.present>0&&!fm.has(norm(p.article)))issues.push({article:p.article,reason:"fbs_row_missing"});
 }
 return {startedAt,fetchedAt:new Date().toISOString(),warehouse:fbs.warehouse,fbs:fbs.stocks,extraWarehouses,products,issues,complete:true,
 summary:{catalog:products.length,fbsRows:fbs.stocks.length,fbsPresent:fbs.stocks.reduce((n,r)=>n+r.present,0),fbsReserved:fbs.stocks.reduce((n,r)=>n+r.reserved,0),fboPresent:products.reduce((n,r)=>n+(r.channels.fbo?.present||0),0),fboReserved:products.reduce((n,r)=>n+(r.channels.fbo?.reserved||0),0),unknownFbo:products.filter(r=>!r.channels.fbo).length}};
}
