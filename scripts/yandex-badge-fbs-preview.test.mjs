// Runs the actual TypeScript preview entrypoint with a fake Supabase and Market transport.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const current=new URL("../supabase/functions/yandex-badge-fbs-preview/index.ts",import.meta.url);
const logic=new URL("../supabase/functions/yandex-badge-fbs/logic.mjs",import.meta.url);
const skus=["led-amg","led-audi","led-bmw","led-changan","led-chery","led-chevrolet","led-exeed","led-eye","led-ford","led-geely","led-great-wall","Led-gti","led-haval","led-honda","led-hyundai","led-jetour","led-kia","led-lada","led-lexus","led-lifan","led-mazda","led-mercedes","led-mitsubishi","led-nissan","led-omoda","led-opel","led-peugeot","led-renault","led-RS Line","led-skoda","led-sline","led-subaru","led-suzuki","led-tank","led-toyota","led-volvo","led-vw","led-жигули"];
const items=skus.map((article,i)=>({id:"id"+i,article,name:article,item_type:"resale_product",is_active:true}));
const now=new Date().toISOString();
const dbCalls=[],marketCalls=[];
const data={
 items,
 warehouses:[{id:"primary",code:"PRIMARY",is_active:true},{id:"ozon",code:"OZON_FBS",is_active:true}],
 ozon_fbs_publish_runs:[{id:"run",seller_client_id:"2755428",warehouse_id:"1020005000144499",fetched_at:now,created_at:now}],
 ozon_fbs_publish_rows:items.map((i,index)=>({id:"r"+index,run_id:"run",kind:"resale_product",article:i.article,item_id:i.id,remote_free:index<17?2:0,remote_reserved:0})),
 stock_available_by_warehouse:items.map((i,index)=>({item_id:i.id,item_type:"resale_product",warehouse_id:"primary",quantity_on_hand:index<17?2:0,quantity_reserved:0,quantity_available:index<17?2:0}))
};
function from(t){
 assert.ok(Object.hasOwn(data,t),t);dbCalls.push(t);let rows=[...data[t]],one=false;
 const q={select(){return q},eq(k,v){rows=rows.filter(x=>x[k]===v);return q},ilike(k,v){assert.equal(v,"led-%");rows=rows.filter(x=>String(x[k]).toLowerCase().startsWith("led-"));return q},in(k,v){rows=rows.filter(x=>v.includes(x[k]));return q},order(){return q},range(a,b){rows=rows.slice(a,b+1);return q},limit(n){rows=rows.slice(0,n);return q},single(){one=true;return q},maybeSingle(){one=true;return q},then(resolve){return Promise.resolve({data:one?rows[0]??null:rows,error:null}).then(resolve)}};
 return q;
}
let handler;
const originalFetch=globalThis.fetch,originalDeno=globalThis.Deno;
globalThis.__mockCreateClient=()=>({from});
globalThis.Deno={env:{get:(k)=>({SUPABASE_SERVICE_ROLE_KEY:"fixture-service",YANDEX_MARKET_API_KEY:"fixture-read",SUPABASE_URL:"https://fixture.invalid"}[k])},serve:(fn)=>{handler=fn}};
globalThis.fetch=async(url,init)=>{
 const u=new URL(url);assert.equal(u.origin,"https://api.partner.market.yandex.ru");assert.equal(init.headers["Api-Key"],"fixture-read");assert.equal(init.redirect,"error");
 const body=init.body?JSON.parse(init.body):null;
 marketCalls.push({path:u.pathname,method:init.method,body});
 const result=x=>new Response(JSON.stringify({status:"OK",result:x}),{status:200});
 if(u.pathname==="/v2/campaigns")return new Response(JSON.stringify({campaigns:[{id:143647382,business:{id:199065450},placementType:"FBS"}]}));
 if(u.pathname==="/v3/businesses/199065450/warehouses")return result({warehouses:[{id:1745795,models:[{campaignId:143647382,placementType:"FBS"}]}]});
 if(u.pathname==="/v2/campaigns/143647382/offers"){assert.equal(body.offerIds.length,38);return result({offers:body.offerIds.slice(0,26).map(offerId=>({offerId,status:"PUBLISHED",errors:[]}))})}
 if(u.pathname==="/v3/businesses/199065450/offers/stocks"){assert.equal(body.partnerWarehouseId,1745795);return result({partnerWarehouseId:1745795,offers:body.offerIds.slice(0,26).map(offerId=>({offerId,stocks:[{type:"AVAILABLE",count:0},{type:"FREEZE",count:0}]}))})}
 if(u.pathname==="/v1/businesses/199065450/orders"){assert.deepEqual(body.campaignIds,[143647382]);return new Response(JSON.stringify({orders:[{orderId:101,campaignId:143647382,programType:"FBS",fake:false,creationDate:now,updateDate:now,status:"PROCESSING",items:[{id:1,offerId:"led-audi",count:1}],buyer:{name:"DO_NOT_LEAK"},delivery:{address:"DO_NOT_LEAK"}}]}))}
 throw Error("unapproved transport "+url);
};
const src=readFileSync(current,"utf8").replace(/import \{createClient\} from '[^']+';/,"const createClient=globalThis.__mockCreateClient;").replace("'../yandex-badge-fbs/logic.mjs'",JSON.stringify(logic.href));
const compiled=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}});
if(compiled.diagnostics?.length)throw Error("preview TS transpile failed");
await import("data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64"));
const request=(action,auth=true)=>new Request("https://fixture.invalid",{method:"POST",headers:auth?{authorization:"Bearer fixture-service"}:{},body:JSON.stringify({action})});
test("actual preview Edge entrypoint lists all 38 despite only 26 remote exact offers; no write calls",async()=>{
 const r=await handler(request("preview"));assert.equal(r.status,200);const body=await r.json();
 assert.equal(body.mode,"preview_only");assert.equal(body.count,38);assert.equal(body.matched,26);assert.equal(body.positive,17);assert.equal(body.primaryFree,34);assert.equal(body.writeEnabled,false);
 assert.ok(body.rows.every(x=>!x.wouldSend&&x.proposedLiveTarget===0));assert.ok(body.rows.some(x=>x.blocker==="market_exact_mapping_missing"));
 assert.ok(!marketCalls.some(x=>/update|delete|price/.test(x.path)));
 assert.ok(!dbCalls.some(x=>x.startsWith("yandex_badge_fbs_")));
});
test("actual preview orders sanitized, no buyer data; reject publishing and unauthenticated requests",async()=>{
 const r=await handler(request("orders_preview"));assert.equal(r.status,200);const body=await r.json();
 assert.equal(body.mode,"orders_preview");assert.equal(body.orders.length,1);assert.equal(body.orders[0].state,"reserve");
 assert.ok(!JSON.stringify(body).includes("DO_NOT_LEAK"));assert.equal(body.writes,false);
 const old=marketCalls.length;
 assert.equal((await handler(request("publish"))).status,400);assert.equal((await handler(request("sync"))).status,400);assert.equal((await handler(request("preview",false))).status,401);assert.equal(marketCalls.length,old);
});
test.after(()=>{globalThis.fetch=originalFetch;globalThis.Deno=originalDeno;delete globalThis.__mockCreateClient;});
