import test from "node:test";
import assert from "node:assert/strict";
import {summarizeSignaturePriority,signatureUpdText} from "../src/pages/signaturePriority.mjs";
const upd={id:"doc",selection_id:"s",status:"ready_to_sign",edo_id:"remote",upstream_status:0};
test("red only for a known positive amount; codes and docs separate",()=>{
 assert.deepEqual(summarizeSignaturePriority({awaitingSignature:0},[]),{codes:0,updCount:0,updExact:true,important:false,unknown:false});
 assert.equal(summarizeSignaturePriority({awaitingSignature:42},[]).important,true);
 const s=summarizeSignaturePriority(null,[upd]);assert.equal(s.important,true);assert.equal(s.codes,null);assert.equal(s.updCount,1);
 assert.equal(summarizeSignaturePriority(null,null).important,false);
});
test("invalid, duplicate, needs_review never shown as ready",()=>{
 for(const list of [[{...upd,status:"needs_review"}],[{...upd,edo_id:null}],[upd,{...upd,id:"other"}]])assert.equal(summarizeSignaturePriority({awaitingSignature:0},list).important,false);
 assert.equal(signatureUpdText(summarizeSignaturePriority(null,null)),"—");
});
test("limited feed cannot certify zero or full count",()=>{
 const rows=Array.from({length:499},(_,i)=>({...upd,id:"x"+i,selection_id:"x"+i,status:"sent"}));
 assert.equal(signatureUpdText(summarizeSignaturePriority({awaitingSignature:0},[...rows,upd])),"≥1");
 assert.equal(signatureUpdText(summarizeSignaturePriority({awaitingSignature:0},[...rows,{...upd,status:"sent"}])),"—");
});

test('incoming EDO queue is separated from outgoing and keeps unverified or partial counts honest',async()=>{
 const {incomingSignatureSummary,includeIncomingSignature}=await import('../src/pages/incomingSignature.mjs');const docs=[{direction:'incoming',documentKey:'a'.repeat(64),needsOurSignature:true,status:3,typeLabel:'УПД'},{direction:'incoming',documentKey:'b'.repeat(64),needsOurSignature:false,status:4,typeLabel:'УПД'}];
 const report={readOnly:true,complete:true,total:2,needsOurSignature:1,documents:docs,results:{incoming:{complete:true,startOffset:0}}};
 const base=summarizeSignaturePriority({awaitingSignature:0},[]);const incoming=incomingSignatureSummary(report,{readOnly:true,complete:true,documents:[]});assert.equal(incoming.count,1);assert.equal(incoming.review,1);assert.equal(incoming.reconciled,0);const merged=includeIncomingSignature(base,incoming);assert.equal(merged.important,true);assert.equal(merged.updCount,0);assert.equal(merged.incomingCount,1);assert.equal(incomingSignatureSummary({...report,complete:false},null),null);assert.equal(incomingSignatureSummary({...report,documents:[docs[0],docs[0]]},null),null);
});

test("dashboard prioritizes legal document action and never displays a zero-code prepare button",async()=>{
 const fs=await import('node:fs');
 const layout=fs.readFileSync('src/pages/DashboardChzSignatureQueue.tsx','utf8');
 const css=fs.readFileSync('src/pages/signature-priority.css','utf8');
 assert.ok(layout.includes('className="signature-main-action" onClick={()=>setBatchEdoOpen(true)}>Подписать'));
 const marking=fs.readFileSync("src/pages/ChzIntroQueuePanel.tsx","utf8");
 assert.match(marking,/data\.writeEnabled&&data\.queued>0&&<button/);
 assert.match(layout,/ChzIntroQueuePanel priority=\{priority\} activeOnly/);
 assert.doesNotMatch(layout,/HistoricalWithdrawalReview|EdoIncomingQueueSummary|Акты PDF/);
 assert.match(css,/\.signature-main-action\{[^}]*width:100%/);
});
