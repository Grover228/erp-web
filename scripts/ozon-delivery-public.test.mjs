import {test} from 'node:test';import assert from 'node:assert/strict';
import {pricing,validViewport,verifiedCustomer,customerQuote} from '../supabase/functions/ozon-delivery-readonly/public.mjs';
import {readFileSync} from 'node:fs';
test('only whitelisted actual storefront prices, no client total accepted',()=>{
 assert.equal(pricing([{id:'wipes-3',quantity:1,price:1}]),13900);
 assert.equal(pricing([{id:'wipes-5',quantity:2}]),45200);
 assert.throws(()=>pricing([{id:'dress',quantity:1}]));assert.throws(()=>pricing([{id:'wipes-3',quantity:21}]));assert.throws(()=>pricing([{id:'wipes-3',quantity:1},{id:'wipes-3',quantity:1}]));
});
test('bounded map coordinates and zoom',()=>{
 assert.deepEqual(validViewport(54.1832,45.1753,15),{lat:54.183,long:45.175,zoom:15});
 assert.throws(()=>validViewport(91,0,15));assert.throws(()=>validViewport(55,37,0));assert.throws(()=>validViewport('55',37,15));
});
test('only real confirmed customer phone accepted; metadata cannot impersonate',async()=>{
 const token='synthetic.token.valid.signature';
 const fake=(body)=>async()=>Response.json(body);
 assert.equal(await verifiedCustomer(token,fake({id:'test',user_metadata:{phone:'70000000000',phone_confirmed_at:'2026-12-24'}})),null);
 assert.equal(await verifiedCustomer(token,async()=>new Response('',{status:401})),null);
 const user=await verifiedCustomer(token,fake({id:'test',phone:'70000000000',phone_confirmed_at:'2026-12-24T00:00:00Z'}));assert.deepEqual(user,{id:'test',phone:'70000000000'});
});
test('quote without verified session/consent cannot call Ozon',async()=>{
 const getAccess=()=>{throw Error('must not call token')};
 let r=await customerQuote({pointId:1,lines:[{id:'wipes-3',quantity:1}],skuMap:{'wipes-3':6693390039},phoneConsent:true,verifiedUser:null,getAccess});
 assert.equal(r.status,401);
 r=await customerQuote({pointId:1,lines:[],skuMap:{},phoneConsent:false,verifiedUser:{id:'test',phone:'70000000000'},getAccess});assert.equal(r.status,401);
 r=await customerQuote({pointId:1,lines:[{id:'wipes-3',quantity:1}],skuMap:{'wipes-3':6693390039},phoneConsent:true,verifiedUser:{id:'test',phone:'70000000000'},getAccess,allowQuote:()=>false});assert.equal(r.status,429);
});
test('public Vercel gateway cannot route pilot actions or arbitrary phones',()=>{
 const x=readFileSync('api/ozon-delivery.js','utf8');
 assert.match(x,/\['status','points','quote','owner-status','owner-quote'\]/);assert.ok(!x.includes('quote-pilot'));assert.ok(!x.includes('body.testPhone'));assert.ok(x.includes('x-ss-customer-token'));
});
test('city search dataset is real and includes requested cities',()=>{
 const cities=JSON.parse(readFileSync('storefront/shop/cities-ru.json','utf8'));
 assert.ok(cities.length>4900);for(const city of ['Саранск','Москва','Екатеринбург','Новосибирск'])assert.ok(cities.some(c=>c[0]===city));
});
