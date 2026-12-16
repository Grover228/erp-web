import test from "node:test";
import assert from "node:assert/strict";
import { catalogSkus, collectStock, normalizeStock, moscowDay, batches } from "./logic.mjs";

const product=(id,sku,has=false)=>({product_id:id,sku,has_fbo_stocks:has});
const detail=(id,sku,source="SDS")=>({id,sku,sources:[{source,sku}]});
function fixture({stockRows=[{sku:11,warehouse_id:51,available_stock_count:7}], known=true, missingInfo=false, duplicate=false}={}) {
  return async(path,payload)=>{
    if(path==="/v3/product/list") return {result:{items:payload.filter.visibility==="ALL"?[product(1,11,known),product(2,22)]:[product(3,33)],total_items:payload.filter.visibility==="ALL"?2:1,last_id:""}};
    if(path==="/v3/product/info/list") return {items:missingInfo?[]:[detail(1,11),detail(2,22,"FBS"),detail(3,33,"FBO")]};
    assert.equal(path,"/v1/analytics/stocks");
    assert.deepEqual(payload.skus,["11","33"]);
    return {items:duplicate?[stockRows[0],stockRows[0]]:stockRows};
  };
}
function store(countOverride) {
  let rows=[],lastProgress;
  return {progress:async(_id,v)=>{lastProgress=v},insertRows:async v=>rows.push(...v),countRows:async()=>countOverride??rows.length,get rows(){return rows},get lastProgress(){return lastProgress}};
}
test("live catalogue includes archive and excludes FBS-only sources",async()=>{
  const c=await catalogSkus(fixture()); assert.deepEqual(c.skus,["11","33"]);assert.equal(c.noFboSku,1);assert.equal(c.catalogProducts,3);
});
test("complete batch persists nullable measures and missing SKU coverage",async()=>{
  const db=store();const s=await collectStock(fixture(),db,"run");
  assert.equal(s.requested_skus,2);assert.equal(s.returned_skus,1);assert.equal(s.row_count,1);assert.equal(s.completed_batches,1);
  assert.equal(db.rows[0].available_stock_count,7);assert.equal(db.rows[0].valid_stock_count,null);
  assert.equal(db.rows[0].raw_item.sku,11);
});
test("missing known FBO stock rejects snapshot",async()=>assert.rejects(collectStock(fixture({stockRows:[]}),store(),"run"),/known_fbo_stock_missing/));
test("duplicate warehouse keys are rejected",async()=>assert.rejects(collectStock(fixture({duplicate:true}),store(),"run"),/duplicate_stock_row/));
test("stored row count must reconcile",async()=>assert.rejects(collectStock(fixture(),store(0),"run"),/stored_count_mismatch/));
test("missing product info rejects catalogue",async()=>assert.rejects(catalogSkus(fixture({missingInfo:true})),/product_info_incomplete/));
test("invalid IDs and negative quantities fail rather than becoming zero",()=>{
  for(const item of [{sku:11,warehouse_id:0},{sku:12,warehouse_id:5},{sku:11,warehouse_id:5,available_stock_count:-1},{sku:11,warehouse_id:Number.MAX_SAFE_INTEGER+1}])assert.throws(()=>normalizeStock(item,"run",new Set(["11"])));
});
test("catalogue pagination with repeated cursor fails",async()=>{
  let i=0;await assert.rejects(catalogSkus(async()=>({result:{items:[product(++i,10+i)],last_id:"same",total_items:100}})),/catalog_cursor_loop/);
});
test("100 SKU maximum and Moscow day boundary",()=>{
  assert.deepEqual(batches(Array.from({length:106},(_,i)=>i),100).map(x=>x.length),[100,6]);
  assert.equal(moscowDay(new Date("2026-12-16T21:05:00Z")),"2026-12-17");
});
test("upstream failure does not produce a complete result",async()=>{
  const f=fixture();await assert.rejects(collectStock(async(p,b)=>{if(p==="/v1/analytics/stocks")throw Error("upstream");return f(p,b)},store(),"run"),/upstream/);
});
