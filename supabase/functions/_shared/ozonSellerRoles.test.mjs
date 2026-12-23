import test from "node:test";
import assert from "node:assert/strict";
import {readSellerRoles,sameSellerRights} from "./ozonSellerRoles.mjs";
const creds={clientId:"123",apiKey:"secret"},now=()=>new Date("2026-12-23");
const fixture=(roles,expiry="2027-01-10T00:00:00Z")=>async(url,init)=>{
 assert.equal(url,"https://api-seller.ozon.ru/v1/roles");
 assert.equal(init.method,"POST");assert.equal(init.headers["Api-Key"],"secret");
 return new Response(JSON.stringify({roles,expires_at:expiry}));
};
test("actual expiry and equal grants ignore ordering",async()=>{
 const a=await readSellerRoles(creds,fixture([{name:"a",methods:["b","a"]},{name:"c"}]),undefined,now);
 const b=await readSellerRoles(creds,fixture([{name:"c"},{methods:["a","b"],name:"a"}],"2027-03-23T00:00:00Z"),undefined,now);
 assert.equal(a.expiry,"2027-01-10");assert.equal(b.expiry,"2027-03-23");assert.ok(sameSellerRights(a,b));assert.ok(!JSON.stringify(b).includes("secret"));
});
test("expired, missing grants and missing roles rejected",async()=>{
 assert.equal(await readSellerRoles(creds,fixture([], "2027-03-23T00:00:00Z"),undefined,now),null);
 assert.equal(await readSellerRoles(creds,fixture([{name:"a"}],"2026-12-22"),undefined,now),null);
 const a=await readSellerRoles(creds,fixture([{name:"a",methods:["a","b"]}]),undefined,now);
 const b=await readSellerRoles(creds,fixture([{name:"a",methods:["a"]}]),undefined,now);
 assert.equal(sameSellerRights(a,b),false);
});

test("new permissions may be granted, but existing methods may not disappear",async()=>{
 const a=await readSellerRoles(creds,fixture([{name:"a",methods:["x"]}]),undefined,now);
 const b=await readSellerRoles(creds,fixture([{name:"a",methods:["x","y"]},{name:"new"}]),undefined,now);
 assert.ok(sameSellerRights(a,b));assert.equal(sameSellerRights(b,a),false);
});
