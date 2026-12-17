import {catalogSkus,batches,moscowDay} from "./catalog.mjs";
const fail=code=>{throw Error(code)};
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const id=x=>{if(typeof x==="number"&&!Number.isSafeInteger(x))fail("unsafe_id");if(!["number","string"].includes(typeof x)||!/^\d{1,20}$/.test(String(x)))fail("invalid_id");return String(x)};
const count=x=>{if(x===null||x===undefined)return null;if(!["number","string"].includes(typeof x)||!/^\d+$/.test(String(x))||!Number.isSafeInteger(Number(x)))fail("invalid_count");return Number(x)};
const measure=x=>{if(x==null)return null;if(!["number","string"].includes(typeof x)||String(x).trim()===""||!Number.isFinite(Number(x)))fail("invalid_measure");return Number(x)};
const local=x=>{if(x==null)return {index:null,local_quantity:null,total_quantity:null};if(!obj(x))fail("local_shape");const v={index:measure(x.index),local_quantity:count(x.local_quantity),total_quantity:count(x.total_quantity)};if(v.index!==null&&(v.index<0||v.index>100)||v.local_quantity!==null&&v.total_quantity!==null&&v.local_quantity>v.total_quantity)fail("local_range");return v};
const payment=x=>{if(x==null)return {total:null,delta:null,non_local_delivery:null};if(!obj(x))fail("overpayment_shape");return {total:measure(x.total),delta:measure(x.delta),non_local_delivery:measure(x.non_local_delivery)}};
export function period30(now=new Date()){const day=moscowDay(now),t=Date.parse(day+"T00:00:00Z");return {from:new Date(t-30*86400000).toISOString().slice(0,10),to:new Date(t-86400000).toISOString().slice(0,10)}}
export function normalizeTotal(x){if(!obj(x)||!Object.hasOwn(x,"local_data")||!Object.hasOwn(x,"fbo_quantity")||!Object.hasOwn(x,"overpayment"))fail("local_total_shape");return {fbo_quantity:count(x.fbo_quantity),local_data:local(x.local_data),overpayment:payment(x.overpayment)}}
export async function collectLocality(request,now=new Date(),catalog=catalogSkus){
 const period=period30(now),rawTotal=await request("/v1/analytics/local-sale/total",{period}),total=normalizeTotal(rawTotal);
 const {skus}=await catalog(request);if(!skus.length||skus.length>10000)fail("catalog_size");
 const rows=[],rawRows=[],keys=new Set();
 for(const group of batches(skus,100)){
  const allowed=new Set(group);let offset=0,expected=null;
  for(let page=0;page<100;page++){
   const r=await request("/v1/analytics/local-sale/items-clusters/info",{filter:{period,delivery_schema:"FBO",skus:group},limit:100,offset});
   if(!obj(r)||!Array.isArray(r.items))fail("local_items_shape");
   const n=count(r.total);if(n===null||n>10000||expected!==null&&expected!==n)fail("local_total_changed");expected=n;
   if(r.items.length>100||offset+r.items.length>n)fail("local_count_mismatch");
   for(const x of r.items){
    if(!obj(x)||!obj(x.metrics))fail("local_item_shape");
    const sku=id(x.sku),cluster=id(x.macrolocal_cluster_to_id);
    if(sku==="0"||!allowed.has(sku))fail("unexpected_sku");
    const key=sku+":"+cluster;if(keys.has(key))fail("duplicate_local_row");keys.add(key);
    rows.push({sku,cluster,local_data:local(x.metrics.local_data),overpayment:payment(x.metrics.overpayment),recommended_supply:count(x.metrics.recommended_supply)});
    rawRows.push(x);
    if(rows.length>10000)fail("local_row_limit");
   }
   offset+=r.items.length;if(offset===n)break;
   if(!r.items.length||page===99)fail("local_incomplete");
  }
 }
 const result={period,total,requested_skus:skus.length,returned_skus:new Set(rows.map(x=>x.sku)).size,rows,raw_total:rawTotal,raw_rows:rawRows};
 if(new TextEncoder().encode(JSON.stringify(result)).byteLength>4000000)fail("local_size_limit");
 return result;
}
export const cronToken=h=>typeof h==="string"?/^Bearer ([a-f0-9]{64})$/.exec(h)?.[1]??null:null;
