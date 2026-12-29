import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveActiveSignature,retainLastKnownReady} from '../src/pages/activeSignatureQueue.mjs';
const out=(id,state='ready_to_sign',extra={})=>({id,selection_id:'s-'+id,status:state,edo_id:'odo-'+id,upstream_status:state==='ready_to_sign'?0:1,...extra});
const confirmed={prepared:true,signEnabled:true,sendEnabled:true,batch:{documents:Array.from({length:108},(_,i)=>({id:'historical-'+i,state:'confirmed'}))}};
const base={chz:{documents:[],queued:0,awaitingSignature:0,writeEnabled:true,submitEnabled:true},chzKnown:true,edo:{documents:[out('sent','sent')],sendEnabled:true},edoKnown:true,incoming:{count:9,signable:[],matrix:{groups:[],acts:7,services:1,unmapped:1}},incomingConfirmed:true,fbs:[{postingNumber:'x',status:'scan',signable:false}],historical:confirmed,historicalKnown:true,historicalGrey:{prepared:false},historicalGreyKnown:true};
test('current actual snapshot: 9 review, outgoing sent, black108 confirmed, queued/scan not ready',()=>{
 const r=deriveActiveSignature(base);assert.equal(r.count,0);assert.equal(r.unknown,false);assert.equal(r.important,false);assert.equal(r.reviewCount,9);
});
test('strict ready documents counted individually and no review, raw codes, external awaiting or duplicates',()=>{
 const r=deriveActiveSignature({...base,chz:{...base.chz,queued:120,awaitingSignature:130,documents:[{id:'m1',status:'prepared',code_count:10},{id:'m2',status:'submitted',code_count:5}]},
 edo:{...base.edo,documents:[out('sent','sent'),out('ready')]},
 incoming:{count:2,signable:[{documentKey:'a'},{documentKey:'b'},{documentKey:'b'}],matrix:{groups:[]}},
 fbs:[{postingNumber:'p1',status:'signature',signable:true,documentId:'f1'},{postingNumber:'x',status:'scan',signable:false}],
 historical:{...confirmed,batch:{documents:[{id:'h1',state:'prepared'},{id:'h2',state:'confirmed'}]}}});
 assert.equal(r.count,5);assert.equal(r.markingCodes,10);assert.equal(r.outgoing.length,1);assert.equal(r.incomingReady,1);assert.equal(r.fbsReady.length,1);assert.equal(r.historicReady.length,1);
});
test('not available or unknown never counts but preserves independently confirmed work',()=>{
 const r=deriveActiveSignature({...base,edo:{documents:[out('ready')],sendEnabled:false},incomingConfirmed:false,fbs:null,historicalKnown:false,chz:{...base.chz,documents:[{id:'m',status:'prepared',code_count:1}]}});
 assert.equal(r.count,1);assert.equal(r.unknown,true);assert.equal(r.important,true);
 const none=deriveActiveSignature({...base,edo:null,edoKnown:false,incoming:null,incomingConfirmed:false,fbs:[{postingNumber:'p',status:'signature',signable:false,statusUnknown:true}],historical:null,historicalKnown:false});assert.equal(none.count,0);assert.equal(none.unknown,true);
});
test('an unready historical package cannot count prepared rows alongside unsettled transmission',()=>{
 const r=deriveActiveSignature({...base,historical:{...confirmed,batch:{documents:[{id:'a',state:'prepared'},{id:'b',state:'uncertain'}]}}});
 assert.equal(r.count,0);
});

test('unavailable source preserves earlier ready evidence outside actionable count; new owner starts clean',()=>{
 const ready=deriveActiveSignature({...base,edo:{documents:[out('a')],sendEnabled:true}});const held=retainLastKnownReady({},ready);assert.equal(held.unconfirmedReadyCount,0);
 const unavailable=deriveActiveSignature({...base,edo:null,edoKnown:false});const next=retainLastKnownReady(held.last,unavailable);assert.equal(unavailable.count,0);assert.equal(next.unconfirmedReadyCount,1);
 const reopened=retainLastKnownReady(next.last,deriveActiveSignature(base));assert.equal(reopened.unconfirmedReadyCount,0);assert.equal(retainLastKnownReady({},unavailable).unconfirmedReadyCount,0);
});

test('grey preview and draft-only disabled never count; enabled validated grey package counts only prepared rows',()=>{
 const d={prepared:true,signEnabled:false,sendEnabled:false,batch:{documents:Array.from({length:43},(_,i)=>({state:"prepared",id:"g"+i}))}};
 assert.equal(deriveActiveSignature({...base,historicalGrey:d}).count,0);
 const ready=deriveActiveSignature({...base,historicalGrey:{...d,signEnabled:true,sendEnabled:true}});assert.equal(ready.count,43);assert.equal(ready.historicGreyReady.length,43);
});
