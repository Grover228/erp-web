import test from "node:test";
import assert from "node:assert/strict";
import { StockError, catalogSkus, collectStock, normalizeStock, moscowDay, batches, createRateLimitedFetch, authorizeScheduled, collectCurrent } from "./logic.mjs";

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

function retryFixture(statuses, budget=85000) {
  let t=0; const calls=[], waits=[];
  const request=createRateLimitedFetch(async(path,payload,timeout)=>{
    calls.push({path,payload,timeout,t});
    const [status,header]=statuses.shift()??[200];
    return new Response(null,{status,headers:header===undefined?{}:{"Retry-After":header}});
  },{deadline:budget,now:()=>t,sleep:async ms=>{waits.push(ms);t+=ms}});
  return {request,calls,waits};
}
test("429 retry respects Retry-After and keeps identical request",async()=>{
  const f=retryFixture([[429,"8"],[200]]);
  const body={skus:["11"]};
  assert.equal((await f.request("/v1/analytics/stocks",body)).status,200);
  assert.deepEqual(f.waits,[8000]);assert.equal(f.calls.length,2);assert.deepEqual(f.calls[1].payload,body);
});
test("missing Retry-After uses bounded backoff; persistent 429 stops",async()=>{
  const f=retryFixture([[429],[429],[429],[200]]);
  assert.equal((await f.request("/v1/analytics/stocks",{})).status,429);
  assert.deepEqual(f.waits,[5000,15000]);assert.equal(f.calls.length,3);
});
test("do not retry before a Retry-After exceeding remaining deadline",async()=>{
  const f=retryFixture([[429,"120"],[200]],30000);
  assert.equal((await f.request("/v1/analytics/stocks",{})).status,429);
  assert.equal(f.calls.length,1);assert.deepEqual(f.waits,[]);
});
test("do not retry authorization errors, pace consecutive warehouse batches",async()=>{
  const f=retryFixture([[403],[200],[200]]);
  assert.equal((await f.request("/v3/product/list",{})).status,403);
  assert.equal(f.calls.length,1);
  await f.request("/v1/analytics/stocks",{skus:["11"]});
  await f.request("/v1/analytics/stocks",{skus:["22"]});
  assert.deepEqual(f.waits,[2000]);assert.equal(f.calls.length,3);
});

test("signed nonzero warehouse int64 IDs are preserved without merging or abs()",()=>{
  const a=normalizeStock({sku:11,warehouse_id:-51,available_stock_count:7},"run",new Set(["11"]));
  const b=normalizeStock({sku:11,warehouse_id:51,available_stock_count:3},"run",new Set(["11"]));
  assert.equal(a.warehouse_id,"-51");assert.equal(a.raw_item.warehouse_id,-51);assert.notEqual(a.warehouse_id,b.warehouse_id);
  assert.equal(normalizeStock({sku:11,warehouse_id:"-9223372036854775808"},"run",new Set(["11"])).warehouse_id,"-9223372036854775808");
});
test("warehouse IDs outside int64 and unknown/malformed identifiers remain invalid; errors identify the field",()=>{
  const valid={sku:11,warehouse_id:51};
  for (const [extra,code] of [[{warehouse_id:0},"stock_warehouse_id_zero"],[{warehouse_id:null},"stock_warehouse_id_missing"],[{warehouse_id:"9223372036854775808"},"stock_warehouse_id_format"],[{warehouse_id:Number.MAX_SAFE_INTEGER+1},"stock_warehouse_id_unsafe_number"],[{sku:-11},"stock_sku_negative"],[{cluster_id:-1},"stock_cluster_id_negative"],[{macrolocal_cluster_id:"bad"},"stock_macrolocal_cluster_id_format"]]) {
    assert.throws(()=>normalizeStock({...valid,...extra},"run",new Set(["11"])),new RegExp(code));
  }
});
test("signed warehouse rows remain distinct during collection",async()=>{
  const db=store(), f=fixture({stockRows:[{sku:11,warehouse_id:-51,available_stock_count:7},{sku:11,warehouse_id:51,available_stock_count:3}]});
  const result=await collectStock(f,db,"run");
  assert.equal(result.row_count,2);assert.equal(result.returned_skus,1);
  assert.deepEqual(db.rows.map(r=>r.warehouse_id),["-51","51"]);
});

