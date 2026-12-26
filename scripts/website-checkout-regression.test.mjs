import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../storefront/shop/delivery-pickup.mjs',import.meta.url),'utf8');
const source=src.slice(src.indexOf(' async function calculate(){'),src.indexOf(' function citySuggestions(){'));
const fixture=new Function('api','fetch','getSession','Date',`
let quoteGeneration=0,quote=null,quoteSig='',statusPromise=null,statusAt=0,cityPromise=null,cities=[],apiState={pointsEnabled:false,quoteEnabled:true,phoneVerificationEnabled:true,draftEnabled:true},selected={id:'123'},ownerPilot=false,consent=true,cartRevision=1;
const fields={};const $=id=>fields[id]??={};
function canCalculate(){return consent&&apiState.quoteEnabled};function cartLines(){return [{id:'wipes-3',quantity:cartRevision}]};function sig(){return String(cartRevision)};function messageRu(s){return s};function showQuote(){};function clearQuote(){quote=null;quoteGeneration++}
`+source+`
return {calculate,refreshStatus,loadCities,revoke:()=>{consent=false;clearQuote()},changeCart:()=>{cartRevision++;clearQuote()},canCalculate}
`);
const state={pointsEnabled:true,quoteEnabled:true,phoneVerificationEnabled:true,draftEnabled:true};
const denied={pointsEnabled:false,quoteEnabled:false,phoneVerificationEnabled:false,draftEnabled:false};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
test('status coalesces slow requests, caches only successful result, invalidates stale gates and retries',async()=>{
 let now=1000,calls=0;const a=deferred(),b=deferred();const f=fixture(()=>[a.promise,b.promise,Promise.resolve(state)][calls++],null,null,{now:()=>now});
 const x=f.refreshStatus();now+=31000;const y=f.refreshStatus();assert.equal(calls,1);a.resolve(state);assert.deepEqual(await x,state);assert.deepEqual(await y,state);
 now+=29999;assert.deepEqual(await f.refreshStatus(),state);assert.equal(calls,1);
 now+=2;const fail=f.refreshStatus();assert.equal(calls,2);b.reject(Error('network'));assert.deepEqual(await fail,denied);assert.equal(f.canCalculate(),false);
 assert.deepEqual(await f.refreshStatus(),state);assert.equal(calls,3);
});
test('failed city lookup retries',async()=>{
 let calls=0;const f=fixture(null,async()=>++calls===1?{ok:false}:{ok:true,json:async()=>[['Саранск',1,2]]},null,Date);
 assert.deepEqual(await f.loadCities(),[]);assert.equal((await f.loadCities()).length,1);assert.equal(calls,2);
});
for(const change of ['revoke','changeCart'])test('pending session + '+change+' sends no quote',async()=>{
 let calls=0;const wait=deferred();const f=fixture(async()=>{calls++;return {}},null,()=>wait.promise,Date);
 const pending=f.calculate();f[change]();wait.resolve({access_token:'fixture',user:{phone_confirmed_at:'fixture'}});await pending;assert.equal(calls,0);
});
