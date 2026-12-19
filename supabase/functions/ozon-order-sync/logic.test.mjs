import test from "node:test";
import assert from "node:assert/strict";
import {collectOrders,normalizePosting,pushPayload,isCronToken} from "./logic.mjs";
const posting=(n,status="awaiting_packaging")=>({posting_number:n,status,in_process_at:"2026-12-16T12:00:00Z",products:[{sku:11,offer_id:"bini-black-52",quantity:2,customer:"not retained"}],customer:{name:"private"}});
test("both current endpoints page completely and strip buyer information",async()=>{
 for(const scheme of ["FBS","FBO"]){
  const calls=[];
  const rows=await collectOrders(async(path,b)=>{calls.push([path,b]);return b.cursor?{postings:[posting("1-2-2")],has_next:false}:{postings:[posting("1-2-1")],has_next:true,cursor:"next"}},scheme,new Date("2026-12-16T15:00:00Z"));
  assert.equal(rows.length,2);assert.equal(calls[0][0],scheme==="FBS"?"/v4/posting/fbs/list":"/v3/posting/fbo/list");
  assert.equal(calls[1][1].cursor,"next");assert.ok(!("customer" in rows[0]));assert.ok(!("customer" in rows[0].products[0]));
 }
});
test("bad shape, missing cursor, duplicates and unsafe IDs fail",async()=>{
 for(const page of [{postings:[]},{postings:[posting("1")],has_next:true},{postings:[posting("1"),posting("1")],has_next:false}])await assert.rejects(collectOrders(async()=>page,"FBS"));
 assert.throws(()=>normalizePosting({...posting("1"),products:[{sku:Number.MAX_SAFE_INTEGER+1,quantity:1}]}));
});
test("notification stable tag and correct order route, no buyer data",()=>{
 const p=pushPayload(normalizePosting(posting("1-2-1")));
 assert.equal(p.tag,"ozon-fbs-1-2-1");assert.equal(p.renotify,false);assert.match(p.body,/2 шт/);assert.match(p.url,/ozon_tab=fbs/);assert.ok(!p.body.includes("private"));
});
test("cron token strict",()=>{assert.equal(isCronToken("Bearer "+"a".repeat(64)),"a".repeat(64));assert.equal(isCronToken("Bearer user.jwt.token"),null);assert.equal(isCronToken(null),null);});

test("preserves canonical order numbers separately from posting, no guessing",()=>{
 const r=normalizePosting({...posting("0123-0102-1"),order_id:"12345678901234567890",order_number:"0123-0102"});
 assert.equal(r.posting_number,"0123-0102-1");
 assert.equal(r.ozon_order_number,"0123-0102");
 assert.equal(r.ozon_order_id,"12345678901234567890");
 const missing=normalizePosting({...posting("0123-0102-1"),order_id:Number.MAX_SAFE_INTEGER+10});
 assert.equal(missing.ozon_order_number,null);
 assert.equal(missing.ozon_order_id,null);
});
