import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {routePilotAction} from "../supabase/functions/ozon-fbs-marking-readonly/pilot-router.mjs";
test("explicit pilot route list only",()=>{
 for(const a of ["tasks","status","scan_prepare","prepare","signing_payload","submit","refresh","bind"])assert.deepEqual(routePilotAction("pilot_order_"+a),{kind:"order",action:a});
 for(const a of ["status","check","publish","cohort_check","cohort_enroll","manifest_status","import_gtin_report"])assert.deepEqual(routePilotAction("pilot_stock_"+a),{kind:"stock",action:a});
 for(const a of ["marking_tasks","marking_check","marking_chz_check","marking_enqueue_confirmed","status","publish","pilot_order_publish","pilot_stock_submit","pilot_order___proto__","pilot_order_STATUS",null,{},["pilot_stock_publish"]])assert.equal(routePilotAction(a),null);
});
test("legacy actions and live physical enqueue remain unchanged; only namespaced actions dispatched",()=>{
 const s=fs.readFileSync("supabase/functions/ozon-fbs-marking-readonly/index.ts","utf8");
 assert.match(s,/const pilot=routePilotAction\(pilotBody\?\.action\)/);
 assert.match(s,/pilot\?\.kind==="order"\)return handleHatPilot\(req,pilot.action\)/);
 assert.match(s,/pilot\?\.kind==="stock"\)return handleHatPilotStock\(req,pilot.action\)/);
 assert.ok(s.includes('["marking_tasks","marking_check","marking_chz_check","marking_enqueue_confirmed"]'));
 assert.match(s,/const enabled=true;/);assert.match(s,/writeEnabled:false/);
 assert.doesNotMatch(s,/\/exemplar\/scan|\/exemplar\/unbind|\/v2\/products\/stocks/);
});
test("pilot handlers require strict active admin and explicit flags OFF by default",()=>{
 const order=fs.readFileSync("supabase/functions/ozon-fbs-hat-pilot/index.ts","utf8"),stock=fs.readFileSync("supabase/functions/ozon-fbs-hat-pilot-stock/index.ts","utf8");
 for(const s of [order,stock]){assert.match(s,/client.auth.getUser\(\)/);assert.match(s,/app_role!=="admin"\|\|emp.data\[0\].is_active!==true/);assert.match(s,/readPilotControl\(server\)/);assert.doesNotMatch(s,/Deno.serve/);}
 assert.match(stock,/control.enabled&&control.stockEnabled/);
 assert.match(order,/body\?\.action!=="pilot_order_"\+action/);assert.match(stock,/body\?\.action!=="pilot_stock_"\+action/);
});

test("dashboard FBS exact row highlight opens mobile Data Matrix modal, only after user action",()=>{
 const list=fs.readFileSync("src/pages/DashboardFbsTasks.tsx","utf8"),modal=fs.readFileSync("src/pages/FbsHatPilotTask.tsx","utf8"),scanner=fs.readFileSync("src/pages/SignatureQueueCamera.tsx","utf8"),css=fs.readFileSync("src/pages/fbs-hat-pilot.css","utf8");
 assert.match(list,/row.products\[0\].sku===HAT_PILOT_SKU/);assert.match(list,/row.products\[0\].quantity===1/);
 assert.match(list,/fbs-hat-pilot-order/);assert.match(list,/setPilotOpen\(row.postingNumber\)/);assert.match(list,/PilotHatModal key=\{pilotOpen\}/);
 assert.match(modal,/role="dialog" aria-modal="true"/);assert.match(modal,/postingNumber=\{postingNumber\} autoScan/);
 assert.match(modal,/autoScan&&!autoOpened.current&&state\?\.stage==='scan'&&state.enabled&&state.reserveConfirmed/);
 assert.match(modal,/QueueCamera mode="single"/);assert.match(scanner,/Html5QrcodeSupportedFormats.DATA_MATRIX/);assert.match(scanner,/facingMode:"environment"/);
 assert.match(css,/border:2px solid #dc2626/);assert.match(css,/max-height:100dvh/);
});

test("flat hosted upload includes both pilot modules, all existing deps, and a single Deno.serve",async()=>{
 const {buildFbsHatPilotEdgePayload}=await import("./build-fbs-hat-pilot-edge-payload.mjs");
 const payload=buildFbsHatPilotEdgePayload();assert.equal(payload.name,"ozon-fbs-marking-readonly");assert.equal(payload.entrypoint_path,"index.ts");assert.equal(payload.verify_jwt,true);
 const names=new Set(payload.files.map(f=>f.name));assert.equal(names.size,22);
 for(const f of payload.files)for(const m of f.content.matchAll(/from\s*["']\.\/([^"']+)["']/g))assert.ok(names.has(m[1]),m[1]);
 assert.equal(payload.files.filter(f=>f.content.includes("Deno.serve")).length,1);
});

test("new isolated control migration defaults false, authenticated roles cannot mutate it",()=>{
 const sql=fs.readFileSync("supabase/migrations/20261228092000_chz_fbs_hat_pilot_control.sql","utf8");
 assert.match(sql,/enabled boolean not null default false/);assert.match(sql,/stock_enabled boolean not null default false/);
 assert.match(sql,/check\(not stock_enabled or enabled\)/);assert.match(sql,/enable row level security/);
 assert.match(sql,/revoke all on public.chz_fbs_hat_pilot_control from public,anon,authenticated,service_role/);
 assert.match(sql,/grant select on public.chz_fbs_hat_pilot_control to service_role/);
});
