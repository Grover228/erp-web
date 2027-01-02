import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {summarizeFbsPickupReturns,pickupCountText} from "../src/pages/fbsPickupReturns.mjs";
import {returnPickupPayload,runReturnPickupNotifications} from "../supabase/functions/erp-push/returnPickupNotifications.mjs";
const now=Date.parse("2026-01-10T12:00:00Z");
const ready={seller_client_id:"shop",return_id:"123",scheme:"FBS",quantity:2,article:"TEST",visual_status_code:"ArrivedAtReturnPlace",status_changed_at:"2026-01-09T12:00:00Z",observed_at:"2026-01-10T11:00:00Z"};
const feed=(rows,total=rows.length,latest_seen=ready.observed_at)=>({rows,total,latest_seen});
test("exact confirmed FBS pickup quantity, no invented deadline",()=>{
 const s=summarizeFbsPickupReturns(feed([ready]),now);assert.equal(s.count,1);assert.equal(s.units,2);assert.equal("estimatedHoldUntil" in s.rows[0],false);
 assert.equal(summarizeFbsPickupReturns(feed([{...ready,status_changed_at:null}]),now).count,1);
});
test("warehouse, received, other schemes and stale rows do not count as ready; unknown not zero",()=>{
 for(const row of [{...ready,scheme:"RFBS"},{...ready,visual_status_code:"ReturnedToOzon"},{...ready,visual_status_code:"ReceivedBySeller"},{...ready,observed_at:"2026-01-10T06:00:00Z"}]){
 const s=summarizeFbsPickupReturns(feed([row]),now);assert.equal(s.knownCount,0);assert.equal(s.count,null);assert(s.unknown);
 }
 assert.equal(pickupCountText(summarizeFbsPickupReturns(null,now)),"—");
 assert.equal(summarizeFbsPickupReturns(feed([],0,null),now).count,null);
 assert.equal(summarizeFbsPickupReturns(feed([],0),now).count,0);
});
test("FBO and FBS pickup ready rows appear together with exact scheme and no fabricated storage deadline",()=>{
 const fbo={...ready,return_id:"1001983976",scheme:"FBO",quantity:1};
 const both=summarizeFbsPickupReturns(feed([ready,fbo]),now);
 assert.equal(both.count,2);assert.equal(both.units,3);
 assert.deepEqual(both.rows.map(r=>r.scheme),["FBS","FBO"]);
 assert.equal(summarizeFbsPickupReturns(feed([fbo],1,null),now).count,null);
 assert.equal(summarizeFbsPickupReturns(feed([fbo]),now).knownCount,1);
 assert.equal(summarizeFbsPickupReturns(feed([{...fbo,observed_at:"2026-01-10T06:00:00Z"}]),now).knownCount,0);
 const ui=fs.readFileSync("src/pages/DashboardFbsPickupReturns.tsx","utf8");
 assert.match(ui,/Возвраты Ozon/);assert.match(ui,/ready=\{summary.knownCount>0\}/);assert.doesNotMatch(ui,/row.scheme==="FBS"/);
 assert.match(ui,/срок бесплатного хранения и получение в Ozon/);
});
test("duplicate and truncated rows never claim full count",()=>{
 assert.equal(pickupCountText(summarizeFbsPickupReturns(feed([ready],10),now)),"≥1");
 assert.equal(pickupCountText(summarizeFbsPickupReturns(feed([ready,ready]),now)),"≥1");
});
const fixture=()=>{
 const event={claim_key:"return:shop:123:1",seller_client_id:"shop",return_id:"123",status_changed_at:ready.status_changed_at};
 const employees=[{auth_user_id:"admin",app_role:"admin",is_active:true},{auth_user_id:"employee",app_role:"employee",is_active:true},{auth_user_id:"null-admin",app_role:"admin",is_active:null},{auth_user_id:"inactive",app_role:"admin",is_active:false},{auth_user_id:"legacy",app_role:"",role:"admin",is_active:true}];
 const devices=[{id:"a",user_id:"admin",enabled:true},{id:"b",user_id:"admin",enabled:true},{id:"c",user_id:"employee",enabled:true},{id:"d",user_id:"null-admin",enabled:true},{id:"e",user_id:"inactive",enabled:true},{id:"f",user_id:"legacy",enabled:true}];
 const claims=new Map();
 const mirror=[ready],receipts=[];
 return {claims,mirror,receipts,db:{
  from(table){let selected=[],filter=[],update=null;return {
   select(){selected=table==="employees"?employees:table==="erp_push_subscriptions"?devices:table==="ozon_returns_mirror"?mirror:table==="ozon_stock_return_receipts"?receipts:[];return this},not(){return this},in(k,values){filter.push(x=>values.includes(x[k]));return this},eq(k,v){filter.push(x=>x[k]===v);return this},gte(k,v){filter.push(x=>Date.parse(x[k])>=Date.parse(v));return this},lte(k,v){filter.push(x=>Date.parse(x[k])<=Date.parse(v));return this},limit(){return this},update(v){update=v;selected=[...claims.values()];return this},
   then(done){const data=selected.filter(x=>filter.every(f=>f(x)));if(update)data.forEach(x=>Object.assign(x,update));done({data,error:null})}
  }},
  async rpc(_,args){const key=args.p_subscription+"|"+event.claim_key;if(claims.has(key))return {data:[],error:null};claims.set(key,{...event,subscription_id:args.p_subscription,state:"claimed"});return {data:[event],error:null}}
 }};
};
test("new event pushed once per admin device even concurrent; private minimal payload",async()=>{
 const f=fixture(),sent=[];const deliver=async(sub,payload)=>{sent.push({id:sub[0].id,payload});return {succeeded:1}};
 await Promise.all([runReturnPickupNotifications(f.db,deliver,now),runReturnPickupNotifications(f.db,deliver,now)]);
 await runReturnPickupNotifications(f.db,deliver,now);
 assert.equal(sent.length,2);assert.deepEqual(new Set(sent.map(x=>x.id)),new Set(["a","b"]));
 assert(sent.every(x=>x.payload.url==="/?erp_screen=ozon&ozon_tab=return-acceptance"&&!x.payload.body.includes("123")));
 assert([...f.claims.values()].every(x=>x.state==="accepted"));
 assert.throws(()=>returnPickupPayload(0));
});
test("recheck suppresses acquired receipt or changed status before push",async()=>{
 const f=fixture();f.receipts.push({return_id:"123",seller_client_id:"shop",scheme:"FBS"});
 const deliver=async()=>{throw Error("must not send")};
 const result=await runReturnPickupNotifications(f.db,deliver,now);
 assert.equal(result.accepted,0);assert.equal(result.failed,0);assert([...f.claims.values()].every(x=>x.state==="skipped"));
});
test("uncertain delivery never blindly retried",async()=>{
 const f=fixture();let count=0;const deliver=async()=>{count++;throw Error("uncertain")};
 await runReturnPickupNotifications(f.db,deliver,now);await runReturnPickupNotifications(f.db,deliver,now);
 assert.equal(count,2);assert([...f.claims.values()].every(x=>x.state==="failed"));
});
test("reviewed SQL is opt-in, admin gated, receipt-aware, durable and no stock/mirror writes",()=>{
 const up=fs.readFileSync("docs/return-pickup-push/01-reviewed-schema.sql","utf8"),activation=fs.readFileSync("docs/return-pickup-push/02-reviewed-activation.sql","utf8"),edge=fs.readFileSync("supabase/functions/erp-push/index.ts","utf8");
 assert.match(up,/primary key\(claim_key,subscription_id\)/);assert.match(up,/enable row level security/);assert.match(up,/auth\.uid\(\)/);assert.doesNotMatch(up,/is_active is distinct from false/i);assert.equal((up.match(/e\.is_active is true and e\.app_role='admin'/g)||[]).length,3);
 assert.match(up,/m\.visual_status_code='ArrivedAtReturnPlace'/);assert.match(up,/not exists\(select 1 from public.ozon_stock_return_receipts/);
 assert.doesNotMatch(up,/\b(?:update|insert into|delete from) public\.(ozon_returns_mirror|ozon_stock_return_receipts)\b/i);
 assert.match(activation,/\*\/2 \* \* \* \*/);assert.match(edge,/RETURN_PICKUP_RELEASE_ENABLED = false/);
});

test("new ready-returns block appears after saved FBS block and preserves other order",async()=>{
 const {normalizeOrder}=await import("../src/pages/dashboardOrder.ts");
 const saved=["signature","fbs","active","overview"];
 assert.deepEqual(normalizeOrder(saved,["signature","fbs","fbs-returns","active","overview"]),["signature","fbs","fbs-returns","active","overview"]);
 assert.deepEqual(normalizeOrder(["fbs","signature","overview","active"],["signature","fbs","fbs-returns","active","overview"]),["fbs","fbs-returns","signature","overview","active"]);
});
