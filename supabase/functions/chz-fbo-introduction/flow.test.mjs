import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import ts from 'typescript';import * as logic from './logic.mjs';
const src=readFileSync(new URL('./index.ts',import.meta.url),'utf8').replace(/^import .*?\n/,'');
const js=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
const id="10000000-0000-4000-8000-000000000001",user="20000000-0000-4000-8000-000000000002",docId="30000000-0000-4000-8000-000000000003",external="40000000-0000-4000-8000-000000000004";
const cis="010462120802303321ABCDEFGHIJKLM",inn="123456789012",gtin="4621208023033";
function scenario(){
 let handler,row,claimed=false,realSent=0,ozonReads=0,status="APPLIED",oldCancelled=false,warehouseCargo=false,orderId=null,supplyId=null,allocations=null;
 const json=x=>new Response(JSON.stringify(x),{headers:{"content-type":"application/json"}});
 async function fetch(url,options={}){
  const u=new URL(url),name=u.pathname.split('/').at(-1),method=options.method||"GET",b=options.body?JSON.parse(options.body):null;
  if(u.hostname==="markirovka.crpt.ru"){
   if(name==="info"&&u.pathname.includes("cises"))return json([{cisInfo:{requestedCis:cis,cis,gtin:"0"+gtin,ownerInn:inn,producerInn:inn,productGroup:"lp",packageType:"UNIT",emissionType:"LOCAL",status,statusEx:"EMPTY"}}]);
   if(name==="create"){assert.equal(b.type,"LP_INTRODUCE_GOODS");assert.equal(b.document_format,"MANUAL");assert.equal(JSON.parse(Buffer.from(b.product_document,"base64").toString()).products[0].uit_code,cis);realSent++;status="INTRODUCED";return json(external);}
   if(name==="info")return json([{number:external,type:"LP_INTRODUCE_GOODS",status:"CHECKED_OK"}]);
  }
  if(u.hostname==="ir-20.ozone.ru"){assert.equal(options.headers,undefined);return new Response("%PDF-1.4\nTEST");}
  if(u.hostname==="api-seller.ozon.ru"){
   ozonReads++;
   if(u.pathname==="/v3/supply-order/get"){const id=String(b.order_ids[0]),isNew=id==="149525931";return json({orders:[{order_id:id,order_number:isNew?"2000079645617":"2000079629704",state:!isNew&&oldCancelled?"CANCELLED":"DATA_FILLING",supplies:[{supply_id:isNew?"2000079645617":"2000079629704",bundle_id:"bundle"}]}]});}
   if(u.pathname==="/v1/supply-order/bundle")return json({items:[{offer_id:"A",quantity:1,barcode:"1234567890123",quant:1}]});
   if(u.pathname==="/v1/cargoes/get"){const id=String(b.supply_ids[0]);return json({supply:[{supply_id:id,cargoes:id==="2000079645617"&&!warehouseCargo?[]:[{cargo_id:"42",bundle_id:"box",type:"BOX"}]}]});}
   if(u.pathname==="/v1/cargoes/create"){assert.equal(b.delete_current_version,false);assert.equal(b.cargoes[0].value.items[0].quantity,1);warehouseCargo=true;return json({operation_id:"cargo-operation"});}
   if(u.pathname==="/v2/cargoes/create/info")return json({status:"SUCCESS"});
   if(u.pathname==="/v1/cargoes-label/create"){assert.equal(b.supply_id,2000079629704);assert.equal(b.cargoes[0].cargo_id,42);return json({operation_id:"label-job"});}
   if(u.pathname==="/v1/cargoes-label/get")return json({status:"SUCCESS",result:{file_url:"https://ir-20.ozone.ru/s3/supplier-document-parser/box.pdf"}});
  }
  if(u.pathname==="/auth/v1/user")return json({id:user});
  if(name==="employees")return json([{app_role:"admin",is_active:true}]);
  if(name==="chz_integration_state")return json([{gis_token:"mock",gis_expires_at:"2099-01-01"}]);
  if(name==="production_batches")return json([{id,batch_number:"PK-1",production_order_id:"o",status:"done",quantity:1,completed_quantity:1,current_operation_order:2,chz_gtin:gtin,chz_codes_allocated:1}]);
  if(name==="production_orders")return json([{id:"o",product_id:"p",product:{article:"A",name:"Test"}}]);
  if(name==="production_order_operations")return json([{production_order_id:"o",sort_order:2}]);
  if(name==="chz_product_mappings")return json([{product_id:"p",gtin,tnved:"6505009000",good_mark_flag:true,good_turn_flag:true,raw_data:{producer_inn:inn,good_attrs:[{attr_name:"Декларация о соответствии",attr_value:"TEST:::2026-06-22"}]}}]);
  if(name==="chz_marking_codes")return json([{id:"c",code:cis+"\x1d91ABCD\x1d92MOCK",production_batch_id:id,status:"printed",printed_at:"2026-12-20"}]);
  if(name==="ozon_fbo_drafts")return json([{draft_id:123,status:"SUCCESS",archived:false,kanban_stage:"BOXES",order_id:orderId,supply_id:supplyId,workflow_data:{items:[{offerId:"A",quantity:1}],supplyItems:[{offer_id:"A",quantity:1}],boxAllocations:allocations}}]);
  if(name==="chz_fbo_intro_batch_claims"){
   if(method==="GET")return json(claimed?[{batch_id:id,document_id:docId}]:[]);
   if(claimed)return new Response("",{status:409});
   claimed=true;return json(b);
  }
  if(name==="chz_fbo_intro_documents"){
   if(method==="GET")return json(row?[row]:[]);
   if(method==="POST"){row={id:docId,updated_at:"2026-12-22T00:00:00Z",created_at:"2026-12-22T00:00:00Z",...b};return json([row]);}
   if(method==="PATCH"){
    if(u.searchParams.has("status")&&u.searchParams.get("status")!=="eq."+row.status)return json([]);
    if(u.searchParams.has("updated_at")&&u.searchParams.get("updated_at")!=="eq."+row.updated_at)return json([]);
    Object.assign(row,b);return json([row]);
   }
  }
  throw Error("Unexpected "+u.pathname);
 }
 const Deno={serve:fn=>{handler=fn},env:{get:k=>k==="SUPABASE_URL"?"https://mock.invalid":"mock"}};
 new Function("Deno","fetch",...Object.keys(logic),js)(Deno,fetch,...Object.values(logic));
 const call=async(action,extra={})=>(await handler(new Request("https://mock.invalid",{method:"POST",headers:{authorization:"Bearer mock","content-type":"application/json"},body:JSON.stringify({action,...extra})}))).json();
 return {seedPlan:(quantity=1)=>{row={id:docId,created_by:user,route:"warehouse",status:"draft",document_text:"",boxes:[],summary:{packs:[],total:0,toIntroduce:null,alreadyIntroduced:null,plan:{destination:"Test",boxes:[{article:"A",packs:1,quantity}]}},updated_at:"2026-12-22T00:00:00Z"}},call,sent:()=>realSent,ozonReads:()=>ozonReads,cancelOld:()=>oldCancelled=true,confirmOzon:()=>{orderId=100;supplyId=200;allocations=[{A:1}];}};
}
test("phone saves, laptop validates exact Ozon boxes and sends once after signature",async()=>{
 const m=scenario();const save=await m.call("save_selection",{route:"pvz_crossdock",boxes:[[id]]});assert.equal(save.document.id,docId);assert.equal(save.document.document_text,undefined);assert.equal(save.document.summary.toIntroduce,null);assert.equal(m.sent(),0);
 const list=await m.call("list");assert.equal(list.documents[0].id,docId);
 assert.ok((await m.call("signing_payload",{id:docId,physicalConfirmed:true})).error);
 assert.ok((await m.call("start_ozon",{id:docId})).document);assert.ok((await m.call("start_ozon",{id:docId})).error);
 assert.ok((await m.call("bind_ozon",{id:docId,draftId:123})).document);
 assert.ok((await m.call("check",{id:docId})).error);m.confirmOzon();
 const checked=await m.call("check",{id:docId});assert.equal(checked.document.summary.toIntroduce,1);
 assert.ok((await m.call("signing_payload",{id:docId,physicalConfirmed:false})).error);
 const p=await m.call("signing_payload",{id:docId,physicalConfirmed:true});assert.ok(p.documentText);
 const signed=await m.call("submit",{id:docId,physicalConfirmed:true,documentText:p.documentText,signature:"A".repeat(120)});assert.equal(signed.document.status,"submitted");
 assert.ok((await m.call("submit",{id:docId,physicalConfirmed:true,documentText:p.documentText,signature:"A".repeat(120)})).error);
 assert.equal(m.sent(),1);const refreshed=await m.call("refresh",{id:docId});assert.equal(refreshed.document.status,"confirmed");
});
test("direct PVZ uses operator-confirmed Seller order and labels, never creates crossdock",async()=>{
 const m=scenario();
 const saved=await m.call("save_selection",{route:"pvz_direct",boxes:[[id]]});assert.equal(saved.document.route,"pvz_direct");
 assert.ok((await m.call("start_ozon",{id:docId})).error);
 assert.ok((await m.call("check",{id:docId})).error);
 assert.ok((await m.call("bind_direct",{id:docId,manual:true,orderNumber:"ORDER-1",address:"Семашко 9А",quantitiesConfirmed:true,labelsConfirmed:false})).error);
 const linked=await m.call("bind_direct",{id:docId,manual:true,orderNumber:"ORDER-1",address:"Семашко 9А",quantitiesConfirmed:true,labelsConfirmed:true});assert.equal(linked.document.summary.direct.verification,"operator");
 const checked=await m.call("check",{id:docId});assert.equal(checked.document.summary.toIntroduce,1);assert.equal(checked.document.summary.direct.orderNumber,"ORDER-1");
 const p=await m.call("signing_payload",{id:docId,physicalConfirmed:true});assert.ok(p.documentText);
 const signed=await m.call("submit",{id:docId,physicalConfirmed:true,documentText:p.documentText,signature:"A".repeat(120)});assert.equal(signed.document.status,"submitted");assert.equal(m.sent(),1);
});

