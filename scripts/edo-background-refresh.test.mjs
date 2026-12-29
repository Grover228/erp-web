import test from 'node:test';
import assert from 'node:assert/strict';
import {createEdoSnapshot,dueIncomingRead,EDO_INCOMING_INTERVAL_MS,deferUntilNoDialog} from '../src/integrations/edoBackgroundCore.mjs';
test('incoming background metadata is visible-only every 30 minutes',()=>{
 assert.equal(EDO_INCOMING_INTERVAL_MS,1800000);assert.equal(dueIncomingRead(0,1000,false),false);assert.equal(dueIncomingRead(0,1000,true),true);
 assert.equal(dueIncomingRead(1000,1800999,true),false);assert.equal(dueIncomingRead(1000,1801000,true),true);
});
test('outgoing snapshot shares one request, subscriber does not poll, manual supersedes',async()=>{
 let now=100,calls=0;const s=createEdoSnapshot({now:()=>now});s.scope('owner');const a=[],b=[];s.subscribe(x=>a.push(x));s.subscribe(x=>b.push(x));assert.equal(calls,0);assert.deepEqual(s.get(),{result:null,error:'',checkedAt:null});
 const run=async()=>++calls;assert.deepEqual(await Promise.all([s.read(run),s.read(run)]),[1,1]);assert.equal(calls,1);assert.deepEqual(a.at(-1),b.at(-1));assert.equal(s.get().checkedAt,100);
 let finish;const old=s.read(()=>new Promise(r=>finish=r));await Promise.resolve();now=200;assert.equal(await s.read(run,{force:true}),2);finish(99);assert.equal(await old,null);assert.deepEqual(s.get(),{result:2,error:'',checkedAt:200});
});
test('failure preserves last timestamp/count, logout erases; old result cannot leak',async()=>{
 const s=createEdoSnapshot({now:()=>77});s.scope('a');await s.read(async()=>[1]);await s.read(async()=>{throw Error('offline')});assert.deepEqual(s.get(),{result:[1],error:'offline',checkedAt:77});
 let finish;const p=s.read(()=>new Promise(r=>finish=r));await Promise.resolve();s.scope(null);finish([42]);assert.equal(await p,null);assert.deepEqual(s.get(),{result:null,error:'',checkedAt:null});
});

test('one document refresh waits for active signature modal to close; repeated signed items are coalesced',()=>{
 let open=true,fn,observes=0,stops=0,calls=0;
 const d=deferUntilNoDialog(()=>calls++,{isOpen:()=>open,observe:callback=>{fn=callback;observes++;return()=>stops++}});
 d.request();d.request();d.request();assert.equal(calls,0);assert.equal(observes,1);fn();assert.equal(calls,0);open=false;fn();assert.equal(calls,1);assert.equal(stops,1);
 open=true;d.request();d.cancel();assert.equal(stops,2);
});
