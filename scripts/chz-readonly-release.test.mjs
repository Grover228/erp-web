import test from "node:test";import assert from "node:assert/strict";import fs from "node:fs";
import {classifyReadOnlyStatus,readMarkedTask,aggregateScanTasks} from "../supabase/functions/ozon-fbs-orders/marking-task.mjs";
import {classifyMarkedMono} from "../supabase/functions/ozon-fbs-orders/marking.mjs";
const n="111-222-1",p={posting_number:n,status:"awaiting_deliver",products:[{sku:777,quantity:1,offer_id:"hat"}],requirements:{products_requiring_mandatory_mark:[777]},delivery_method:{warehouse_id:123}},s={processing_postings:{fbs_auto_ship:"ENABLED"}};
const context=classifyMarkedMono(p,s),raw={posting_number:n,products:[{product_id:777,exemplars:[{exemplar_id:42,marks:[]}]}]};
test("read-only FBS never interprets empty marks as missing or grants label omission",async()=>{
 assert.equal(classifyReadOnlyStatus(raw,context),"unknown");
 const methods=[];const ozon=async path=>{methods.push(path);if(path==="/v3/posting/fbs/get")return {result:p};if(path==="/v1/posting/fbs/settings/get")return s;return raw;};
 const task=await readMarkedTask(ozon,n);assert.equal(task.state,"check");assert.equal(aggregateScanTasks([task]).total,null);assert.ok(methods.every(m=>!m.endsWith("/scan")&&!m.endsWith("/unbind")));
});
test("release uses strictly read-only new endpoints; no queue or Ozon writes",()=>{
 const q=fs.readFileSync("supabase/functions/chz-intro-queue/index.ts","utf8"),f=fs.readFileSync("supabase/functions/ozon-fbs-marking-readonly/index.ts","utf8"),h=fs.readFileSync("src/pages/useFbsMarkingTasks.ts","utf8"),app=fs.readFileSync("src/App.tsx","utf8");
 assert.match(q,/action!=="list"/);assert.match(q,/writeEnabled:false,submitEnabled:false/);assert.ok(!q.includes("documents/create"));assert.ok(!q.includes(".insert("));
 assert.match(f,/\["marking_tasks","marking_check","marking_chz_check"\]/);assert.ok(!f.includes("/exemplar/scan"));assert.ok(!f.includes("/exemplar/unbind"));assert.match(f,/writeEnabled:false/);
 assert.match(h,/ozon-fbs-marking-readonly/);assert.match(app,/showSignatureQueue=\{isAdmin\}/);assert.match(app,/WebsitePage/);assert.match(app,/2026.12.24-254/);
});
