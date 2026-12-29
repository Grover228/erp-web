import test from 'node:test';
import assert from 'node:assert/strict';
import {validateGroupedPreview,groupedPreviewAction} from '../src/pages/groupedWithdrawalPreview.mjs';
test('fixed action and strict review-only projection',()=>{
 const h='a'.repeat(64),articles=['bini-black-54','bini-black-56','bini-black-58'];
 const fixture={reviewOnly:true,legalReady:false,signEnabled:false,sendEnabled:false,writeEnabled:false,count:2143,documentCount:108,totalMinor:60791328,allocationDigest:h,sourceHash:h,remaining:articles.map((article,i)=>({article,count:[79,73,77][i]})),proofs:articles.map(article=>({article,cohortDigest:h,checkedAt:'2026-12-29T00:00:00Z'})),documents:Array.from({length:108},(_,i)=>({date:'2026-09-01',reference:String(i),quantity:i===107?110:19,totalMinor:i===107?7291328:500000,payloadHash:h}))};
 assert.equal(groupedPreviewAction,'withdrawal_grouped_project_preview');assert.equal(validateGroupedPreview(fixture).documentCount,108);
 assert.equal(validateGroupedPreview({...fixture,signEnabled:true}),null);
 assert.equal(validateGroupedPreview({...fixture,documents:fixture.documents.slice(1)}),null);
 fixture.documents[0].cis='fixture';assert.equal(validateGroupedPreview(fixture),null);
});
