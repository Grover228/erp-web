import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import {classifyMarkedMono,normalizeMarkedScan,classifyScanResult,readMarkedContext,scanMarkedPosting,unbindMarkedPosting} from "./marking.mjs";
import {prepareSingleMark,classifySingleMark,checkFbsChz} from "./marking-chz.mjs";

const number="001-002-1",sku="777",gtin="04600000000000",cis="01"+gtin+"21"+"Abc1234567890";
const code=cis+"\x1d91ABCD\x1d92crypto-fixture";
const posting={posting_number:number,status:"awaiting_deliver",products:[{sku:777,quantity:1,offer_id:"hat-58"}],requirements:{products_requiring_mandatory_mark:[777]},delivery_method:{warehouse_id:123}};
const settings={processing_postings:{fbs_auto_ship:"ENABLED",fbs_auto_split:"ENABLED"}};
const expected=classifyMarkedMono(posting,settings);
const accepted={status:"ALREADY_BOUND",error_codes:[],posting:{posting_number:number,product:{sku:777,exemplar:{exemplar_id:12,marks:[{mark_type:"mandatory_mark",mark:code}]}}}};
const pathGet="/v3/posting/fbs/get",pathSettings="/v1/posting/fbs/settings/get",pathScan="/v1/fbs/posting/product/exemplar/scan",pathUnbind="/v1/fbs/posting/product/exemplar/unbind";
function mock(post=posting,conf=settings,scan=accepted,unbind=null){
 const calls=[];
 return {calls,ozon:async(p,body)=>{
   calls.push([p,body]);if(p===pathGet)return {result:post};if(p===pathSettings)return conf;if(p===pathScan)return scan;if(p===pathUnbind)return unbind;throw Error("Prohibited method called");
 }};
}
test("eligibility: only marked assembled monoshiment with fresh auto-assembly and warehouse",()=>{
 assert.equal(expected.eligible,true);assert.equal(expected.noLabelConfirmed,false);assert.equal(expected.warehouseId,123);assert.equal(expected.sku,sku);
 assert.equal(classifyMarkedMono({...posting,status:"awaiting_packaging"},settings).eligible,false);
 assert.equal(classifyMarkedMono({...posting,products:[{...posting.products[0],quantity:2}]},settings).eligible,false);
 assert.equal(classifyMarkedMono({...posting,products:[...posting.products,...posting.products]},settings).eligible,false);
 assert.equal(classifyMarkedMono({...posting,requirements:{products_requiring_mandatory_mark:[]}},settings).eligible,false);
 assert.equal(classifyMarkedMono({...posting,requirements:{products_requiring_mandatory_mark:[778]}},settings).eligible,false);
 assert.equal(classifyMarkedMono({...posting,requirements:undefined},settings).eligible,false);
 assert.equal(classifyMarkedMono({...posting,delivery_method:{}},settings).eligible,false);
 assert.equal(classifyMarkedMono(posting,{processing_postings:{fbs_auto_ship:"DISABLED"}}).eligible,false);
 assert.equal(classifyMarkedMono(posting,{processing_postings:{fbs_auto_ship:true}}).eligible,false);
 assert.equal(classifyMarkedMono({...posting,requirements:{...posting.requirements,products_requiring_rnpt:[777]}},settings).eligible,false);
});
test("preserve case and GS, accept scanner framing only; reject ordinary labels, multiple/control codes",()=>{
 assert.equal(normalizeMarkedScan("]d2"+code+"\r\n"),code);
 assert.equal(normalizeMarkedScan("ii0000000000123"),null);
 assert.equal(normalizeMarkedScan(code+"\n"+code),null);
 assert.equal(normalizeMarkedScan("01"+"0".repeat(1025)),null);
});
test("confirmation requires ALREADY_BOUND, correct order, SKU, exact mandatory mark, exemplar, no errors",()=>{
 assert.equal(classifyScanResult(accepted,expected,code).noLabelConfirmed,true);
 const omitted={...accepted};delete omitted.error_codes;assert.equal(classifyScanResult(omitted,expected,code).noLabelConfirmed,true);
 for (const status of ["PROCESSING","MARK_INVALID","BARCODE_REQUIRED","MARK_REQUIRED","MARK_OPTIONAL","MARK_NOT_REQUIRED","POSTING_NOT_FOUND","POSTING_INVALID","UNSPECIFIED","SUCCESS"])assert.equal(classifyScanResult({...accepted,status},expected,code).noLabelConfirmed,false,status);
 assert.equal(classifyScanResult({...accepted,error_codes:["ERROR"]},expected,code).noLabelConfirmed,false);
 assert.equal(classifyScanResult({...accepted,error_codes:[123]},expected,code).noLabelConfirmed,false);
 assert.equal(classifyScanResult({...accepted,posting:{...accepted.posting,posting_number:"001-002-2"}},expected,code).noLabelConfirmed,false);
 assert.equal(classifyScanResult({...accepted,posting:{...accepted.posting,product:{...accepted.posting.product,sku:778}}},expected,code).noLabelConfirmed,false);
 assert.equal(classifyScanResult(accepted,expected,code+"X").noLabelConfirmed,false);
 const noMark={...accepted,posting:{...accepted.posting,product:{...accepted.posting.product,exemplar:{exemplar_id:12,marks:[]}}}};assert.equal(classifyScanResult(noMark,expected,code).noLabelConfirmed,false);
 assert.equal(classifyScanResult(null,expected,code).noLabelConfirmed,false);
});
test("read-only eligibility and selected warehouse request; never ship, split, change settings, or auto retry",async()=>{
 const m=mock();
 const status=await readMarkedContext(m.ozon,number);assert.equal(status.eligible,true);
 assert.deepEqual(m.calls,[[pathGet,{posting_number:number}],[pathSettings,{}]]);
 m.calls.length=0;
 const p=await scanMarkedPosting(m.ozon,number,code,true,async()=>({status:"INTRODUCED"}));
 assert.equal(p.noLabelConfirmed,true);
 assert.deepEqual(m.calls,[[pathGet,{posting_number:number}],[pathSettings,{}],[pathScan,{codes:[code],posting_number:number,warehouse_id:123}]]);
 const pending=mock(posting,settings,{...accepted,status:"PROCESSING"});
 assert.equal((await scanMarkedPosting(pending.ozon,number,code,true,async()=>({status:"INTRODUCED"}))).noLabelConfirmed,false);
 assert.equal(pending.calls.filter(([p])=>p===pathScan).length,1);
});
test("never mutate when mark eligibility missing, no confirmation, CHZ pending, wrong posting, or malformed code",async()=>{
 for(const [p,s] of [[{...posting,requirements:{products_requiring_mandatory_mark:[]}},settings],[posting,{processing_postings:{fbs_auto_ship:"DISABLED"}}],[{...posting,posting_number:"001-002-2"},settings]]){
   const m=mock(p,s);
   assert.equal((await scanMarkedPosting(m.ozon,number,code,true,async()=>({status:"INTRODUCED"}))).eligible,false);assert.equal(m.calls.some(([path])=>path===pathScan),false);
 }
 const m=mock();
 await assert.rejects(()=>scanMarkedPosting(m.ozon,number,code,false,async()=>({status:"INTRODUCED"})));
 await assert.rejects(()=>scanMarkedPosting(m.ozon,number,"ordinary",true,async()=>({status:"INTRODUCED"})));
 assert.equal(m.calls.length,0);
 const chzPending=await scanMarkedPosting(m.ozon,number,code,true,async()=>({status:"APPLIED"}));assert.equal(chzPending.status,"CHZ_REQUIRED");assert.equal(chzPending.noLabelConfirmed,false);assert.equal(m.calls.some(([path])=>path===pathScan),false);
});
test("unbind is explicit, eligible, empty response only",async()=>{
 const m=mock();await assert.rejects(()=>unbindMarkedPosting(m.ozon,number,false));assert.equal(m.calls.length,0);
 const out=await unbindMarkedPosting(m.ozon,number,true);assert.equal(out.status,"UNBOUND");assert.equal(out.noLabelConfirmed,false);assert.deepEqual(m.calls.at(-1),[pathUnbind,{posting_number:number}]);
 const malformed=mock(posting,settings,accepted,{});await assert.rejects(()=>unbindMarkedPosting(malformed.ozon,number,true));
});
const inn="123456789012";
const localCode={id:"code-id",code,production_batch_id:"batch-1",status:"printed",printed_at:"2026-12-20T00:00:00Z"};
const localBatch={id:"batch-1",production_order_id:"order-1",status:"done",current_operation_order:2,completed_quantity:21,chz_gtin:gtin};
const localOrder={id:"order-1",product_id:"p-1",product:{article:"hat-58"}};
const ops=[{production_order_id:"order-1",sort_order:1},{production_order_id:"order-1",sort_order:2}];
const mapping={product_id:"p-1",gtin,tnved:"6505009000",good_mark_flag:true,good_turn_flag:true,raw_data:{producer_inn:inn,good_attrs:[{attr_name:"Декларация о соответствии",attr_value:"TEST-DECL:::2026-01-01"}]}};
const cisInfo={cis,requestedCis:cis,gtin,ownerInn:inn,producerInn:inn,emissionType:"LOCAL",packageType:"UNIT",productGroup:"lp",markWithdraw:false,statusEx:"EMPTY"};
const statusOf=(status)=>[{cisInfo:{...cisInfo,status}}];
test("CHZ uses exact own production item, prepared document contains one code only; introduced codes never duplicate",()=>{
 const local=prepareSingleMark(expected,code,localCode,localBatch,localOrder,ops,mapping);
 assert.equal(local.all.length,1);assert.equal(local.all[0].cis,cis);
 assert.equal(classifySingleMark(local,statusOf("INTRODUCED"),true).documentPrepared,false);
 const applied=classifySingleMark(local,statusOf("APPLIED"),false);assert.equal(applied.documentPrepared,true);assert.equal(applied.documentType,"LP_INTRODUCE_GOODS");assert.equal(JSON.parse(applied.documentText).products.length,1);assert.equal(JSON.parse(applied.documentText).products[0].uit_code,cis);
 assert.equal(classifySingleMark(local,statusOf("APPLIED"),true).status,"FBO_CLAIM");
 assert.throws(()=>classifySingleMark(local,statusOf("EMITTED"),false));
 assert.throws(()=>classifySingleMark(local,[{cisInfo:{...cisInfo,status:"INTRODUCED",ownerInn:"999999999999"}}],false));
 assert.throws(()=>prepareSingleMark(expected,code+"x",localCode,localBatch,localOrder,ops,mapping));
 assert.throws(()=>prepareSingleMark(expected,code,localCode,{...localBatch,status:"in_progress"},localOrder,ops,mapping));
 assert.throws(()=>prepareSingleMark({...expected,offerId:"other"},code,localCode,localBatch,localOrder,ops,mapping));
});
test("CHZ status checks exact supplied row and read-only /cises/info query; no document submission",async()=>{
 const tables={chz_marking_codes:[localCode],production_batches:[localBatch],production_orders:[localOrder],production_order_operations:ops,chz_product_mappings:[mapping],chz_fbo_intro_batch_claims:[],chz_integration_state:[{key:"default",gis_token:"synthetic-test-token",gis_expires_at:"2030-01-01T00:00:00Z"}]};
 const calls=[];
 const server={from(name){
   let data=tables[name];assert.ok(data,"unexpected table "+name);
   const q={select(){return q;},eq(k,v){data=data.filter(row=>row[k]===v);return q;},like(k,v){data=data.filter(row=>row[k]?.startsWith(v.slice(0,-1)));return q;},limit(n){data=data.slice(0,n);return q;},then(resolve){return Promise.resolve({data,error:null}).then(resolve);}};return q;
 }};
 const fetcher=async(url,options)=>{calls.push([url,options.method,JSON.parse(options.body)]);return new Response(JSON.stringify(statusOf("INTRODUCED")),{status:200});};
 const out=await checkFbsChz(server,expected,code,fetcher,Date.parse("2026-12-24"));
 assert.equal(out.status,"INTRODUCED");assert.deepEqual(calls,[["https://markirovka.crpt.ru/api/v3/true-api/cises/info?pg=lp","POST",[cis]]]);
});

