import test from 'node:test';import assert from 'node:assert/strict';
import {aggregationSampleCapabilities,validateAggregationSample,SAMPLE_SCOPES} from '../src/pages/historicalAggregationSample.mjs';
import {WITHDRAWAL_SCOPES} from '../src/pages/adultHistoricalWithdrawalReview.mjs';
const now=Date.parse('2026-12-28T07:00:00Z');
const cap={readOnly:true,enabled:true,withdrawalReviewReadOnly:true,article:WITHDRAWAL_SCOPES[58].article,articles:[54,56,58].map(s=>WITHDRAWAL_SCOPES[s].article),adultWithdrawalActions:[54,56].map(s=>WITHDRAWAL_SCOPES[s].action),adultAggregationSampleActions:[54,56,58].map(s=>SAMPLE_SCOPES[s].action)};
const response=size=>({version:'withdrawal-aggregation-sample-v1',readOnly:true,article:WITHDRAWAL_SCOPES[size].article,gtin:WITHDRAWAL_SCOPES[size].gtin,expectedSamples:SAMPLE_SCOPES[size].expected,confirmedSamples:SAMPLE_SCOPES[size].expected,historyResponses:SAMPLE_SCOPES[size].expected,codesWithHistory:1,complete:true,sourceDateBuckets:SAMPLE_SCOPES[size].buckets.map(b=>({...b})),events:[{operationType:'AGGREGATION',dateBucket:'2026-09-01',count:1}],distinctParents:1,parentDigest:'a'.repeat(64),hasHistoricalAggregation:true,sampleOnly:true,legalReady:false,sendEnabled:false,checkedAt:new Date(now).toISOString()});
test('fixed owner capability array exactly three sample actions, absent legacy capability hides controls',()=>{
 assert.deepEqual(aggregationSampleCapabilities(cap),[54,56,58]);for(const v of [{...cap,readOnly:false},{...cap,adultAggregationSampleActions:[]},{...cap,adultAggregationSampleActions:[...cap.adultAggregationSampleActions,'dispatch']},{...cap,adultAggregationSampleActions:['mystery',...cap.adultAggregationSampleActions.slice(1)]},{...cap,adultWithdrawalActions:[]}])assert.deepEqual(aggregationSampleCapabilities(v),[]);
});
test('fixed-size bounded exact sample validates complete data and never emits legal readiness',()=>{
 for(const size of [54,56,58]){const x=response(size),p=validateAggregationSample(x,size,now);assert.equal(p.confirmedSamples,size===56?5:2);assert.equal(p.legalReady,false);assert.equal(p.sampleOnly,true);assert.equal(validateAggregationSample({...x,gtin:'01234567890123'},size,now),null);assert.equal(validateAggregationSample({...x,sourceDateBuckets:[{date:'2026-08-28',count:5}]},size,now),null);assert.equal(validateAggregationSample({...x,complete:false},size,now),null);}
 assert.equal(validateAggregationSample(response(54),56,now),null);
});
test('history aggregate rejects raw IDs, count/duplicate inconsistencies, invalid operations/dates, and stale result',()=>{
 const mutations=[r=>{r.code='raw'},r=>{r.events[0].parent='raw'},r=>{r.events[0].operationType='raw'},r=>{r.events[0].dateBucket='2026-02-30'},r=>{r.events[0].count=501},r=>{r.events.push({...r.events[0]})},r=>{r.distinctParents=2},r=>{r.parentDigest='raw'},r=>{r.hasHistoricalAggregation=false},r=>{r.codesWithHistory=0},r=>{r.codesWithHistory=2},r=>{r.expectedSamples=999},r=>{r.historyResponses=1},r=>{r.legalReady=true},r=>{r.sendEnabled=true},r=>{r.sampleOnly=false},r=>{r.checkedAt='2026-12-28T06:00:00Z'}];
 for(const f of mutations){const x=response(56);f(x);assert.equal(validateAggregationSample(x,56,now),null)}
 const x=response(56);x.events[0].dateBucket='unknown';assert.ok(validateAggregationSample(x,56,now));
});
test('valid empty history means only this sample has no parent/events, not entire cohort',()=>{
 const x={...response(54),codesWithHistory:0,events:[],distinctParents:0,parentDigest:null,hasHistoricalAggregation:false};assert.deepEqual(validateAggregationSample(x,54,now)?.events,[]);assert.equal(validateAggregationSample({...x,distinctParents:1},54,now),null);assert.equal(validateAggregationSample({...x,parentDigest:'a'.repeat(64)},54,now),null);
});
