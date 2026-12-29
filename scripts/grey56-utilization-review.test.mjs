import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {action,validateGrey56Utilization} from '../src/pages/grey56UtilizationReview.mjs';
const h='a'.repeat(64);
const f={reviewOnly:true,complete:true,legalReady:false,writeEnabled:false,signEnabled:false,sendEnabled:false,quantity:1,remainingBuyoutReserved:4,closedGrey56:79,checkedAt:'2026-12-29T14:58:00Z',cohortDigest:h,residualDigest:h,selectedDigest:h,reservedDigest:h,payloadHash:h,evidence:{article:'bini-grey-56',gtin:'04621208023071',sku:2802264562,supply:'9999999999999',reportHash:h,reportLine:6,reportName:'Отчет о списаниях без компенсаций (утилизации)',reportNumber:'Без номера',documentDate:'2026-11-30',disposalDate:'2026-11-16',reason:'UTILIZATION',groupingCase:'SR9471246'}};
test('exact scoped read-only receipt; no extra/private values accepted',()=>{
 assert.equal(action,'withdrawal_grey56_utilization_preview');assert.equal(validateGrey56Utilization(f).reserved,4);
 for(const v of [{writeEnabled:true},{legalReady:true},{signEnabled:true},{sendEnabled:true},{quantity:2},{remainingBuyoutReserved:3},{closedGrey56:78},{cis:'secret'},{cohortDigest:'malformed'},{evidence:{...f.evidence,reason:'DISTANCE'}},{evidence:{...f.evidence,cis:'secret'}}])assert.equal(validateGrey56Utilization({...f,...v}),null)
});
test('Preview remains read-only; persisted draft requires separate explicit consent',()=>{
 const s=readFileSync(new URL('../src/pages/Grey56UtilizationReview.tsx',import.meta.url),'utf8');
 assert.equal((s.match(/supabase.functions.invoke\(/g)||[]).length,3);
 const preview=s.slice(s.indexOf('async function check()'),s.indexOf('return <section'));
 assert.equal((preview.match(/supabase.functions.invoke\(/g)||[]).length,1);
 assert.match(s,/window.confirm\('Сохранить один черновик/);
 assert.match(s,/action:'withdrawal_grey56_utilization_draft_prepare',expectedPayloadHash:fixed,explicitOwnerApproval:true/);
 assert.match(s,/body:\{action\}/);
 assert.doesNotMatch(s,/\.insert\(|\.update\(|\.delete\(|\.rpc\(|withdrawal_sign_/);
 const parent=readFileSync(new URL('../src/pages/GreyWithdrawalPreview.tsx',import.meta.url),'utf8');
 assert.match(parent,/<Grey56UtilizationReview disabled=\{disabled\|\|busy\|\|draftBusy\}/);assert.match(parent,/<WithdrawalBatchOwnerSigning/);
});
