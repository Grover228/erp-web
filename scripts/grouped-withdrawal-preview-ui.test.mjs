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
test('durable readback strict hash, no raw and no sign-ready flags',async()=>{
 const {validatePreparedDraft,groupedDraftPrepareAction,groupedDraftReadbackAction}=await import('../src/pages/groupedWithdrawalPreview.mjs');
 const {webcrypto}=await import('node:crypto');globalThis.crypto??=webcrypto;
 const h='a'.repeat(64),id='11111111-1111-1111-1111-111111111111';
 const docs=Array.from({length:108},(_,i)=>({id:'11111111-1111-1111-1111-'+String(i).padStart(12,'0'),date:'2026-09-01',reference:String(i),count:i===107?110:19,totalMinor:i===107?7291328:500000,payloadHash:h,state:'prepared'}));
 const canonical=JSON.stringify([id,h,docs.map(d=>[d.id,d.payloadHash,d.count,d.totalMinor,d.date,d.reference])]);
 const manifestHash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical)))].map(x=>x.toString(16).padStart(2,'0')).join('');
 const fixture={prepared:true,signEnabled:false,sendEnabled:false,batch:{id,manifestHash,allocationDigest:h,sourceHash:h,proofHash:h,sealedAt:'2026-12-29T00:00:00Z',documents:docs}};
 assert.equal(groupedDraftPrepareAction,'withdrawal_grouped_draft_prepare');assert.equal(groupedDraftReadbackAction,'withdrawal_grouped_draft_readback');
 assert.equal((await validatePreparedDraft(fixture)).documents.length,108);
 assert.equal(await validatePreparedDraft({...fixture,signEnabled:true}),null);
 assert.equal(await validatePreparedDraft({...fixture,batch:{...fixture.batch,manifestHash:h}}),null);
 docs[0].base64='test';assert.equal(await validatePreparedDraft(fixture),null);
});
