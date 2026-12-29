import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {validateGreyPreview,greyPreviewAction} from '../src/pages/greyWithdrawalPreview.mjs';
const h='a'.repeat(64);
const fixture=()=>({reviewOnly:true,complete:true,legalReady:false,signEnabled:false,sendEnabled:false,writeEnabled:false,groupingBasis:'SR9471246',count:238,documentCount:43,totalMinor:12345678,sourceHash:h,allocationDigest:h,documents:Array.from({length:43},(_,i)=>({date:'2026-09-20',reference:String(i+1),quantity:i===0?196:1,totalMinor:i===0?12345636:1,payloadHash:h})),remaining:[54,56,58].map((s,i)=>({article:'bini-grey-'+s,count:[4,5,5][i]})),proofs:[54,56,58].map((s,i)=>({article:'bini-grey-'+s,gtin:['04621208023088','04621208023071','04621208023064'][i],complete:true,count:84,checkedAt:'2026-12-29T12:00:00Z',cohortDigest:h,byEligibleDate:{'2026-09-18':84}}))})
test('grey fixed action and aggregate-only view, rejects incomplete/foreign/write/changed totals',()=>{
 const v=fixture();assert.equal(greyPreviewAction,'withdrawal_grey_project_preview');assert.equal(validateGreyPreview(v).count,238);
 for(const changed of [{writeEnabled:true},{signEnabled:true},{sendEnabled:true},{complete:false},{count:239},{documentCount:44},{totalMinor:0}])assert.equal(validateGreyPreview({...v,...changed}),null);
 v.documents[0].rawSecret='PRIVATE';const parsed=validateGreyPreview(v);assert(!JSON.stringify(parsed).includes('PRIVATE'));
});
test('dedicated component, no mutation/signature route, black component still mounted',()=>{
 const path=new URL('../src/pages/GreyWithdrawalPreview.tsx',import.meta.url),src=readFileSync(path,'utf8');
 assert.match(src,/Проверить старые серые КИЗ/);assert.doesNotMatch(src,/withdrawal_sign_|draft_prepare|\.insert\(|\.update\(|\.delete\(/);
 const parent=readFileSync(new URL('../src/pages/HistoricalWithdrawalReview.tsx',import.meta.url),'utf8');assert.match(parent,/<GroupedWithdrawalPreview/);assert.match(parent,/<GreyWithdrawalPreview/);
});
import {confirmedBlackPackage} from '../src/pages/withdrawalOwnerSigning.mjs';
test('confirmed black block collapses only on all unique known CHECKED_OK outcomes',()=>{
 const docs=Array.from({length:108},(_,i)=>({state:'confirmed',upstreamStatus:'CHECKED_OK',externalId:'44444444-4444-4444-8444-'+String(i).padStart(12,'0')}));
 const status={prepared:true,batch:{documents:docs}};assert.equal(confirmedBlackPackage(status),true);
 for(const state of ['prepared','uncertain','submitted','rejected','submitting'])assert.equal(confirmedBlackPackage({prepared:true,batch:{documents:[{...docs[0],state},...docs.slice(1)]}}),false);
 assert.equal(confirmedBlackPackage({prepared:true,batch:{documents:[docs[0],...docs.slice(0,-1)]}}),false);
 assert.equal(confirmedBlackPackage({prepared:true,batch:{documents:[{...docs[0],upstreamStatus:null},...docs.slice(1)]}}),false);
});
