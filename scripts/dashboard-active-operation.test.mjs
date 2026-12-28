import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {sameTarget,elapsedOperation} from "../src/pages/activeOperationTarget.ts";
const source=p=>fs.readFileSync(p,"utf8");
test("dashboard timer and target require same exact operation and start",()=>{
 const a={kind:"batch",id:"b",startedAt:"2026-12-24T10:00:00Z",operationOrder:3};
 assert.equal(sameTarget(a,a),true);assert.equal(sameTarget(a,{...a,operationOrder:4}),false);assert.equal(sameTarget(a,{...a,startedAt:"2026-12-24T11:00:00Z"}),false);
 assert.equal(sameTarget(a,{...a,kind:"cutting"}),false);assert.equal(elapsedOperation(a.startedAt,Date.parse("2026-12-24T11:02:03Z")),"01:02:03");assert.equal(elapsedOperation(null,Date.now()),"—");
});
test("dashboard only reads staff-specific operation and routes to existing completion dialogs",()=>{
 const card=source("src/pages/DashboardActiveOperation.tsx"),app=source("src/App.tsx"),shift=source("src/pages/EmployeeMobilePage.tsx"),cut=source("src/pages/production/CuttingQuickStart.tsx");
 const read=source("src/pages/activeOperationRead.ts");assert.match(read,/supabase.auth.getUser/);assert.match(read,/eq\("assigned_user_id",user.id\)/);assert.ok(!/\.(?:insert|update|delete|rpc)\(/.test(card));
 assert.doesNotMatch(app,/setDashboardFinishTarget\(target\?\?null\);setCurrentScreen\("employee-home"\)/);assert.match(app,/dashboardFinishTarget=\{dashboardFinishTarget\}/);
 assert.match(shift,/sameTarget\(dashboardFinishTarget/);assert.match(shift,/openCloseModal\(activeBatch\)/);assert.match(shift,/finishLock.current=true/);assert.match(shift,/current.data.started_at!==batch.started_at/);
 assert.match(cut,/sameTarget\(dashboardFinishTarget/);assert.match(cut,/setFinishId\(running.operation.id\)/);assert.match(cut,/eq\("status", "in_progress"\)/);
});
test("compact FBS and active operation disclose only with actual work, preserve counts and legacy details",()=>{
 const dash=source("src/pages/DashboardPage.tsx"),fbs=source("src/pages/DashboardFbsTasks.tsx"),card=source("src/pages/DashboardActiveOperation.tsx");
 assert.match(dash,/<DashboardFbsTasks/);assert.doesNotMatch(dash,/<DashboardActiveOperation/);
 assert.match(fbs,/count\?\?"—"/);assert.match(fbs,/aria-expanded=\{open\}/);assert.match(fbs,/DashboardFbsPicking/);
 assert.match(card,/aria-expanded=\{open\}/);assert.match(card,/flexWrap:"wrap"/);
});

test("idle actions require fresh shift and no active operation; reuse scanner and cutting entrypoints",()=>{const card=source("src/pages/DashboardActiveOperation.tsx"),app=source("src/App.tsx"),scanner=source("src/QRScanner.tsx"),cut=source("src/pages/production/CuttingQuickStart.tsx");assert.match(card,/latest.shiftOpen&&!latest.paused&&!latest.active/);assert.match(card,/Сканировать пачку/);assert.match(card,/Начать раскрой/);assert.doesNotMatch(app,/onOpenDashboardScanner=\{canUseScanner\?/);assert.ok(scanner.indexOf("const current=await readCurrent()")<scanner.indexOf('supabase.rpc(method'));assert.match(cut,/if\(!hasActiveBatch&&!someOperationRunning\)/);});
