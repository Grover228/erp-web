import assert from 'node:assert/strict';
import {test} from 'node:test';
import {autoPublish} from './auto.mjs';
const wh='1020005000144499', now=Date.now(), article='sal-001';
function fixture(opts={}){
 const calls={read:0,writes:[],finish:[],claims:[]};
 const row={id:'row',article,sku:'6693390039',reason:'candidate',remote_free:10,local_free:15};
 const input={
  seller:'2755428',warehouse:wh,now:()=>now,promotionGate:async()=>({ok:!opts.promoBlocked,reason:"promotion_readback_unconfirmed"}),
  read:async()=>{calls.read++;const n=calls.read>=3?15:(calls.read===2&&opts.remoteChanged?9:10);return {complete:true,warehouse:{id:wh,isRfbs:false},stocks:[{article,sku:row.sku,present:n,free:n,reserved:0}],fetchedAt:new Date(now).toISOString()};},
  send:async(path,body)=>{calls.writes.push([path,body]);if(opts.timeout)throw Error('timeout');return {result:[{warehouse_id:Number(wh),offer_id:article,updated:true,errors:[]}]};},
  db:{control:async()=>({enabled:!opts.disabled,enabled_at:new Date(now).toISOString()}),
  preview:async()=>({runId:'run',counts:{candidate:1}}),
  candidates:async()=>[{...row,...opts.row}],
  blocked:async()=>opts.blocked?[article]:[],
  isNewTransfer:async()=>!(opts.old||opts.row?.reason==='reserve_review'),
  claim:async(id,fresh)=>{calls.claims.push([id,fresh]);return opts.claimBlocked?{status:'blocked',reason:'local_changed'}:{id:'attempt',warehouseId:wh,sku:row.sku,target:15,article};},
  finish:async(...args)=>calls.finish.push(args)}
 };
 return [input,calls];
}
test('sends one target after independent read and confirms reverse read',async()=>{
 const [x,c]=fixture();const r=await autoPublish(x);assert.equal(r.status,'verified');assert.equal(c.read,3);
 assert.deepEqual(c.writes,[['/v2/products/stocks',{stocks:[{warehouse_id:Number(wh),offer_id:article,stock:15}]}]]);
 assert.deepEqual(c.finish,[['attempt','verified','readback_matches']]);
});
for(const [opts,status] of [[{disabled:true},'disabled'],[{old:true},'nothing_to_publish'],[{blocked:true},'nothing_to_publish'],[{row:{local_free:0}},'nothing_to_publish'],[{row:{reason:'reserve_review'}},'nothing_to_publish'],[{remoteChanged:true},'remote_changed'],[{claimBlocked:true},'claim_blocked']]){
 test(JSON.stringify(opts)+' cannot send',async()=>{const [x,c]=fixture(opts);assert.equal((await autoPublish(x)).status,status);assert.equal(c.writes.length,0);});
}
test('indeterminate write is recorded once and never retried here',async()=>{
 const [x,c]=fixture({timeout:true});assert.equal((await autoPublish(x)).status,'uncertain');assert.equal(c.writes.length,1);
 assert.deepEqual(c.finish,[['attempt','uncertain','transport_unknown']]);
});

test("blocked promotion never claims or publishes",async()=>{const [x,c]=fixture({promoBlocked:true});assert.equal((await autoPublish(x)).status,"promotion_opt_out_unconfirmed");assert.equal(c.claims.length,0);assert.equal(c.writes.length,0);});
