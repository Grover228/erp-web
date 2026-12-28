import test from "node:test";import assert from "node:assert/strict";
import fs from "node:fs";import {normalizeOrder} from "../src/pages/dashboardOrder.ts";
import {readYandexDashboardReport} from "../src/pages/yandexDashboardReport.mjs";
const read=f=>fs.readFileSync(f,"utf8");
test("home has only documents, actual order feeds and label printing; payroll separated",()=>{
 const src=read("src/pages/DashboardPage.tsx"),home=src.slice(src.indexOf("function DashboardHome"),src.indexOf("function PayrollDashboard"));
 assert.match(src,/props.view === "payroll"\) return <PayrollDashboard/);
 for(const id of ["signature","fbs","fbs-returns","yandex-orders","website-orders","print-consumption"])assert.match(home,new RegExp('id:"'+id+'"'));
 for(const id of ["active","labels","overview","staff","recent"])assert.doesNotMatch(home,new RegExp('id:"'+id+'"'));
 assert.doesNotMatch(home,/supabase|loadDashboardData|DashboardActiveOperation|DashboardBatchLabels/);
 assert.match(home,/DashboardFbsTasks/);assert.match(home,/queueOnly/);
 const app=read("src/App.tsx");assert.match(app,/onOpenYandex=\{isAdmin\?/);assert.match(app,/onOpenLabelPrint=\{canViewChestnyZnak\?/);assert.match(app,/dashboardFinishTarget=\{dashboardFinishTarget\}/);
});
test("old per-owner ordering excludes removed ids, includes new Yandex without moving saved surviving ids",()=>{
 assert.deepEqual(normalizeOrder(["active","signature","fbs","staff","website-orders","labels","print-consumption","recent"],["signature","fbs","fbs-returns","yandex-orders","website-orders","print-consumption"]),["signature","fbs","fbs-returns","website-orders","print-consumption","yandex-orders"]);
});
const checkedAt="2026-12-28T10:00:00Z",now=Date.parse(checkedAt);
const order=(id,status)=>({orderId:id,remoteStatus:status,createdAt:checkedAt,updatedAt:checkedAt,lines:[{lineId:"1",offerId:"led-haval",quantity:1}]});
const report=(orders)=>({ok:true,readOnly:true,writes:false,checkedAt,period:{from:"2026-11-29",to:"2026-12-28"},orders});
test("Yandex confirmed read-only report filters terminal statuses, retains unknown for review",()=>{
 assert.deepEqual(readYandexDashboardReport(report(["PENDING","PROCESSING","DELIVERY","DELIVERED","CANCELLED","UNKNOWN"].map((s,i)=>order(String(i),s))),now).orders.map(o=>o.remoteStatus),["PENDING","PROCESSING","UNKNOWN"]);
 assert.deepEqual(readYandexDashboardReport(report([]),now).orders,[]);
});
test("Yandex failed, stale, duplicate or incomplete source never becomes zero",()=>{
 assert.equal(readYandexDashboardReport(null,now),null);
 assert.equal(readYandexDashboardReport(report([]),now+600001),null);
 assert.equal(readYandexDashboardReport({...report([]),writes:true},now),null);
 assert.equal(readYandexDashboardReport(report([order("1","PROCESSING"),order("1","PENDING")]),now),null);
 assert.equal(readYandexDashboardReport(report([{...order("1","PROCESSING"),lines:[]}]),now),null);
});