test("existing PVZ crossdock requires exact API order, never creates new supply",async()=>{
 const m=scenario();await m.call("save_selection",{route:"pvz_crossdock",boxes:[[id]]});
 assert.ok((await m.call("bind_existing_pvz",{id:docId,orderId:"149501826",orderNumber:"999"})).error);
 const linked=await m.call("bind_existing_pvz",{id:docId,orderId:"149501826",orderNumber:"2000079629704"});assert.equal(linked.document.summary.externalPvz.orderNumber,"2000079629704");
 assert.ok((await m.call("start_ozon",{id:docId})).error);
 const checked=await m.call("check",{id:docId});assert.equal(checked.document.summary.toIntroduce,1);assert.equal(checked.document.summary.externalPvz.orderId,"149501826");
 assert.ok((await m.call("signing_payload",{id:docId,physicalConfirmed:false})).error);assert.equal(m.sent(),0);
 const before=m.ozonReads(),p=await m.call("signing_payload",{id:docId,physicalConfirmed:true});assert.ok(p.documentText);
 const submitted=await m.call("submit",{id:docId,physicalConfirmed:true,documentText:p.documentText,signature:"A".repeat(120)});assert.equal(submitted.document.status,"submitted");assert.equal(m.ozonReads(),before);assert.equal(m.sent(),1);
});

