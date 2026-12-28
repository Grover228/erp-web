import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {pathToFileURL} from "node:url";
import {publicationBatchPayload,publicationBatchResult,exactMarketReadback} from "../supabase/functions/yandex-badge-fbs/logic.mjs";
const req=createRequire(import.meta.url);
const ts=(await import(pathToFileURL(process.env.TYPESCRIPT_MODULE||req.resolve("typescript")).href)).default;
const originalFetch=globalThis.fetch,originalDeno=globalThis.Deno;
const source=new URL("../supabase/functions/yandex-badge-fbs/index.ts",import.meta.url),logic=new URL("../supabase/functions/yandex-badge-fbs/logic.mjs",import.meta.url);
const articles=["led-a","led-b"], items=articles.map((article,i)=>({id:"item"+i,article,name:"Шильдик "+article,item_type:"resale_product",is_active:true}));
let handler,mode,marketCalls,rpcCalls,orderReads;
const exactOrdinary=["led-жигули","led-subaru","led-vw","led-hyundai","led-sline","led-suzuki","led-renault","led-honda","led-mazda","led-kia","led-volvo","led-mercedes","led-toyota","Led-gti","led-peugeot","led-mitsubishi","led-skoda","led-opel","led-lexus","led-chevrolet","led-ford","led-audi","led-bmw","led-eye","led-amg","led-lada"];
const exactPlanned=["led-changan","led-chery","led-exeed","led-geely","led-great-wall","led-haval","led-jetour","led-lifan","led-omoda","led-tank","led-nissan","led-RS Line"];
const fullFree=[10,4,0,14,2,0,25,0,0,3,14,0,1,0,0,12,9,27,2,0,5,25,0,1,0,19];
const fullItems=[...exactOrdinary,...exactPlanned,"led-strip"].map((article,i)=>({id:"full"+i,article,name:article==="led-strip"?"Светодиодная лента":"Шильдик "+article,item_type:"resale_product",is_active:true}));
function scopeFixture(){
 const f=fixture();f.items=fullItems;f.ozon_fbs_publish_rows=[];f.stock_available_by_warehouse=fullItems.map((x,i)=>({item_id:x.id,item_type:"resale_product",warehouse_id:"primary",quantity_on_hand:fullFree[i]??0,quantity_reserved:0,quantity_available:fullFree[i]??0}));
 f.ozon_sku_mappings=fullItems.slice(0,26).map((x,i)=>({article:x.article,sku:String(1000+i)}));f.shared_fbs_catalog=[];
 return f;
}
const fixture=()=>({
 items,warehouses:[{id:"primary",code:"PRIMARY",is_active:true},{id:"ozon",code:"OZON_FBS",is_active:true}],
 ozon_fbs_publish_runs:[{id:"run",seller_client_id:"2755428",warehouse_id:"1020005000144499",fetched_at:new Date().toISOString(),created_at:new Date().toISOString()}],
 ozon_fbs_publish_rows:items.map((i,index)=>({id:"r"+index,run_id:"run",kind:"resale_product",article:i.article,item_id:i.id,remote_free:index+2,remote_reserved:0})),
 stock_available_by_warehouse:items.map((i,index)=>({item_id:i.id,item_type:"resale_product",warehouse_id:"primary",quantity_on_hand:index+3,quantity_reserved:1,quantity_available:index+2})),
 yandex_badge_fbs_control:[{campaign_id:143647382,enabled:mode!=="disabled",publish_enabled:true,exchange_mode:"shared_primary",tax_regime:mode==="tax_missing"?null:"USN",tax_confirmed_at:mode==="tax_missing"?null:new Date().toISOString(),warehouse_id:1745795}],
 ozon_sku_mappings:items.map((i,j)=>({article:i.article,sku:String(100+j)})),shared_fbs_catalog:items.map((i,j)=>({seller:"2755428",article:i.article,item_id:i.id,sku:String(100+j),enabled:true,last_agreed_free:j+2,kind:"resale_product"})),yandex_badge_fbs_orders:[],yandex_badge_fbs_reviews:[],yandex_badge_fbs_allocations:items.map(i=>({item_id:i.id,article:i.article}))
});
function from(t){
 let rows=[...(mode==="scope_full"?scopeFixture():fixture())[t]],one=false,head=false;
 const q={select(_,o){head=!!o?.head;return q},eq(k,v){rows=rows.filter(x=>x[k]===v);return q},ilike(k,v){rows=rows.filter(x=>String(x[k]).toLowerCase().startsWith(v.slice(0,-1)));return q},in(k,v){rows=rows.filter(x=>v.includes(x[k]));return q},is(k,v){rows=rows.filter(x=>x[k]===v);return q},not(){return q},order(){return q},range(a,b){rows=rows.slice(a,b+1);return q},limit(n){rows=rows.slice(0,n);return q},single(){one=true;return q},maybeSingle(){one=true;return q},then(resolve){return Promise.resolve({data:head?null:one?rows[0]??null:rows,error:null,count:head?rows.length:null}).then(resolve)}};
 return q;
}
const rpc=async(name,args)=>{
 rpcCalls.push({name,args});
 const ok=data=>({data,error:null});
 if(name==="yandex_badge_cron_authorized")return ok(args.candidate==="a".repeat(64)&&mode!=="cron_rpc_deny");
 if(name==="yandex_badge_fbs_begin_sync")return ok("lease");
 if(name==="yandex_badge_fbs_store_evidence"||name==="yandex_badge_fbs_end_sync"||name==="yandex_badge_fbs_finish")return ok(true);
 if(name==="yandex_badge_fbs_claim"){const i=items.findIndex(x=>x.id===args.p_item);assert.ok(i>=0);return ok({status:"claimed",id:"claim"+i,warehouseId:1745795,article:articles[i],target:i+2,remoteBefore:i+3,updatedAt:new Date().toISOString()})}
 if(name==="yandex_badge_shared_dispatch"){assert.equal(args.p_rows.length,2);return ok(mode!=="preflight_changed")}
 if(name==="yandex_badge_shared_cancel_unsent"){assert.deepEqual(args.p_ids,["claim0","claim1"]);return ok(2)}
 throw Error("unexpected RPC "+name);
};
globalThis.__mockCreateClient=()=>({from,rpc});
globalThis.Deno={env:{get:(k)=>({SUPABASE_SERVICE_ROLE_KEY:"fixture-service",YANDEX_MARKET_API_KEY:"fixture-read",YANDEX_BADGE_FBS_WRITE_API_KEY:"fixture-write",SUPABASE_URL:"https://fixture.invalid",YANDEX_BADGE_FBS_EXECUTE:mode==="env_off"?"false":"true",YANDEX_BADGE_FBS_PUBLISH:"true"}[k])},serve:fn=>{handler=fn}};
globalThis.fetch=async(url,init)=>{
 const u=new URL(url),body=init.body?JSON.parse(init.body):null;assert.equal(u.origin,"https://api.partner.market.yandex.ru");marketCalls.push({path:u.pathname,body,key:init.headers["Api-Key"]});
 const result=x=>new Response(JSON.stringify({status:"OK",result:x}),{status:200});
 if(u.pathname==="/v2/auth/token"){assert.equal(init.headers["Api-Key"],"fixture-write");return result({apiKey:{authScopes:["OFFERS_AND_CARDS_MANAGEMENT"]}})}
 if(u.pathname==="/v2/campaigns")return new Response(JSON.stringify({campaigns:[{id:143647382,business:{id:199065450},placementType:"FBS"}]}));
 if(u.pathname==="/v3/businesses/199065450/warehouses")return result({warehouses:[{id:1745795,models:[{campaignId:143647382,placementType:"FBS"}]}]});
 if(u.pathname==="/v2/campaigns/143647382/offers")return result({offers:body.offerIds.filter(x=>mode!=="scope_full"||exactOrdinary.includes(x)||x==="led-strip").map(offerId=>({offerId,status:"PUBLISHED",errors:[]}))});
 if(u.pathname==="/v3/businesses/199065450/offers/stocks"){assert.equal(body.partnerWarehouseId,1745795);return result({partnerWarehouseId:1745795,offers:body.offerIds.filter(x=>mode!=="scope_full"||exactOrdinary.includes(x)||x==="led-strip").map(offerId=>({offerId,stocks:[{type:"AVAILABLE",count:mode==="scope_full"?(fullFree[exactOrdinary.indexOf(offerId)]??0):articles.indexOf(offerId)+3},{type:"FREEZE",count:0}]}))})}
 if(u.pathname==="/v1/businesses/199065450/orders"){
  orderReads++;const now=new Date().toISOString();return new Response(JSON.stringify({orders:mode==="order_changed"&&orderReads===2?[{orderId:101,campaignId:143647382,programType:"FBS",fake:false,creationDate:now,updateDate:now,status:"PROCESSING",items:[{id:1,offerId:"led-a",count:1}]}]:[]}));
 }
 if(u.pathname==="/v4/businesses/199065450/offers/stocks/update"){
  assert.equal(init.headers["Api-Key"],"fixture-write");assert.deepEqual(body.offers.map(x=>[x.offerId,x.count,x.partnerWarehouseId]),[["led-a",2,1745795],["led-b",3,1745795]]);
  if(mode==="timeout")throw Error("fixture network failure");
  return result({rejectedOffers:[{offerId:"led-b",partnerWarehouseId:1745795,errors:[{code:"OTHER"}]}]});
 }
 throw Error("unexpected transport "+u.pathname);
};
const src=readFileSync(source,"utf8").replace(/import \{createClient\} from '[^']+';/,"const createClient=globalThis.__mockCreateClient;").replace("'./logic.mjs'",JSON.stringify(logic.href));
const compiled=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},reportDiagnostics:true});assert.deepEqual(compiled.diagnostics,[]);
await import("data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64"));
const reqBody=(auth=true)=>new Request("https://fixture.invalid",{method:"POST",headers:auth?{authorization:"Bearer fixture-service"}:{},body:'{"action":"publish"}'});
async function run(m,auth=true){mode=m;marketCalls=[];rpcCalls=[];orderReads=0;const r=await handler(reqBody(auth));return {status:r.status,data:await r.json(),marketCalls,rpcCalls}}
const writes=x=>x.marketCalls.filter(v=>v.path.endsWith("/stocks/update"));
test("actual shared Edge entrypoint batches exact two stock updates; partial result persisted, not verified",async()=>{
 const x=await run("normal");assert.equal(x.status,200);assert.equal(x.data.mode,"publication_attempt");assert.equal(writes(x).length,1);
 assert.deepEqual(x.data.attempted.map(y=>[y.article,y.state,y.verified]),[["led-a","accepted",false],["led-b","rejected",false]]);
 assert.deepEqual(x.rpcCalls.filter(y=>y.name==="yandex_badge_fbs_finish").map(y=>y.args.p_state),["accepted","rejected"]);
 assert.ok(x.rpcCalls.findIndex(y=>y.name==="yandex_badge_shared_dispatch")<x.rpcCalls.findIndex(y=>y.name==="yandex_badge_fbs_finish"));
});
test("fresh second order snapshot change blocks all claims",async()=>{
 const x=await run("order_changed");assert.equal(x.status,200);assert.equal(x.data.reason,"orders_changed");assert.equal(writes(x).length,0);assert.ok(!x.rpcCalls.some(y=>y.name==="yandex_badge_fbs_claim"));
});
test("preflight race cancels only unsent claims and no external writes",async()=>{
 const x=await run("preflight_changed");assert.equal(x.status,200);assert.equal(x.data.reason,"preflight_changed");assert.equal(writes(x).length,0);assert.ok(x.rpcCalls.some(y=>y.name==="yandex_badge_shared_cancel_unsent"));
});
test("timeout persists uncertain and never cancels dispatched claims",async()=>{
 const x=await run("timeout");assert.equal(writes(x).length,1);assert.deepEqual(x.data.attempted.map(y=>y.state),["uncertain","uncertain"]);assert.ok(!x.rpcCalls.some(y=>y.name==="yandex_badge_shared_cancel_unsent"));
});
test("disabled, missing tax, env off or unauthenticated write nothing",async()=>{
 for(const m of ["disabled","tax_missing","env_off"]){const x=await run(m);assert.equal(x.status,403);assert.equal(x.marketCalls.length,0)}
 assert.equal((await run("normal",false)).status,401);
});
test("batch and real readback protect exact SKU & reject malformed counts",()=>{
 const c={warehouseId:1745795,article:"led-a",target:2,updatedAt:new Date().toISOString()};assert.throws(()=>publicationBatchPayload([c,c]));
 assert.throws(()=>exactMarketReadback({partnerWarehouseId:1745795,offers:[{offerId:"led-a",stocks:[{type:"AVAILABLE",count:-1}]}]},["led-a"]));
 assert.deepEqual(publicationBatchResult({status:"OK",result:{rejectedOffers:[{offerId:"UNKNOWN",partnerWarehouseId:1745795}]}},["led-a"]),[{article:"led-a",state:"uncertain"}]);
});
test("read-only scope preview works with execution off and returns only boolean stock scope",async()=>{
 mode="env_off";marketCalls=[];rpcCalls=[];orderReads=0;
 const r=await handler(new Request("https://fixture.invalid",{method:"POST",headers:{authorization:"Bearer fixture-service"},body:'{"action":"scope_preview"}'}));
 const body=await r.json();assert.equal(r.status,200);assert.equal(body.mode,"scope_preview");assert.equal(body.verifiedStockWriteScope,true);assert.equal(body.writes,false);assert.equal(body.rows.filter(x=>x.scopeState==="active").length,2);
 assert.ok(!JSON.stringify(body).includes("fixture-write"));assert.equal(marketCalls.filter(x=>x.path.endsWith("/stocks/update")).length,0);assert.equal(rpcCalls.length,0);
});
test("expanded 26 exact existing including ten zero, twelve planned no remote, LED strip excluded",async()=>{
 mode="scope_full";marketCalls=[];rpcCalls=[];orderReads=0;
 const r=await handler(new Request("https://fixture.invalid",{method:"POST",headers:{authorization:"Bearer fixture-service"},body:'{"action":"scope_preview"}'}));
 const b=await r.json();assert.equal(r.status,200);const active=b.rows.filter(x=>x.scopeState==="active"),awaiting=b.rows.filter(x=>x.scopeState==="awaiting_card");
 assert.equal(active.length,26);assert.equal(awaiting.length,12);assert.equal(active.filter(x=>x.remoteFree===0).length,10);assert.equal(active.reduce((a,x)=>a+x.remoteFree,0),173);
 assert.equal(awaiting.find(x=>x.article==="led-haval").marketOfferId,null);assert.equal(b.rows.find(x=>x.article==="led-strip").scopeState,"excluded_not_badge");
 assert.ok(active.some(x=>x.article==="Led-gti"));assert.ok(!b.rows.some(x=>["ford","2090133012"].includes(x.article)));assert.equal(rpcCalls.length,0);
});
test("scoped cron authentication only allows sync/publish and still enforces all gates",async()=>{
 const invoke=async(m,action,token="a".repeat(64))=>{mode=m;marketCalls=[];rpcCalls=[];orderReads=0;const r=await handler(new Request("https://fixture.invalid",{method:"POST",headers:{"x-yandex-cron-token":token},body:JSON.stringify({action})}));return {status:r.status,data:await r.json(),marketCalls,rpcCalls}};
 let x=await invoke("normal","scope_preview");assert.equal(x.status,401);assert.equal(x.rpcCalls.length,0);assert.equal(x.marketCalls.length,0);
 x=await invoke("normal","sync","b".repeat(64));assert.equal(x.status,401);assert.equal(x.marketCalls.length,0);
 x=await invoke("cron_rpc_deny","publish");assert.equal(x.status,401);assert.equal(x.marketCalls.length,0);
 for(const m of ["disabled","tax_missing","env_off"]){x=await invoke(m,"publish");assert.equal(x.status,403);assert.equal(x.marketCalls.length,0)}
 x=await invoke("normal","sync");assert.equal(x.status,200);assert.equal(x.data.mode,"sync");assert.equal(writes(x).length,0);
 x=await invoke("normal","publish");assert.equal(x.status,200);assert.equal(writes(x).length,1);
});
test.after(()=>{globalThis.fetch=originalFetch;globalThis.Deno=originalDeno;delete globalThis.__mockCreateClient});
