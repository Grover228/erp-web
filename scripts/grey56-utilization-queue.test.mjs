import test from 'node:test';import assert from 'node:assert/strict';import {deriveActiveSignature,retainLastKnownReady} from '../src/pages/activeSignatureQueue.mjs';import {readFileSync} from 'node:fs';
const row={id:'b3774db1-ede4-4f60-b19c-b2eb0f70a7b5',state:'prepared',payloadHash:'1662c25a86f2637e24f7004a8e30e20ce840653bbb2cd44a7877eebed880e220',count:1,totalMinor:0};
const s={prepared:true,signEnabled:true,sendEnabled:true,batch:{id:'96442ac3-0b1f-4dfb-906b-ec18050862a4',documents:[row]}};
const input={chz:{documents:[],submitEnabled:false},chzKnown:true,edo:{documents:[],sendEnabled:false},edoKnown:true,incoming:{count:0,matrix:{groups:[]}},incomingConfirmed:true,fbs:[],historical:{prepared:false},historicalKnown:true,historicalGrey:{prepared:false},historicalGreyKnown:true,historicalUtil:s,historicalUtilKnown:true};
test('utilization is actionable only as one fixed prepared document with both enabled owner flags',()=>{
 assert.equal(deriveActiveSignature(input).count,1);
 for(const v of [{...s,sendEnabled:false},{...s,signEnabled:false},{...s,batch:{...s.batch,id:'wrong'}},{...s,batch:{...s.batch,documents:[{...row,payloadHash:'wrong'}]}},{...s,batch:{...s.batch,documents:[row,row]}},{...s,batch:{...s.batch,documents:[{...row,state:'confirmed'}]}}])assert.equal(deriveActiveSignature({...input,historicalUtil:v}).count,0);
 const ready=deriveActiveSignature(input),done=deriveActiveSignature({...input,historicalUtil:{...s,batch:{...s.batch,documents:[{...row,state:'confirmed'}]}}});assert.equal(retainLastKnownReady(retainLastKnownReady({},ready).last,done).unconfirmedReadyCount,0);
 const unavailable=deriveActiveSignature({...input,historicalUtilKnown:false});assert.equal(unavailable.count,0);assert.equal(retainLastKnownReady(retainLastKnownReady({},ready).last,unavailable).unconfirmedReadyCount,1);
});
test('same owner status hook and one existing refresh timer; dashboard panel receives cached status',()=>{
 const hook=readFileSync(new URL('../src/pages/useHistoricalSignature.ts',import.meta.url),'utf8'),dash=readFileSync(new URL('../src/pages/DashboardChzSignatureQueue.tsx',import.meta.url),'utf8'),work=readFileSync(new URL('../src/pages/WithdrawalBatchOwnerSigning.tsx',import.meta.url),'utf8');
 assert.equal((hook.match(/setInterval\(/g)||[]).length,1);
 // Same four status requests, serialized to respect the shared Edge busy gate.
 assert.match(hook,/const b=await settle\(black\),g=await settle\(grey\),u=await settle\(util\),z=await settle\(buy\)/);
 assert.doesNotMatch(hook,/Promise\.allSettled\(\[black\(\),grey\(\),util\(\),buy\(\)\]\)/);
 assert.match(dash,/initialStatus=\{priority\.historical\.utilStatus\}/);
 assert.match(work,/if\(initialStatus\)\{setStatus\(initialStatus\);return;\}/);
});
