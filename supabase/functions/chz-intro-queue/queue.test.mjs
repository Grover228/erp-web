import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import {parseQueueBatch,requirePhysical,mergeLocal,planQueueDocument,verifyPrepared} from "./logic.mjs";
import {shouldSendSignatureReminder,signatureReminderPayload} from "../erp-push/chz-signature-reminder.mjs";
const inn="123456789012",gtin="04600000000000";
const a={cis:"01"+gtin+"21"+"AAAAAAAAAAAAA",gtin,tnved:"6505009000",docs:[{certificate_type:"CONFORMITY_DECLARATION",certificate_number:"TEST",certificate_date:"2026-01-01"}],batchId:"batch-a"};
const b={...a,cis:"01"+gtin+"21"+"BBBBBBBBBBBBB",batchId:"batch-b"};
const rows=[{code_id:"code-b",cis:b.cis,batch_id:b.batchId,gtin},{code_id:"code-a",cis:a.cis,batch_id:a.batchId,gtin}];
const info=(c,status)=>({cisInfo:{cis:c.cis,requestedCis:c.cis,gtin,ownerInn:inn,producerInn:inn,emissionType:"LOCAL",packageType:"UNIT",productGroup:"lp",markWithdraw:false,statusEx:"EMPTY",status}});
test("explicit physical marking and strict batch QR; no stock auto inclusion",()=>{
 assert.equal(parseQueueBatch("pk-123"),"PK-123");assert.equal(parseQueueBatch('{"batch_number":"PK-777"}'),"PK-777");
 assert.throws(()=>parseQueueBatch("unidentified inventory"));assert.throws(()=>requirePhysical({}));assert.throws(()=>requirePhysical({physicalConfirmed:"true"}));assert.doesNotThrow(()=>requirePhysical({physicalConfirmed:true}));
});
test("daily document excludes already introduced codes; stable order and one owner",()=>{
 const local=mergeLocal([{inn,all:[b]},{inn,all:[a]}]);
 const plan=planQueueDocument(rows,local,[info(a,"APPLIED"),info(b,"INTRODUCED")]);
 assert.deepEqual(plan.idsToIntroduce,["code-a"]);assert.deepEqual(plan.idsAlreadyIntroduced,["code-b"]);
 assert.deepEqual(JSON.parse(plan.documentText).products.map(p=>p.uit_code),[a.cis]);
 const all=planQueueDocument(rows,local,[info(b,"APPLIED"),info(a,"APPLIED")]);assert.deepEqual(all.idsToIntroduce,["code-a","code-b"]);
 assert.deepEqual(JSON.parse(all.documentText).products.map(p=>p.uit_code),[a.cis,b.cis]);
 const finished=planQueueDocument(rows,local,[info(a,"INTRODUCED"),info(b,"INTRODUCED")]);assert.equal(finished.documentText,null);
 assert.throws(()=>mergeLocal([{inn,all:[a]},{inn:"999999999999",all:[b]}]));
 assert.throws(()=>mergeLocal([{inn,all:[a,a]}]));
 assert.throws(()=>planQueueDocument(rows,local,[info(a,"EMITTED"),info(b,"APPLIED")]));
 assert.throws(()=>planQueueDocument([{...rows[0],gtin:"00000000000000"},rows[1]],local,[info(a,"APPLIED"),info(b,"APPLIED")]));
 const doc={status:"prepared",code_count:2,document_text:all.documentText};assert.equal(verifyPrepared(doc,all),true);
 assert.throws(()=>verifyPrepared(doc,plan));assert.throws(()=>verifyPrepared({...doc,status:"submitting"},all));
});
test("16:00–16:59 reminder only exact positive count, fixed dashboard link",()=>{
 assert.equal(shouldSendSignatureReminder({hour:16,minute:35},2),true);
 assert.equal(shouldSendSignatureReminder({hour:16,minute:35},0),false);
 assert.equal(shouldSendSignatureReminder({hour:17,minute:0},2),false);
 assert.equal(shouldSendSignatureReminder({hour:16,minute:35},null),false);
 const payload=signatureReminderPayload(2,"2026-12-24");assert.match(payload.body,/2 кодов/);assert.equal(payload.url,"/erp/?erp_screen=dashboard&erp_sign_queue=1");
 assert.throws(()=>signatureReminderPayload(0,"2026-12-24"));
});
test("source safeguards: durable journal, no shift or sales mutations, gated external submit once, narrow push recipient",()=>{
 const edge=fs.readFileSync("supabase/functions/chz-intro-queue/index.ts","utf8");
 const sql=fs.readFileSync("supabase/migrations/20261224131500_chz_intro_queue.sql","utf8");
 const ui=fs.readFileSync("src/pages/DashboardChzSignatureQueue.tsx","utf8");
 const push=fs.readFileSync("supabase/functions/erp-push/index.ts","utf8");
 assert.match(edge,/CHZ_INTRO_QUEUE_WRITE_ENABLED/);assert.match(edge,/CHZ_INTRO_QUEUE_SUBMIT_ENABLED/);
 assert.ok(edge.indexOf('chz_intro_queue_claim_submit')<edge.indexOf('"/lk/documents/create?pg=lp"'));
 assert.match(edge,/p_next:"uncertain"/);assert.ok(!edge.includes("employee_shifts"));assert.ok(!edge.includes("api-seller.ozon.ru"));assert.ok(!edge.includes("stock_movements"));
 assert.match(sql,/code_id uuid primary key/);assert.match(sql,/cis text not null unique/);assert.match(sql,/pg_advisory_xact_lock/);const activation=fs.readFileSync("supabase/sql/chz_intro_queue_guard_activate.sql","utf8");assert.match(activation,/before insert or update of batch_id on public.chz_fbo_intro_batch_claims/);assert.ok(!sql.includes("create trigger chz_intro_queue_fbo_conflict"));assert.match(sql,/chz_intro_queue_require_guard/);
 assert.ok(!sql.includes("employee_shifts"));assert.match(ui,/На подпись/);assert.match(ui,/signChallengeWithCryptoPro/);
 assert.match(push,/CHZ_INTRO_REMINDER_USER_ID/);assert.ok(push.indexOf('chz_intro_reminder_claims").insert')<push.indexOf("pushTo(devices,signatureReminderPayload"));
});

test("dashboard order puts signature first, FBS second, labels third; unknown count stays unavailable",()=>{
 const dash=fs.readFileSync("src/pages/DashboardPage.tsx","utf8");
 assert.ok(dash.indexOf("<DashboardChzSignatureQueue")<dash.indexOf("<DashboardFbsTasks"));
 assert.ok(dash.indexOf("<DashboardFbsTasks")<dash.indexOf("<DashboardBatchLabels"));assert.match(dash,/id:"signature"/);
 const edge=fs.readFileSync("supabase/functions/chz-intro-queue/index.ts","utf8");
 assert.match(edge,/Number.isSafeInteger\(unsigned.count\)/);
 const ui=fs.readFileSync("src/pages/DashboardChzSignatureQueue.tsx","utf8");
 assert.match(ui,/flexWrap:"wrap"/);assert.match(ui,/#fef3c7/);
});
