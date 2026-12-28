import test from "node:test";
import assert from "node:assert/strict";
import {handleConnection,resolveVerifiedIdentity} from "./tochka-logic.mjs";
const customerCode="123456789",taxCode="123456789012",clientId="mock-client";
const token=Buffer.from(JSON.stringify({alg:"RS256"})).toString("base64url")+"."+Buffer.from(JSON.stringify({client_id:clientId})).toString("base64url")+"."+Buffer.from("not-a-real-token").toString("base64url");
const input={action:"tochka_verify_and_save",token,clientId};
const company={Data:{Customer:[{customerType:"Business",taxCode,customerCode}]}};
const merchant={Data:{Retailer:[{merchantId:"123456789012345",status:"REG",isActive:true}]}};
const req=(b)=>new Request("https://local.invalid",{method:"POST",body:JSON.stringify(b)});
function deps({auth=200,responses=[company,merchant],stored=null,saveError=false}={}){
 const calls=[],saves=[];
 return {calls,saves,authorize:async()=>auth,expectedTaxCode:taxCode,getStatus:async()=>stored,
 fetcher:async(url,opts)=>{calls.push({url,method:opts.method,redirect:opts.redirect,token:opts.headers.Authorization});const value=responses.shift();return typeof value==="number"?new Response("provider-private-error", {status:value}):new Response(JSON.stringify(value));},
 save:async(s,id)=>{saves.push({s,id});if(saveError)throw Error("never echo "+token);return {verified_at:"2026-12-28T10:00:00.000Z",merchant_count:s.merchantIds.length}}
}
}
test("owner verified only; exactly two allowlisted GETs and one encrypted-storage adapter",async()=>{
 const d=deps();const r=await handleConnection(req(input),d);
 assert.equal(r.status,200);assert.equal(r.body.configured,true);assert.equal(r.body.paymentsEnabled,false);assert.equal(r.body.webhooksEnabled,false);
 assert.deepEqual(d.calls.map(c=>[c.url,c.method,c.redirect]),[["https://enter.tochka.com/uapi/open-banking/v1.0/customers","GET","error"],["https://enter.tochka.com/uapi/acquiring/v1.0/retailers?customerCode=123456789","GET","error"]]);
 assert.equal(d.saves.length,1);assert.equal(d.saves[0].s.token,token);assert.equal(d.saves[0].id,null);
 for(const secret of [token,clientId,customerCode,"123456789012345",taxCode])assert.ok(!JSON.stringify(r).includes(secret));
});
test("nonowner and anonymous never read storage, bank or persist",async()=>{for(const auth of [401,403]){const d=deps({auth});d.getStatus=async()=>{throw Error("unreachable")};const r=await handleConnection(req(input),d);assert.equal(r.status,auth);assert.equal(d.calls.length,0);assert.equal(d.saves.length,0)}});
test("status never calls bank or reads secret",async()=>{const d=deps({stored:{id:"hidden",verified_at:"2026-12-28T10:00:00Z",merchant_count:2,unexpected:token}});const r=await handleConnection(req({action:"tochka_status"}),d);assert.equal(r.status,200);assert.equal(r.body.merchantCount,2);assert.equal(d.calls.length,0);assert.equal(d.saves.length,0);assert.ok(!JSON.stringify(r).includes(token));assert.ok(!JSON.stringify(r).includes("hidden"))});
test("invalid, mismatched client id, unknown commands or extra parameters fail before bank",async()=>{for(const body of [{...input,clientId:"different"},{...input,token:"secret"},{...input,linkUrl:"https://elsewhere"},{action:"create_payment"},{action:"refund"},{action:"webhook"},{action:"tochka_status",token}]){const d=deps();const r=await handleConnection(req(body),d);assert.equal(r.status,400);assert.equal(d.calls.length,0);assert.equal(d.saves.length,0);assert.ok(!JSON.stringify(r).includes(token))}});
test("wrong company, wrong retailer, duplicate retailer, and rejected API never replace key",async()=>{for(const responses of [[{Data:{Customer:[{customerType:"Business",taxCode:"987654321012",customerCode}]}},merchant],[company,{Data:{Retailer:[{merchantId:"123456789012345",status:"REG",isActive:false}]}}],[company,{Data:{Retailer:[...merchant.Data.Retailer,...merchant.Data.Retailer]}}],[403],[company,429],[company,404],[company,{message:token}]]){const d=deps({responses});const r=await handleConnection(req(input),d);assert.notEqual(r.status,200);assert.equal(d.saves.length,0);assert.ok(!JSON.stringify(r).includes(token));assert.ok(!JSON.stringify(r).includes("provider-private-error"))}});
test("atomic replacement expected ID, storage errors sanitized",async()=>{const stored={id:"old-id",verified_at:"2026-12-20T10:00:00Z",merchant_count:1}; const d=deps({stored});assert.equal((await handleConnection(req(input),d)).status,200);assert.equal(d.saves[0].id,"old-id");const bad=deps({saveError:true});const r=await handleConnection(req(input),bad);assert.equal(r.status,503);assert.ok(!JSON.stringify(r).includes(token))});

test("identity requires one active admin matching prior owner and unique evidenced company, denies incomplete/multiple/mismatch",()=>{const owner="synthetic-owner";const set=data=>({data,count:data.length});const a=set([{auth_user_id:owner,app_role:"admin",is_active:true}]);const o=set([{owner_id:owner}]);const c=set([{seller_inn:taxCode}]);assert.deepEqual(resolveVerifiedIdentity(owner,a,o,c),{taxCode});assert.equal(resolveVerifiedIdentity("other",a,o,c),null);assert.equal(resolveVerifiedIdentity(owner,set([]),o,c),null);assert.equal(resolveVerifiedIdentity(owner,set([...a.data,...a.data]),o,c),null);assert.equal(resolveVerifiedIdentity(owner,a,set([{owner_id:"other"}]),c),null);assert.equal(resolveVerifiedIdentity(owner,a,set([]),c),null);assert.equal(resolveVerifiedIdentity(owner,a,o,set([{seller_inn:taxCode},{seller_inn:"987654321012"}])),null);assert.equal(resolveVerifiedIdentity(owner,a,o,{...c,count:2}),null);assert.equal(resolveVerifiedIdentity(owner,a,o,set([])),null);});
