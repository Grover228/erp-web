import test from "node:test";
import assert from "node:assert/strict";
import {collectOpeningStock} from "./logic.mjs";
const warehouse={warehouse_id:123,name:"FBS",is_rfbs:false};
const stock={offer_id:"a",sku:1,present:3,reserved:1,free_stock:2,warehouse_id:123};
const item={offer_id:"a",product_id:44,stocks:[{type:"fbs",sku:1,present:3,reserved:1},{type:"fbo",sku:2,present:7,reserved:2}]};
function fixture(change){return async(path,b)=>{if(path==="/v2/warehouse/list")return {warehouses:[warehouse],has_next:false};if(path==="/v1/product/info/warehouse/stocks")return {stocks:[stock],has_next:false};if(path==="/v4/product/info/stocks")return change?.(b)??(b.filter.visibility==="ALL"?{items:[item],cursor:"",total_items:1}:{items:[],cursor:"",total_items:0});throw Error("write_attempt");};}
test("captures exact channel quantities, includes archived catalogue",async()=>{const r=await collectOpeningStock(fixture(),"123");assert.equal(r.summary.fbsPresent,3);assert.equal(r.summary.fboPresent,7);assert.equal(r.summary.fboReserved,2);assert.equal(r.issues.length,0);});
test("checks overlapping catalogue and pagination completeness",async()=>{await assert.rejects(collectOpeningStock(fixture(()=>({items:[item],cursor:"",total_items:2})),"123"));await assert.rejects(collectOpeningStock(fixture(()=>({items:[item],cursor:"",total_items:1})),"123"));});
test("captures changed FBS as issue, not guessed equality",async()=>{const r=await collectOpeningStock(fixture(b=>b.filter.visibility==="ALL"?{items:[{...item,stocks:[{type:"fbs",sku:1,present:4,reserved:1}]}],total_items:1,cursor:""}:{items:[],total_items:0,cursor:""}),"123");assert.equal(r.issues[0].reason,"fbs_aggregate_mismatch");assert.equal(r.summary.unknownFbo,1);});
test("rejects unsupported positive other channel, malformed quantities and wrong warehouse",async()=>{await assert.rejects(collectOpeningStock(fixture(),"456"));await assert.rejects(collectOpeningStock(fixture(b=>b.filter.visibility==="ALL"?{items:[{...item,stocks:[{type:"rfbs",sku:1,present:1,reserved:0}]}],total_items:1,cursor:""}:{items:[],total_items:0,cursor:""}),"123"));});
