import test from "node:test";
import assert from "node:assert/strict";
import {inspectImportLink} from "./import-link.mjs";
const job={task_id:6302660781,offer_id:"sal-005",barcode:"2042288000660"};
const status={offer_id:job.offer_id,product_id:7425879013,status:"imported"};
const item={offer_id:job.offer_id,id:7425879013,barcodes:[job.barcode],sources:[{sku:6735909597}]};
const check=(catalog=item,record=status)=>inspectImportLink(job,async(path,payload)=>{
 if(path==="/v1/product/import/info"){assert.deepEqual(payload,{task_id:job.task_id});return {result:{items:[record]}};}
 assert.equal(path,"/v3/product/info/list");assert.deepEqual(payload,{offer_id:[job.offer_id]});
 return {items:Array.isArray(catalog)?catalog:[catalog]};
});
test("import evidence and exact code resolve the provider SKU",async()=>{
 assert.deepEqual(await check(),{state:"ready",product:"7425879013",skus:["6735909597"]});
});
test("never binds before import or before SKU exists",async()=>{
 assert.deepEqual(await check(item,{...status,status:"pending"}),{state:"pending",detail:"waiting_for_import"});
 assert.deepEqual(await check({...item,sources:[]}),{state:"pending",detail:"waiting_for_sku"});
});
test("ambiguous or mismatched provider product stops for review",async()=>{
 for(const [row,reason] of [[[item,item],"duplicate_catalog_offer"],[{...item,id:1},"product_mismatch"],[{...item,offer_id:"sal-001"},"offer_mismatch"],[{...item,barcodes:["wrong"]},"barcode_mismatch"]]){
  assert.deepEqual(await check(row),{state:"review",detail:reason});
 }
});
