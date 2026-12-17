import test from "node:test";
import assert from "node:assert/strict";
import {dispatchClaim} from "./publication.mjs";
const claim={id:"attempt",warehouseId:"123",article:"a",sku:"1",target:7};
const success={result:[{offer_id:"a",warehouse_id:123,updated:true,errors:[]}]};
const remote={complete:true,warehouse:{id:"123"},stocks:[{article:"a",sku:"1",free:7,reserved:0}]};
test("one write, verified only by matching readback",async()=>{let n=0,finish;const r=await dispatchClaim(claim,async(path,p)=>{n++;assert.equal(path,"/v2/products/stocks");assert.equal(p.stocks[0].stock,7);return success},async()=>remote,async(...v)=>{finish=v});assert.equal(n,1);assert.equal(r.state,"verified");assert.deepEqual(finish,["attempt","verified","readback_matches"]);});
test("timeout or mismatch is uncertain, never retried",async()=>{for(const send of [async()=>{throw Error("timeout")},async()=>success,async()=>({result:[]})]){let n=0;const r=await dispatchClaim(claim,async()=>{n++;return send()},async()=>({...remote,stocks:[{...remote.stocks[0],free:6}]}),async()=>{});assert.equal(n,1);assert.equal(r.state,"uncertain")}});
test("zero cannot dispatch",async()=>{await assert.rejects(dispatchClaim({...claim,target:0},async()=>{throw Error("unexpected")},async()=>remote,async()=>{}),/invalid_claim/)});
