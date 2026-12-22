import test from "node:test";
import assert from "node:assert/strict";
import {handleAuthTest,TEST_BASE} from "./logic.mjs";
const uuid="11111111-2222-3333-4444-555555555555";
const token="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const expireDate=new Date(Date.now()+36e5).toISOString();
test("challenge only calls official sandbox",async()=>{
 const r=await handleAuthTest({action:"challenge",url:"https://markirovka.crpt.ru"},async(url,options)=>{
 assert.equal(url,TEST_BASE+"/auth/key");assert.equal(options.method,"GET");assert.equal(options.redirect,"error");
 return Response.json({uuid,data:"TEST-ONLY"});
 });assert.deepEqual(r,{mode:"sandbox",uuid,data:"TEST-ONLY"});
});
test("signin requests UUID and never returns a token or signature",async()=>{
 const r=await handleAuthTest({action:"signin",uuid,signature:"YQ==",inn:"123456789012"},async(url,o)=>{
 assert.equal(url,TEST_BASE+"/auth/simpleSignIn");assert.deepEqual(JSON.parse(o.body),{uuid,data:"YQ==",inn:"123456789012",unitedToken:true});
 return Response.json({token:"SECRET",uuidToken:token,expireDate});
 });assert.deepEqual(r,{mode:"sandbox",connected:true,expiresAt:expireDate});assert.ok(!JSON.stringify(r).includes(token));
});
test("no other actions, no malformed signature, no expired token",async()=>{
 let calls=0;const f=async()=>{calls++;return Response.json({});};
 for(const action of ["order","send_upd","doc/create","status","save_mapping","production_signin"])await assert.rejects(handleAuthTest({action},f));
 await assert.rejects(handleAuthTest({action:"signin",uuid,signature:"not base64"},f));assert.equal(calls,0);
 await assert.rejects(handleAuthTest({action:"signin",uuid,signature:"YQ=="},async()=>Response.json({uuidToken:token,expireDate:"2000-01-01T00:00:00Z"})));
});
test("upstream errors never echo credentials",async()=>{
 await assert.rejects(handleAuthTest({action:"signin",uuid,signature:"YQ=="},async()=>Response.json({error_message:"SECRET",token}, {status:403})),e=>e.message.includes("HTTP 403")&&!e.message.includes("SECRET")&&!e.message.includes(token));
});
