import test from 'node:test';import assert from 'node:assert/strict';
import {createFbsReadCache,createFbsRefreshClock,FBS_BACKGROUND_INTERVAL_MS,requestKey,withMirrorFreshness} from '../src/integrations/fbsBackgroundCore.mjs';
test('one shared in-flight background request across dashboard, bell, signature; cached focus',async()=>{
 let now=0,calls=0;const c=createFbsReadCache({now:()=>now});c.useScope('a');const run=async()=>++calls;
 assert.deepEqual(await Promise.all([c.read('dashboard',run),c.read('dashboard',run),c.read('dashboard',run)]),[1,1,1]);
 now=599999;assert.equal(await c.read('dashboard',run),1);now=600000;assert.equal(await c.read('dashboard',run),2);
 assert.equal(await c.read('dashboard',run,{force:true}),3);
});
test('scope change invalidates old data; stale inflight response cannot seed new session',async()=>{
 const c=createFbsReadCache();c.useScope('a');let complete;const old=c.read('k',()=>new Promise(r=>complete=r));await Promise.resolve();c.useScope('b');assert.equal(await c.read('k',async()=>2),2);complete(1);assert.equal(await old,1);assert.equal(await c.read('k',async()=>3),2);c.useScope(null);assert.equal(await c.read('k',async()=>4),4);
});
test('only one 10 minute timer, hidden does not fire, manual/explicit force immediate',()=>{
 let active=0,tick,cleared=0,visible=true,n=0,intervals=0;
 const clock=createFbsRefreshClock({visible:()=>visible,setTimer:(fn,ms)=>{assert.equal(ms,FBS_BACKGROUND_INTERVAL_MS);active++;tick=fn;return 1},clearTimer:()=>cleared++,onInterval:()=>intervals++});
 const a=clock.subscribe(()=>n++),b=clock.subscribe(()=>n++);assert.equal(active,1);tick();assert.equal(n,2);assert.equal(intervals,1);visible=false;tick();assert.equal(n,2);assert.equal(intervals,1);a();b();assert.equal(cleared,1);
});
test('periodic expiry overcomes auth/network delay, preserves pending and canonical marking order',async()=>{
 let now=0,calls=0;const c=createFbsReadCache({now:()=>now});const run=async()=>++calls;
 assert.equal(requestKey({action:'marking_tasks',postingNumbers:['2','1','2']}),requestKey({action:'marking_tasks',postingNumbers:['1','2']}));
 now=40;await c.read('a',run);now=600000;c.expire();assert.deepEqual(await Promise.all([c.read('a',run),c.read('a',run)]),[2,2]);
 let finish;const p=c.read('b',()=>new Promise(r=>finish=r));await Promise.resolve();c.expire();const q=c.read('b',run);finish(9);assert.deepEqual(await Promise.all([p,q]),[9,9]);
});

test("cached mirror never extends authority freshness",()=>{const v={data:{fresh:true,refreshedAt:"2026-12-29T10:00:00Z"}};assert.equal(withMirrorFreshness(v,Date.parse("2026-12-29T10:30:00Z")).data.fresh,true);assert.equal(withMirrorFreshness(v,Date.parse("2026-12-29T10:30:01Z")).data.fresh,false);assert.equal(v.data.fresh,true)});