test("existing box is read and its label is requested once; no new supply or cargo",async()=>{
 const m=scenario();await m.call("save_selection",{route:"pvz_crossdock",boxes:[[id]]});
 await m.call("bind_existing_pvz",{id:docId,orderId:"149501826",orderNumber:"2000079629704"});
 const refreshed=await m.call("external_pvz_refresh",{id:docId});assert.deepEqual(refreshed.document.summary.externalPvz.cargo.ids,["42"]);assert.equal(refreshed.document.summary.externalPvz.cargo.contentVerified,true);
 const created=await m.call("external_pvz_label_start",{id:docId});assert.equal(created.document.summary.externalPvz.cargo.labelOperationId,"label-job");
 const n=m.ozonReads();await m.call("external_pvz_label_start",{id:docId});assert.equal(m.ozonReads(),n);
 const pdf=await m.call("external_pvz_label_get",{id:docId});assert.equal(pdf.document.summary.externalPvz.cargo.labelUrl,"https://ir-20.ozone.ru/s3/supplier-document-parser/box.pdf");const downloaded=await m.call("external_pvz_label_pdf",{id:docId,format:"original"});assert.equal(Buffer.from(downloaded.pdf,"base64").toString(),"%PDF-1.4\nTEST");assert.equal(m.sent(),0);
});

