import test from "node:test";
import assert from "node:assert/strict";
import {catalogFbs,explicitStock} from "./explicit-stock.mjs";
const job={id:"1",warehouse:"1020005000144499",article:"sal-005",sku:"6735909597",external_product_id:7425879013,expected_erp_free:5};
function deps({before=5,after=0,remoteReserve=0,local=true,slot=true,throwSend=false,promoBlocked=false}={}){
 let reads=0;const writes=[],ends=[];
 const d={read:async()=>{const q=reads++?after:before;return {complete:true,warehouse:{id:job.warehouse,isRfbs:false},stocks:q===null?[]:[{article:job.article,sku:job.sku,present:q,free:q,reserved:remoteReserve}]}},
 aggregate:async()=>after===null?null:{free:0,present:0,reserve:0},allow:async()=>local,claim:async()=>slot,promotionGate:async()=>({ok:!promoBlocked,reason:"promotion_readback_unconfirmed"}),
 send:async(path,body)=>{writes.push([path,body]);if(throwSend)throw Error();return {result:[{offer_id:job.article,warehouse_id:Number(job.warehouse),updated:true,errors:[]}]}},
 finish:async(j,s,e,p)=>ends.push([s,e,p])};return {d,writes,ends};
}
test("pause issues one scoped zero, verifies readback",async()=>{const t=deps();assert.equal(await explicitStock({...job,target:0},t.d),"verified");assert.deepEqual(t.writes,[["/v2/products/stocks",{stocks:[{warehouse_id:Number(job.warehouse),offer_id:job.article,stock:0}]}]]);});
test("explicit first publication requires confirmed remote zero and reads five",async()=>{const t=deps({before:null,after:5});assert.equal(await explicitStock({...job,target:5},t.d),"verified");assert.equal(t.writes[0][1].stocks[0].stock,5);});
test("unknown, reserves, different balance or existing claim never write",async()=>{for(const opts of [{before:null,after:null},{remoteReserve:1},{before:4},{local:false},{slot:false}]){const t=deps(opts);await explicitStock({...job,target:0},t.d);assert.equal(t.writes.length,0);}});
test("ambiguous write is recorded without retry",async()=>{const t=deps({throwSend:true});assert.equal(await explicitStock({...job,target:0},t.d),"uncertain");assert.equal(t.writes.length,1);});
test("catalog needs explicit FBS row with matching SKU",()=>{const x={offer_id:job.article,product_id:job.external_product_id,stocks:[{type:"fbs",sku:job.sku,present:0,reserved:0}]};assert.deepEqual(catalogFbs(x,job),{present:0,reserve:0,free:0});assert.equal(catalogFbs({...x,stocks:[]},job),null);});

test("blocked promotion prevents positive but never blocks zero",async()=>{const t=deps({before:null,after:5,promoBlocked:true});assert.equal(await explicitStock({...job,target:5},t.d),"blocked");assert.equal(t.writes.length,0);const z=deps({promoBlocked:true});assert.equal(await explicitStock({...job,target:0},z.d),"verified");assert.equal(z.writes.length,1);});
