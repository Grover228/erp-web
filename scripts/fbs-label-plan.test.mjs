import test from 'node:test';import assert from 'node:assert/strict';
import {buildLabelPlan,singleShippingFooter} from '../supabase/functions/ozon-fbs-orders/label-plan.mjs';
const posts=[{posting_number:'0183321160-0191-1',products:[{offer_id:'sal-005',quantity:1}]},{posting_number:'71455194-0132-1',products:[{offer_id:'led-audi',quantity:1}]},{posting_number:'0178365444-0148-3',products:[{offer_id:'led-mitsubishi',quantity:1}]}];
const rows={products:[{article:'sal-005',is_active:true},{article:'sal-001',is_active:true}],items:[{article:'led-audi',barcode:'2042287999774',item_type:'resale_product',is_active:true},{article:'led-mitsubishi',barcode:'2042287999668',item_type:'resale_product',is_active:true}]};
const db=(data=rows)=>({from:table=>({select:()=>({in:async (_,args)=>({data:data[table].filter(r=>args.includes(r.article)),error:null})})})});
const api=async(_,{offer_id})=>({items:offer_id.map(x=>({offer_id:x,barcodes:[rows.items.find(r=>r.article===x)?.barcode??'']}))});
const validate=x=>{assert.match(x,/^\d{13}$/)};
const plan=(p=posts,d=db(),a=api)=>buildLabelPlan(d,a,p,validate,()=>undefined);
test('real mixed three shipments: exact five pages, two EAN + three Ozon (plan)',async()=>{const r=await plan();assert.equal(r.productCount,2);assert.equal(r.shippingOnlyCount,1);assert.deepEqual(r.orders.map(o=>o.items.length),[0,1,1]);assert.deepEqual(r.orders.map(o=>o.number),posts.map(p=>p.posting_number));});
test('SAL-001 without item barcode, product-only mapping, no EAN',async()=>{const r=await plan([{posting_number:'111-222-1',products:[{offer_id:'sal-001',quantity:3}]}]);assert.equal(r.productCount,0);assert.equal(r.shippingOnlyCount,3);assert.deepEqual(r.orders[0].items,[]);});
test('unknown own goods do not silently bypass EAN/marking',async()=>{await assert.rejects(()=>plan([{posting_number:'111-222-1',products:[{offer_id:'hat-54',quantity:1}]}]),/перепродажу/);});
test('missing own product fails closed',async()=>{await assert.rejects(()=>plan(posts,db({...rows,products:[]})),/активное изделие/);});
test('unmatched badge barcode still rejects whole request',async()=>{await assert.rejects(()=>plan(posts,db(),async(_,{offer_id})=>({items:offer_id.map(x=>({offer_id:x,barcode:'bad'}))})),/не подтверждён/);});
test('bad quantity fails; identical shipping-only and resale in one posting permitted',async()=>{let p=[{posting_number:'111-222-1',products:[{offer_id:'sal-005',quantity:0}]}];await assert.rejects(()=>plan(p),/Неверное количество/);const r=await plan([{posting_number:'111-222-1',products:[{offer_id:'sal-005',quantity:2},{offer_id:'led-audi',quantity:1}]}]);assert.equal(r.productCount,1);assert.equal(r.shippingOnlyCount,2);assert.equal(r.orders.length,1);});

test('transport footer only for one selling unit, precise SKU/offer, exact parcel',()=>{
const p={products:[{offer_id:'sal-001',sku:123,quantity:1}],scanit:'ii12345678901'};
const r=[{offer_id:'sal-001',sources:[{sku:123}]}];
assert.deepEqual(singleShippingFooter(p,r),{text:'SAL-001 · 3 ШТ.',sku:'123',parcel:'ii12345678901'});
for(const bad of [{...p,products:[{...p.products[0],quantity:2}]},{...p,products:[p.products[0],p.products[0]]},{...p,products:[{...p.products[0],sku:345}]},{...p,scanit:'bad'},{...p,products:[{...p.products[0],offer_id:'unknown'}]}])assert.equal(singleShippingFooter(bad,r),null);
assert.equal(singleShippingFooter(p,[...r,...r]),null);
assert.equal(singleShippingFooter({...p,products:[{offer_id:'sal-005',quantity:1,sku:124}]},[{offer_id:'sal-005',sku:124}]).text,'SAL-005 · 5 ШТ.');
});