test("cancelled PVZ can be replaced by warehouse supply preserving confirmed CHZ and creating exact mono cargo once",async()=>{
 const m=scenario();await m.call("save_selection",{route:"pvz_crossdock",boxes:[[id]]});await m.call("bind_existing_pvz",{id:docId,orderId:"149501826",orderNumber:"2000079629704"});await m.call("check",{id:docId});const p=await m.call("signing_payload",{id:docId,physicalConfirmed:true});await m.call("submit",{id:docId,physicalConfirmed:true,documentText:p.documentText,signature:"A".repeat(120)});await m.call("refresh",{id:docId});
 assert.ok((await m.call("rebind_warehouse_order",{id:docId,orderId:"149525931",orderNumber:"2000079645617"})).error);m.cancelOld();const linked=await m.call("rebind_warehouse_order",{id:docId,orderId:"149525931",orderNumber:"2000079645617"});assert.equal(linked.document.status,"confirmed");assert.equal(linked.document.external_id,external);assert.equal(linked.document.summary.externalPvz.placement,"warehouse");
 const created=await m.call("warehouse_cargo_create",{id:docId});assert.equal(created.document.summary.externalPvz.cargo.creationOperationId,"cargo-operation");assert.ok((await m.call("warehouse_cargo_create",{id:docId})).error);const ready=await m.call("warehouse_cargo_check",{id:docId});assert.equal(ready.document.summary.externalPvz.cargo.contentVerified,true);assert.equal(m.sent(),1);
});

test("warehouse plan is not sent before scans; actual packing updates same row without Ozon calls",async()=>{const m=scenario();m.seedPlan();const blocked=await m.call("start_ozon",{id:docId});assert.ok(blocked.error);const saved=await m.call("save_selection",{route:"warehouse",boxes:[[id]],planId:docId});assert.equal(saved.document.id,docId);assert.equal(saved.document.summary.total,1);assert.equal(saved.document.summary.plan.destination,"Test");assert.equal(m.ozonReads(),0);assert.equal(m.sent(),0);});

test("planned number can differ from actual only after deliberate confirmation",async()=>{const m=scenario();m.seedPlan(2);assert.match((await m.call("save_selection",{route:"warehouse",boxes:[[id]],planId:docId})).error,/отличается от плана/);const result=await m.call("save_selection",{route:"warehouse",boxes:[[id]],planId:docId,acceptPlanDifference:true});assert.equal(result.document.summary.total,1);assert.equal(result.document.summary.plan.boxes[0].quantity,2);assert.equal(m.ozonReads(),0);});
test("mobile inspection verifies completed pack and returns no marking secrets",async()=>{const m=scenario();const result=await m.call("inspect_pack",{number:"PK-1"});assert.equal(result.pack.quantity,1);assert.equal(result.pack.number,"PK-1");assert.equal(result.pack.article,"A");assert.equal(result.pack.code,undefined);assert.equal(m.ozonReads(),0);assert.equal(m.sent(),0);});
