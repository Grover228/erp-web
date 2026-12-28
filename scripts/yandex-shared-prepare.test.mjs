import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareShared} from '../supabase/functions/yandex-badge-control/prepare.mjs';
const ordinary=["led-жигули","led-subaru","led-vw","led-hyundai","led-sline","led-suzuki","led-renault","led-honda","led-mazda","led-kia","led-volvo","led-mercedes","led-toyota","Led-gti","led-peugeot","led-mitsubishi","led-skoda","led-opel","led-lexus","led-chevrolet","led-ford","led-audi","led-bmw","led-eye","led-amg","led-lada"];
const waiting=["led-changan","led-chery","led-exeed","led-geely","led-great-wall","led-haval","led-jetour","led-lifan","led-omoda","led-tank","led-nissan","led-RS Line"];
const qty=[10,4,0,14,2,0,25,0,0,3,14,0,1,0,0,12,9,27,2,0,5,25,0,1,0,19];
const make=(failure='')=>{
 const rows=[...ordinary.map((article,i)=>({itemId:'id'+i,article,scopeState:'active',marketStatus:qty[i]?'PUBLISHED':'NO_STOCKS',marketOfferId:article,marketReserved:0,primaryFree:qty[i],remoteFree:qty[i],ozonSku:String(1000+i),ozonSharedEnabled:qty[i]>0||article==='led-mazda',ozonLastAgreedFree:qty[i]})),...waiting.map((article,i)=>({itemId:'waiting'+i,article,scopeState:'awaiting_card',marketOfferId:null,remoteFree:null,marketReserved:null,primaryFree:0,ozonSku:null})),{itemId:'strip',article:'led-strip',scopeState:'excluded_not_badge'}];
 if(failure==='alias')rows[13].marketOfferId='led-gti';if(failure==='quantity')rows[1].remoteFree=3;
 const writes=[],reads=[],now=Date.now(),checkAt=new Date(now-(failure==='old'?121000:500)).toISOString();
 const db={functions:{invoke:async(_,arg)=>{reads.push(arg.body.action);return arg.body.action==='scope_preview'?{data:{mode:'scope_preview',writes:false,verifiedStockWriteScope:failure!=='write_permission',rows,checkedAt:checkAt}}:{data:{mode:'orders_preview',writes:false,orders:failure==='orders'?[{orderId:'real'}]:[]}}}},rpc:async(n,a)=>{writes.push({n,a});return failure==='rpc_reject'?{data:false}:{data:true}}};
 const ozonCall=async(path,body)=>{reads.push(path);if(path==='/v4/product/info/stocks'){const batch=body.filter.offer_id;return {total_items:batch.length,cursor:'',items:batch.map(article=>{const i=ordinary.indexOf(article);return {offer_id:article,product_id:2000+i,stocks:[{type:'fbs',sku:1000+i,present:failure==='aggregate_nonzero'&&i===2?1:0,reserved:0}]}})}}if(path==='/v2/product/info/stocks-by-warehouse/fbs'){const sku=Number(body.sku[0]);return failure==='target_nonzero'&&sku===1002?{products:[{sku,product_id:2002,offer_id:'led-vw',warehouse_id:1234,present:1,reserved:0,free_stock:1}],cursor:'',has_next:false}:{products:[],cursor:'',has_next:false}}throw Error('unapproved_path')};
 return {db,ozonCall,now:()=>Date.now(),writes,reads};
};
test('exact owner adoption sends 38 real raw statuses and per-legacy zero evidence once only',async()=>{
 const f=make(),r=await prepareShared(f);assert.deepEqual(r,{active:26,awaiting:12,free:173,legacyZero:9,orders:0,readOnlyMarket:true});assert.equal(f.writes.length,1);assert.equal(f.writes[0].n,'yandex_badge_shared_prepare_confirmed');assert.equal(f.writes[0].a.p_rows.length,38);assert.equal(f.writes[0].a.p_rows.find(x=>x.article==='Led-gti').marketStatus,'NO_STOCKS');assert.equal(f.reads.filter(x=>x.includes('stocks-by-warehouse')).length,9);
});
test('mismatch, permission, stale, aggregate/warehouse nonzero or new order never reaches database write',async()=>{
 for(const failure of ['alias','quantity','old','write_permission','aggregate_nonzero','target_nonzero','orders']){const f=make(failure);await assert.rejects(prepareShared(f));assert.equal(f.writes.length,0,failure)}
});
test('database reject is not reported as adoption',async()=>{const f=make('rpc_reject');await assert.rejects(prepareShared(f));assert.equal(f.writes.length,1)});
