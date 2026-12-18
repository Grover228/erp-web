import test from "node:test";
import assert from "node:assert/strict";
import {describeFbsReserve} from "./ozonFbsReserveDiagnostics.mjs";

const now = Date.parse("2026-12-18T14:20:00Z");
const time = "2026-12-18T14:12:00Z";
const pilot = {state:"selected",posting_number:"pilot-order"};
const order = {scheme:"FBS",posting_number:"pilot-order",status:"awaiting_deliver",
  products:[{offer_id:"a",sku:"1",quantity:1}]};
const status = {states:[{scheme:"FBS",status:"completed",refreshed_at:time}],recent:[order]};
const row = {article:"a",sku:"1",remote_free:18,remote_reserved:0,local_free:19,local_reserved:0};
const snapshot = (changing = {}) => ({latest:{fetched_at:time},rows:[{...row,...changing}]});
const diagnose = (changes = {}) => describeFbsReserve(changes.p ?? pilot,changes.o ?? status,changes.s ?? snapshot(),now);

test("lower Ozon availability without reserve is waiting, not evidence to post",()=>{
 const d=diagnose();
 assert.equal(d.kind,"awaiting");assert.equal(d.lines[0].ozonReserve,0);assert.match(d.next,/резерв не создаётся/);
});
test("zero reserve does not hide other balance discrepancies",()=>{
 assert.equal(diagnose({s:snapshot({remote_free:16})}).kind,"mismatch");
});
test("fresh order and stock snapshots are both required",()=>{
 assert.equal(diagnose({s:{...snapshot(),latest:{fetched_at:"2026-12-18T13:59:00Z"}}}).kind,"stale");
 assert.equal(diagnose({o:{...status,states:[{...status.states[0],status:"failed"}]}}).kind,"stale");
});
test("only the matching FBS order and exact SKU rows qualify",()=>{
 assert.equal(diagnose({o:{...status,recent:[{...order,scheme:"FBO"}]}}).kind,"missing");
 assert.equal(diagnose({s:{...snapshot(),rows:[row,{...row}]}}).kind,"missing");
 assert.equal(diagnose({s:snapshot({sku:"2"})}).kind,"missing");
 assert.equal(diagnose({s:snapshot({remote_reserved:null})}).kind,"missing");
});
test("Ozon reserve amount and projected available quantity must both match",()=>{
 assert.equal(diagnose({s:snapshot({remote_reserved:"1"})}).kind,"matched");
 assert.equal(diagnose({s:snapshot({remote_reserved:1,remote_free:19})}).kind,"mismatch");
 assert.equal(diagnose({s:snapshot({remote_reserved:2})}).kind,"mismatch");
});
test("matching numbers never clear an existing hard block",()=>{
 let r=diagnose({p:{...pilot,state:"blocked",last_result:"pilot_other_open_order"},s:snapshot({remote_reserved:1})});
 assert.equal(r.kind,"blocked");
 assert.match(r.summary,/другое незавершённое отправление/);
 r=diagnose({p:{...pilot,state:"blocked",last_result:"pilot_remote_balance_mismatch"},s:snapshot({remote_reserved:1})});
 assert.match(r.next,/не снимает блокировку/);
});
test("reserved, cancelled and debited are distinguishable",()=>{
 assert.equal(diagnose({p:{...pilot,state:"reserved"}}).kind,"reserved");
 assert.match(diagnose({p:{...pilot,state:"completed",last_result:"release"}}).summary,/без списания/);
 assert.match(diagnose({p:{...pilot,state:"completed",last_result:"debit"}}).summary,/списан/);
});
