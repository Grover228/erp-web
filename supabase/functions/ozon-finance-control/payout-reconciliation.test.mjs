import "../../../src/lib/ozon-bank-statement.test.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { reconcilePayouts } from "./payout-reconciliation.mjs";
const t=(from,to,amount,refs=[])=>({period:{begin:from,end:to},invoice_transfer:amount,invoice_references:refs,payments:[{payment:-999999}]});
const b=(id,operation_date,amount,over={})=>({id,operation_date,amount,account_id:"business",type:"income",marketplace:"ozon",...over});
const run=(cashFlowDetails,bankRows)=>reconcilePayouts({cashFlowDetails,bankRows,accountId:"business",asOf:"2026-12-17"});
test("Weekly report fixture: 4 candidates, 1 unobserved; payment/net are not extra transfers",()=>{
 const r=run([t("2026-11-02","2026-11-08",15111.91),t("2026-11-09","2026-11-15",14444.71),t("2026-11-16","2026-11-22",12555.68),t("2026-11-23","2026-11-29",4222.42),t("2026-11-30","2026-11-30",6111.47)],
 [b("a","2026-11-25",15111.91),b("b","2026-12-02",14444.71),b("c","2026-12-09",12555.68),b("d","2026-12-16",4222.42)]);
 assert.deepEqual(r.totals,{amount_candidate:4633472,not_seen_in_bank:611147});
 assert.deepEqual(r.rows.map(x=>x.bank_id),["a","b","c","d",null]);
});
test("a corroborating invoice reference confirms; a different one never matches",()=>{
 const a=t("2026-11-23","2026-11-29",4222.42,["87654321"]);
 assert.equal(run([a],[b("a","2026-12-16",4222.42,{invoice_references:["87654321"]})]).rows[0].status,"confirmed_reference");
 assert.equal(run([a],[b("a","2026-12-16",4222.42,{invoice_references:["87654322"]})]).rows[0].status,"not_seen_in_bank");
});
test("cannot count a deposit twice, or guess among duplicate amounts",()=>{
 const a=t("2026-11-16","2026-11-22",500), c=t("2026-11-23","2026-11-29",500);
 const x=b("a","2026-12-16",500),y=b("b","2026-12-15",500);
 assert.deepEqual(run([a,c],[x]).rows.map(r=>r.status),["ambiguous","ambiguous"]);
 assert.equal(run([a],[x,y]).rows[0].status,"ambiguous");
});
test("personal transfers, wrong marketplace, future bank dates and expenses are ignored",()=>{
 const a=t("2026-11-23","2026-11-29",100);
 assert.equal(run([a],[b("w","2026-12-16",100,{account_id:"personal"}),b("x","2026-12-16",100,{marketplace:"other"}),b("y","2026-12-16",100,{type:"expense"}),b("z","2026-12-18",100)]).rows[0].status,"not_seen_in_bank");
});
test("same snapshot row collapses; a conflict or double bank ID fails closed",()=>{
 const a=t("2026-11-23","2026-11-29",100);
 assert.equal(run([a,a],[]).rows.length,1);
 assert.throws(()=>run([a,{...a,invoice_transfer:200}],[]),/conflicting_transfer_period/);
 assert.throws(()=>run([a],[b("x","2026-12-16",100),b("x","2026-12-16",100)]),/bank_row_id/);
});
