import test from 'node:test';
import assert from 'node:assert/strict';
import {adultWithdrawalCapabilities,validateSizedWithdrawalCohort,validateAdultWithdrawalEconomics,dateProofProjection,WITHDRAWAL_SCOPES} from '../src/pages/adultHistoricalWithdrawalReview.mjs';
const now=Date.parse('2026-12-28T08:00:00Z');
const scope=s=>WITHDRAWAL_SCOPES[s];
const cap={readOnly:true,enabled:true,withdrawalReviewReadOnly:true,article:scope(58).article,articles:[54,56,58].map(s=>scope(s).article),adultWithdrawalActions:[54,56].map(s=>scope(s).action),adultEconomicReview:true};
const cohort=s=>({version:'withdrawal-cohort-readonly-v1',readOnly:true,article:scope(s).article,gtin:scope(s).gtin,complete:true,expectedHistorical:scope(s).expected,confirmedHistorical:scope(s).expected,searchComplete:true,exactComplete:true,cohortDigest:'a'.repeat(64),ownIntroducedExact:true,preOctExactNoLocalOverlap:true,noSpecialState:true,eligibilityByDay:[{date:'2026-09-01',count:scope(s).expected}],noIndividualSaleMapping:true,legalReady:false,sendEnabled:false,checkedAt:new Date(now).toISOString()});
const g=(date='2026-10-02')=>({quantity:1,groupCount:1,totalMinor:123,groups:[{date,reportDate:'2026-10-31',quantity:1,totalMinor:123}]});
const econ=()=>({version:'withdrawal-adult-economic-review-v1',readOnly:true,legalReady:false,sendEnabled:false,individualSaleMappingKnown:false,shipmentModVerified:false,exceptionsNonAdditive:true,manifestSha256:'b'.repeat(64),sizes:[54,56,58].map(s=>({article:scope(s).article,gtin:scope(s).gtin,expectedHistorical:scope(s).expected,main:g(),conditional:g('2026-08-01'),exceptions:[{category:'foreign',quantity:1,totalMinor:null}]}))});
test('only exact authenticated capability enables each adult action; old capability continues without extras',()=>{
 assert.deepEqual(adultWithdrawalCapabilities(cap),{sizes:[54,56],economics:true});
 for(const v of [{...cap,enabled:false},{...cap,adultWithdrawalActions:[...cap.adultWithdrawalActions,'send']},{...cap,adultWithdrawalActions:[cap.adultWithdrawalActions[0],cap.adultWithdrawalActions[0]]},{...cap,articles:[]},{readOnly:true,enabled:true,withdrawalReviewReadOnly:true}])assert.deepEqual(adultWithdrawalCapabilities(v),{sizes:[],economics:false});
 assert.deepEqual(adultWithdrawalCapabilities({...cap,adultEconomicReview:false}),{sizes:[54,56],economics:false});
});
test('fixed scope and exact count validate each size, not spoofed GTIN/article/count',()=>{
 for(const s of [54,56,58]){
  const c=cohort(s);assert.equal(validateSizedWithdrawalCohort(c,s,now).expected,scope(s).expected);
  assert.equal(validateSizedWithdrawalCohort({...c,gtin:'01234567890123'},s,now),null);
  assert.equal(validateSizedWithdrawalCohort({...c,article:'bini-black-50'},s,now),null);
  assert.equal(validateSizedWithdrawalCohort({...c,confirmedHistorical:c.confirmedHistorical-1},s,now),null);
  assert.equal(validateSizedWithdrawalCohort({...c,expectedHistorical:1,confirmedHistorical:1,eligibilityByDay:[{date:'2026-09-01',count:1}]},s,now),null);
  assert.equal(validateSizedWithdrawalCohort({...c,cohortDigest:'not-a-digest'},s,now),null);
  assert.equal(validateSizedWithdrawalCohort({...c,eligibilityByDay:[{date:'2026-09-31',count:c.expectedHistorical}]},s,now),null);
  assert.equal(validateSizedWithdrawalCohort({...c,eligibilityByDay:[{date:'2026-10-01',count:c.expectedHistorical}]},s,now),null);
  assert.equal(validateSizedWithdrawalCohort(c,s,now+120001),null);
  assert.equal(validateSizedWithdrawalCohort({...c,legalReady:true},s,now),null);
 }
 assert.equal(validateSizedWithdrawalCohort(cohort(54),56,now),null);
});
test('partial result has no digest/eligibility and cannot become complete',()=>{
 const c={...cohort(54),complete:false,confirmedHistorical:1,cohortDigest:null,eligibilityByDay:null,ownIntroducedExact:false,preOctExactNoLocalOverlap:false,noSpecialState:false};
 assert.equal(validateSizedWithdrawalCohort(c,54,now).complete,false);
 assert.equal(validateSizedWithdrawalCohort({...c,cohortDigest:'a'.repeat(64)},54,now),null);
});
test('owner aggregate contains exactly three fixed sizes and reconciles group totals',()=>{
 const v=econ();assert.equal(validateAdultWithdrawalEconomics(v).sizes[54].main.totalMinor,123);
 const mutate=f=>{const r=econ();f(r);assert.equal(validateAdultWithdrawalEconomics(r),null)};
 mutate(r=>{r.legalReady=true});mutate(r=>{r.sendEnabled=true});mutate(r=>{r.exceptionsNonAdditive=false});mutate(r=>{r.sizes.pop()});mutate(r=>{r.sizes[1].gtin=scope(54).gtin});mutate(r=>{r.sizes[1].expectedHistorical=999});mutate(r=>{r.sizes[0].main.totalMinor+=1});mutate(r=>{r.sizes[0].main.groups[0].reportDate='2026-09-31'});mutate(r=>{r.sizes[0].main.groups[0].cis='fixture'});mutate(r=>{r.sizes[0].main.groups.push(r.sizes[0].main.groups[0]);r.sizes[0].main.groupCount=2;r.sizes[0].main.quantity=2;r.sizes[0].main.totalMinor=246});mutate(r=>{r.sizes[0].exceptions[0].category='unknown'});mutate(r=>{r.sizes[0].exceptions[0].text='external instruction'});
});
test('date projection reports future-after-entire-cohort only and never authorizes signing',()=>{
 const economics=validateAdultWithdrawalEconomics(econ());const proof=validateSizedWithdrawalCohort(cohort(56),56,now);
 assert.deepEqual(dateProofProjection(economics.sizes[56],proof,now),{latestEligibilityDate:'2026-09-01',mainAfterLast:1,mainNotAfterLast:0,conditionalAfterLast:0,conditionalNotAfterLast:1,legalReady:false});
 assert.equal(dateProofProjection(economics.sizes[54],proof,now),null);assert.equal(dateProofProjection(economics.sizes[56],proof,now+120001),null);
});