test("transient Ozon 500/502/503/504 retries preserve request and honor Retry-After",async()=>{
  for (const status of [500,502,503,504]) {
    const f=retryFixture([[status,"6"],[200]]);
    const body={skus:["11","22"]};
    assert.equal((await f.request("/v1/analytics/stocks",body)).status,200);
    assert.deepEqual(f.waits,[6000]);
    assert.equal(f.calls.length,2);assert.deepEqual(f.calls[1].payload,body);
  }
});
test("persistent 500 returns failure after three attempts; 400/401/404 not retried",async()=>{
  const f=retryFixture([[500],[500],[500],[200]]);
  assert.equal((await f.request("/v1/analytics/stocks",{})).status,500);
  assert.deepEqual(f.waits,[5000,15000]);assert.equal(f.calls.length,3);
  for(const status of [400,401,404]) {
    const g=retryFixture([[status],[200]]);
    assert.equal((await g.request("/v1/analytics/stocks",{})).status,status);
    assert.equal(g.calls.length,1);
  }
});
test("bounded transport retry succeeds without changing request",async()=>{
  let now=0,calls=0;const payload={skus:["11"]};
  const request=createRateLimitedFetch(async(path,body)=>{
    assert.equal(path,"/v1/analytics/stocks");assert.deepEqual(body,payload);
    if(++calls===1)throw new StockError("ozon_transport_failed");
    return new Response(null,{status:200});
  },{deadline:85000,now:()=>now,sleep:async ms=>{now+=ms}});
  assert.equal((await request("/v1/analytics/stocks",payload)).status,200);
  assert.equal(calls,2);assert.equal(now,5000);
});
test("second batch 500 recovery saves first batch exactly once and completes",async()=>{
  const products=Array.from({length:120},(_,i)=>product(i+1,1000+i,true));
  let now=0,secondCalls=0;const stockCalls=[];
  const request=createRateLimitedFetch(async(path,body)=>{
    if(path==="/v3/product/list")return Response.json({result:{items:body.filter.visibility==="ALL"?products:[],total_items:body.filter.visibility==="ALL"?120:0,last_id:""}});
    if(path==="/v3/product/info/list")return Response.json({items:body.product_id.map(id=>detail(Number(id),999+Number(id),"FBO"))});
    stockCalls.push(body.skus.length);
    if(body.skus.length===20&&++secondCalls===1)return new Response(null,{status:500});
    return Response.json({items:body.skus.map(sku=>({sku,warehouse_id:51,available_stock_count:1}))});
  },{deadline:85000,now:()=>now,sleep:async ms=>{now+=ms}});
  const db=store();
  const result=await collectStock(async(path,payload)=>{
    const response=await request(path,payload);
    if(!response.ok)throw new StockError("ozon_http_"+response.status);
    return response.json();
  },db,"run");
  assert.deepEqual(stockCalls,[100,20,20]);assert.equal(result.completed_batches,2);
  assert.equal(result.returned_skus,120);assert.equal(result.row_count,120);
  assert.equal(db.rows.length,120);
  assert.equal(new Set(db.rows.map(x=>x.sku+":"+x.warehouse_id)).size,120);
});

test("scheduled endpoint accepts only its dedicated token and exact collect action",async()=>{
  const token="a".repeat(64);let calls=0;
  const check=async candidate=>{calls++;return candidate===token};
  for(const header of [null,"Bearer user.jwt.token","Bearer "+token+"x","Bearer "+token.toUpperCase()])assert.equal(await authorizeScheduled(header,{action:"collect"},check),401);
  assert.equal(calls,0);
  assert.equal(await authorizeScheduled("Bearer "+"b".repeat(64),{action:"collect"},check),401);
  for(const body of [null,{action:"status"},{action:"collect",seller:"other"}])assert.equal(await authorizeScheduled("Bearer "+token,body,check),400);
  assert.equal(await authorizeScheduled("Bearer "+token,{action:"collect"},check),200);
});
test("scheduled authorization fails closed when credential check is unavailable",async()=>{
  await assert.rejects(authorizeScheduled("Bearer "+"a".repeat(64),{action:"collect"},async()=>{throw new StockError("cron_auth_unavailable")}),/cron_auth_unavailable/);
});

test("scheduled refresh is authorized but arbitrary actions are not",async()=>{
  const token="a".repeat(64);
  assert.equal(await authorizeScheduled("Bearer "+token,{action:"refresh"},async()=>true),200);
  assert.equal(await authorizeScheduled("Bearer "+token,{action:"refresh",sku:"11"},async()=>true),400);
});
test("current cache uses strict full collection, preserves pickup ids and unknown values",async()=>{
  const result=await collectCurrent(fixture({stockRows:[{sku:11,warehouse_id:51,available_stock_count:7},{sku:11,warehouse_id:-51,available_stock_count:2},{sku:33,warehouse_id:52}]}),"lease");
  assert.equal(result.rows.length,3);assert.equal(result.summary.available,9);
  assert.equal(result.summary.pickup_available,2);assert.equal(result.summary.unknown_available_rows,1);
  assert.equal(result.summary.locations,3);assert.equal(result.summary.requested_skus,2);
  assert.equal(result.summary.products.find(x=>x.sku==="33").unknown,1);
  assert.ok(!("run_id" in result.rows[0]));
});
test("current cache does not publish a partial or duplicate response",async()=>{
  await assert.rejects(collectCurrent(fixture({stockRows:[]}),"lease"),/known_fbo_stock_missing/);
  await assert.rejects(collectCurrent(fixture({duplicate:true}),"lease"),/duplicate_stock_row/);
});