test("guarded backend and user workflow preserve legacy print and only exempt confirmed KIZ",()=>{
 const edge=fs.readFileSync(new URL("./index.ts",import.meta.url),"utf8");
 const panel=fs.readFileSync("src/pages/OzonFbsMarkingPanel.tsx","utf8");
 const orders=fs.readFileSync("src/pages/OzonFbsOrders.tsx","utf8");
 assert.match(edge,/OZON_FBS_MARKING_WRITE_ENABLED/);
 assert.match(edge,/if\s*\(!writeEnabled\)\s*return json/);
 assert.match(edge,/employee\?\.is_active === false/);
 assert.ok(!edge.includes("/v1/posting/fbs/settings/update"));assert.ok(!edge.includes("/v1/posting/fbs/split"));assert.ok(!edge.includes("/v4/posting/fbs/ship"));
 assert.match(panel,/Html5QrcodeSupportedFormats.DATA_MATRIX/);
 assert.match(panel,/marking_chz_check/);
 assert.match(panel,/chz\?\.status!=="INTRODUCED"/);
 assert.match(panel,/onConfirmed\(next\.noLabelConfirmed===true\)/);
 assert.match(orders,/!confirmedNoLabel\.includes\(row\.postingNumber\)/);
 assert.match(orders,/openFbsLabelPreview\(numbers\)/);
});
