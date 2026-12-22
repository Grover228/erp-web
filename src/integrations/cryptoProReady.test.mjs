import test from 'node:test';
import assert from 'node:assert/strict';
import {waitForCryptoProApi} from './cryptoProReady.mjs';

test('CryptoPro Promise resolves undefined but retains API on original object',async()=>{
 const sdk=Promise.resolve(undefined);
 sdk.CreateObjectAsync=async()=>({fixture:true});
 assert.equal(await sdk,undefined);
 const {api}=await waitForCryptoProApi(()=>sdk);
 assert.equal(api,sdk); assert.deepEqual(await api.CreateObjectAsync(),{fixture:true});
});
test('late loading SDK and certificate API are retained',async()=>{
 let sdk;
 const promise=Promise.resolve();
 promise.CreateObjectAsync=()=>null;
 setTimeout(()=>{sdk=promise},5);
 assert.equal((await waitForCryptoProApi(()=>sdk,{pollMs:2,timeoutMs:100})).api,promise);
});
test('actual rejection is not mislabeled browser rights error',async()=>{
 const sdk=Promise.reject("Native host returned error");
 sdk.CreateObjectAsync=()=>null;
 await assert.rejects(waitForCryptoProApi(()=>sdk),/Native host returned error/);
});
test('missing or stalled SDK fails closed',async()=>{
 await assert.rejects(waitForCryptoProApi(()=>undefined,{timeoutMs:5,pollMs:1}),/не загрузился/);
 await assert.rejects(waitForCryptoProApi(()=>new Promise(()=>{}),{timeoutMs:6}),/Истекло время/);
});
test('missing method is distinguished',async()=>{
 await assert.rejects(waitForCryptoProApi(()=>Promise.resolve()),/не предоставил/);
});
