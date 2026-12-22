import test from "node:test";
import assert from "node:assert/strict";
import {handleReadOnlyAuth,maskConfiguration,LIVE_BASE} from "./logic.mjs";
const uuid="11111111-2222-3333-4444-555555555555",token="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",expireDate=new Date(Date.now()+36e5).toISOString();
test("only exact live GIS challenge",async()=>{
 const r=await handleReadOnlyAuth({action:"challenge",url:"https://evil.example"},async(url,o)=>{assert.equal(url,LIVE_BASE+"/auth/key");assert.equal(o.method,"GET");return Response.json({uuid,data:"TEST"});});
 assert.equal(r.mode,"production_readonly");assert.equal(r.uuid,uuid);
});
test("new UUID token only reads balances, secret never returned",async()=>{
 const calls=[];
 const result=await handleReadOnlyAuth({action:"signin",uuid,signature:"YQ==",omsConnection:"old",inn:"123456789012"},async(url,o)=>{
  calls.push(url);if(url.endsWith("/auth/simpleSignIn")){assert.deepEqual(JSON.parse(o.body),{uuid,data:"YQ==",unitedToken:true,inn:"123456789012"});return Response.json({token:"SECRET",uuidToken:token,expireDate});}
  assert.equal(url,LIVE_BASE+"/elk/product-groups/balance/all");assert.equal(o.method,"GET");assert.equal(o.headers.Authorization,"Bearer "+token);
  return Response.json([{balance:12345,productGroupId:3,organisationId:999},{productGroupId:8}]);
 });
 assert.deepEqual(calls,[LIVE_BASE+"/auth/simpleSignIn",LIVE_BASE+"/elk/product-groups/balance/all"]);
 assert.deepEqual(result.balances,[{productGroupId:3,balanceKopecks:12345},{productGroupId:8,balanceKopecks:null}]);assert.equal(result.connected,true);
 assert.ok(!JSON.stringify(result).includes(token)&&!JSON.stringify(result).includes("SECRET")&&!JSON.stringify(result).includes("999"));
});
test("balance failure does not invalidate proven login",async()=>{
 const r=await handleReadOnlyAuth({action:"signin",uuid,signature:"YQ=="},async(url)=>url.endsWith("/auth/simpleSignIn")?Response.json({uuidToken:token,expireDate}):Response.json({}, {status:403}));
 assert.equal(r.connected,true);assert.equal(r.balances,null);assert.match(r.balanceError,/403/);
});
test("never allow SUZ token, stock moves, document or catalog writes",async()=>{
 let calls=0;const f=async()=>{calls++;return Response.json({});};
 for(const action of ["signin_suz","submit_suz_order","doc/create","send_upd","save_mapping","order","config_status"])await assert.rejects(handleReadOnlyAuth({action},f));
 assert.equal(calls,0);
});
test("configuration never returns raw IDs or tokens",()=>{
 const s=maskConfiguration({oms_id:"first-12345",oms_connection:"conn-54321",client_token:"SECRET",gis_token:"SECRET2"});
 assert.equal(s.configured,true);assert.equal(s.omsIdHint,"••••2345");assert.equal(s.connectionHint,"••••4321");assert.ok(!JSON.stringify(s).includes("SECRET")&&!JSON.stringify(s).includes("first"));
});
