import test from "node:test";import assert from "node:assert/strict";import fs from "node:fs";
import {readMarkedTask,classifyReadOnlyStatus,aggregateScanTasks,saveObservation} from "./marking-task.mjs";
import {classifyMarkedMono,classifyScanResult} from "./marking.mjs";
import {pushPayload} from "../ozon-order-sync/logic.mjs";
import {signatureReminderPayload,shouldSendSignatureReminder} from "../erp-push/chz-signature-reminder.mjs";
const number="111-222-1",sku="777",gtin="04600000000000",mark="01"+gtin+"21"+"Abc1234567890"+"\x1d91ABCD\x1d92test";
const posting={posting_number:number,status:"awaiting_deliver",products:[{sku:777,quantity:1,offer_id:"hat"}],requirements:{products_requiring_mandatory_mark:[777]},delivery_method:{warehouse_id:123}},settings={processing_postings:{fbs_auto_ship:"ENABLED"}};
const context=classifyMarkedMono(posting,settings);
const exemplar={exemplar_id:123,marks:[],mark_error_codes:["MARK_REQUIRED"]};
const obs={sku:"777",warehouse_id:"123",observed_at:new Date().toISOString(),state:"bound"};
const status=(ex=exemplar,p=777,n=number)=>({posting_number:n,products:[{product_id:p,exemplars:[ex]}],status:"ship_not_available"});
function api(p=posting,s=status(),conf=settings){const calls=[];return {calls,read:async(path)=>{calls.push(path);if(path==="/v3/posting/fbs/get")return {result:p};if(path==="/v1/posting/fbs/settings/get")return conf;if(path==="/v5/fbs/posting/product/exemplar/status")return s;throw Error("No mutations expected");}};}
test("read-only FBS task never infers missing from empty marks; requires explicit exact Ozon proof",async()=>{
 assert.equal(classifyReadOnlyStatus(status(),context),"missing");
 assert.equal(classifyReadOnlyStatus(status({...exemplar,mark_error_codes:[]}),context),"unknown");
 assert.equal(classifyReadOnlyStatus(status(exemplar,778),context),"unknown");
 assert.equal(classifyReadOnlyStatus(status({...exemplar,marks:[{mark_type:"mandatory_mark",mark}]}),context),"present");
 let m=api();assert.equal((await readMarkedTask(m.read,number)).state,"required");
 assert.ok(m.calls.every(x=>!x.endsWith("/scan")&&!x.endsWith("/unbind")));
 m=api(posting,status({...exemplar,mark_error_codes:[]}));assert.equal((await readMarkedTask(m.read,number)).state,"check");
 assert.equal((await readMarkedTask(m.read,number,obs)).state,"ready");
 assert.equal((await readMarkedTask(api().read,number,obs)).state,"required"); // fresh contrary evidence supersedes prior proof
 assert.equal((await readMarkedTask(api({...posting,requirements:{products_requiring_mandatory_mark:[]}}).read,number)).state,"ordinary");
 assert.equal((await readMarkedTask(api({...posting,requirements:undefined}).read,number)).state,"unknown");
});
test("journal stores only exact verified observation, never raw KIZ or wrong posting",async()=>{
 const writes=[];const db={from:()=>({upsert:async(x)=>{writes.push(x);return {error:null}}})};
 const wrong=classifyScanResult({status:"MARK_REQUIRED",posting:{posting_number:"999-111-1",product:{sku:777,exemplar:{exemplar_id:1}}}},context,mark);
 assert.equal(wrong.taskRequiredConfirmed,false);assert.equal(await saveObservation(db,"seller",wrong),null);
 const exact=classifyScanResult({status:"ALREADY_BOUND",posting:{posting_number:number,product:{sku:777,exemplar:{exemplar_id:1,marks:[{mark_type:"mandatory_mark",mark}]}}}},context,mark);
 assert.equal(await saveObservation(db,"seller",exact),true);assert.equal(writes[0].state,"bound");assert.ok(!JSON.stringify(writes).includes(mark));
});
test("existing FBS outbox tag and no-code push; one combined evening claim, preserve unknown not zero",()=>{
 const raw={posting_number:number,products:[{sku:"777",offer_id:"hat",quantity:1}]};
 const normal=pushPayload(raw),required=pushPayload(raw,{state:"required",requiresMark:true});
 assert.equal(normal.tag,required.tag);assert.equal(required.renotify,false);assert.match(required.body,/Нужно отсканировать/);assert.match(required.url,/erp_screen=dashboard/);
 assert.ok(!pushPayload(raw,{state:"unknown"}).body.includes("отсканировать"));
 assert.deepEqual(aggregateScanTasks([{state:"required"},{state:"check"}]),{confirmed:1,unknown:1,total:null});
 assert.equal(shouldSendSignatureReminder({hour:16,minute:35},null,0),false);
 const both=signatureReminderPayload(4,"2026-12-24",2);assert.match(both.body,/4 кодов/);assert.match(both.body,/2 отправлений/);
 assert.equal(both.tag,signatureReminderPayload(null,"2026-12-24",2).tag);
 assert.match(signatureReminderPayload(null,"2026-12-24",1,3).body,/подтверждено/);
 const sync=fs.readFileSync("supabase/functions/ozon-order-sync/handler.ts","utf8");assert.match(sync,/outbox\(\).update/);assert.match(sync,/pushPayload\(posting,markingTask\)/);
 const dashboard=fs.readFileSync("src/pages/DashboardFbsTasks.tsx","utf8");assert.match(dashboard,/exactScanCount/);assert.match(dashboard,/setMarkingOpen\(row.postingNumber\)/);
 const panel=fs.readFileSync("src/pages/OzonFbsMarkingPanel.tsx","utf8");assert.match(panel,/Позже/);assert.ok(!panel.includes("setCamera(true)"));
});
