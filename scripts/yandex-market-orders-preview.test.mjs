import test from 'node:test';
import assert from 'node:assert/strict';
import {createMarketReader,readOrders,SHOP} from '../supabase/functions/yandex-market-readonly/logic.mjs';
const key='mock-order-preview-never-real';
const now=new Date('2026-12-25T10:00:00Z');
const sample=(id,offerId,extra={})=>({orderId:id,campaignId:SHOP.campaignId,programType:'FBS',fake:false,status:'PROCESSING',creationDate:'2026-12-24T01:00:00Z',updateDate:'2026-12-24T01:00:00Z',buyer:{phone:'private-phone'},delivery:{address:'private-address'},items:[{id:id*10,offerId,count:2,instances:[{cis:'private-CIS'}]}],...extra});
const response=(x,status=200)=>new Response(JSON.stringify(x),{status});
function fixture({wrongScope=false,duplicate=false,denied=false,empty=false,loop=false}={}){const paths=[];return {paths,fetcher:async(url,options)=>{const u=new URL(url);paths.push(u.pathname);assert.equal(u.origin,'https://api.partner.market.yandex.ru');assert.equal(options.headers['Api-Key'],key);assert.equal(options.redirect,'error');if(u.pathname==='/v2/campaigns'){assert.equal(options.method,'GET');return response({campaigns:[{id:SHOP.campaignId,business:{id:SHOP.businessId},placementType:'FBS'}]})}
 assert.equal(u.pathname,`/v1/businesses/${SHOP.businessId}/orders`);assert.equal(options.method,'POST');assert.deepEqual(JSON.parse(options.body),{campaignIds:[SHOP.campaignId],programTypes:['FBS'],fake:false,dates:{creationDateFrom:'2026-11-26',creationDateTo:'2026-12-25'}});
 if(denied)return response({},403);if(empty)return response({orders:[]});
 if(!u.searchParams.get('pageToken'))return response({orders:[sample(1,'sal-001',wrongScope?{campaignId:1}:{}),sample(2,'led-audi')],paging:{nextPageToken:'next'}});
 return response({orders:[sample(duplicate?1:3,'BINI-black-54')],paging:loop?{nextPageToken:'next'}:{}});
 }}}
test('all recent FBS orders, two pages, exact read endpoint, sanitized output',async()=>{const f=fixture();const r=await readOrders(createMarketReader(key,f.fetcher),now);assert.equal(r.orders.length,3);assert.deepEqual(r.orders.map(o=>o.lines[0].offerId),['sal-001','led-audi','BINI-black-54']);assert.equal(r.writes,false);assert.equal(r.readOnly,true);assert.equal(f.paths.length,3);assert(!JSON.stringify(r).includes('private-'));assert.deepEqual(r.period,{from:'2026-11-26',to:'2026-12-25'});});
test('verified empty is zero, denied and partial results never return empty',async()=>{const f=fixture({empty:true});assert.deepEqual((await readOrders(createMarketReader(key,f.fetcher),now)).orders,[]);for(const [flag,code] of [['wrongScope','order_scope_or_shape_invalid'],['duplicate','order_scope_or_shape_invalid'],['denied','permission_denied'],['loop','pagination_loop']]){const f=fixture({[flag]:true});await assert.rejects(readOrders(createMarketReader(key,f.fetcher),now),e=>e.code===code)}});
