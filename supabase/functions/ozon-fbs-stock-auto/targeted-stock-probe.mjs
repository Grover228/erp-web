// Exact one-SKU official route; never infer zero from a generic incomplete page.
// Ozon Seller API /v2/product/info/stocks-by-warehouse/fbs, official Sandbox describes empty complete list for no FBS stock.
const id=x=>typeof x==="number"&&Number.isSafeInteger(x)&&x>0?String(x):typeof x==="string"&&/^[1-9][0-9]{0,19}$/.test(x)?x:null;
const qty=x=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0?x:typeof x==="string"&&/^\d+$/.test(x)&&Number.isSafeInteger(Number(x))?Number(x):null;
export async function readTargetedStock(call,expected){
 const sku=id(expected.sku),productId=id(expected.productId),article=expected.article;
 if(!sku||!productId||typeof article!=="string"||!article.trim())throw Error("target_identity");
 let cursor="",count=0;const seen=new Set(),rows=[];
 for(let page=0;page<5;page++){
  const r=await call("/v2/product/info/stocks-by-warehouse/fbs",{sku:[sku],limit:100,cursor});
  if(!Array.isArray(r?.products)||typeof r.has_next!=="boolean"||typeof r.cursor!=="string"||r.products.length>100)throw Error("target_response_shape");
  for(const x of r.products){
   if(id(x.sku)!==sku||id(x.product_id)!==productId||x.offer_id!==article||!id(x.warehouse_id)||seen.has(id(x.warehouse_id)))throw Error("target_identity");
   const present=qty(x.present),reserved=qty(x.reserved),free=qty(x.free_stock);
   if(present===null||reserved===null||free===null||free+reserved!==present)throw Error("target_stock_arithmetic");
   seen.add(id(x.warehouse_id));rows.push({warehouseId:id(x.warehouse_id),present,reserved,free});count++;
  }
  if(!r.has_next){if(r.cursor!=="")throw Error("target_terminal_cursor");return {complete:true,article,sku,productId,state:count===0?"explicit_empty_complete":"records",rows,fetchedAt:new Date().toISOString()};}
  if(!r.cursor||r.cursor===cursor||!r.products.length)throw Error("target_pagination");
  cursor=r.cursor;
 }
 throw Error("target_pagination");
}
export function targetShape(s){
 return {state:s.state,rows:s.rows.length,present:s.rows.reduce((a,x)=>a+x.present,0),reserved:s.rows.reduce((a,x)=>a+x.reserved,0),free:s.rows.reduce((a,x)=>a+x.free,0)};
}