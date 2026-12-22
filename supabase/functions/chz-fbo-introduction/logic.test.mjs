import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCis,packing,prepareLocal,classify,makeDocument,responseId,docStatus} from './logic.mjs';
const a="10000000-0000-4000-8000-000000000001",b="10000000-0000-4000-8000-000000000002",oid="order",gtin="4621208023033",inn="123456789012";
const boxes=[[a],[b]],cis1="010462120802303321ABCDEFGHIJKLM",cis2="010462120802303321ABCDEFGHIJKLN";
const fixture=()=>{
 const batches=[a,b].map((id,i)=>({id,batch_number:"PK-"+(i+1),production_order_id:oid,status:"done",current_operation_order:2,quantity:1,completed_quantity:1,chz_gtin:gtin,chz_codes_allocated:1}));
 const orders=[{id:oid,product_id:"p",product:{name:"Бини",article:"bini-black-58"}}];
 const operations=[{production_order_id:oid,sort_order:2}];
 const mappings=[{product_id:"p",gtin,tnved:"6505009000",good_mark_flag:true,good_turn_flag:true,raw_data:{producer_inn:inn,good_attrs:[{attr_name:"Декларация о соответствии",attr_value:"TEST-DECL:::2026-06-22"}]}}];
 const codes=[a,b].map((id,i)=>({id:"c"+i,production_batch_id:id,code:[cis1,cis2][i]+"\x1d91ABCD\x1d92MOCK",status:"printed",printed_at:"2026-12-20"}));
 return {batches,orders,operations,mappings,codes};
};
const run=f=>prepareLocal(boxes,f.batches,f.orders,f.operations,f.mappings,f.codes);
const upstream=(cis,status)=>({cisInfo:{cis,requestedCis:cis,gtin:"0"+gtin,ownerInn:inn,producerInn:inn,productGroup:"lp",emissionType:"LOCAL",packageType:"UNIT",status,statusEx:"EMPTY"}});
test("duplicate packs and wrong GTIN fail closed",()=>{assert.throws(()=>packing([[a,a]]));assert.throws(()=>normalizeCis(cis1+"\x1d91x","123"));});
test("two original boxes, remove crypto tail and use actual declaration",()=>{
 const l=run(fixture());assert.equal(l.all.length,2);assert.equal(l.all[0].cis,cis1);const r=classify(l,[upstream(cis1,"APPLIED"),upstream(cis2,"INTRODUCED")]);assert.equal(r.needs.length,1);const doc=JSON.parse(makeDocument(l,r.needs));assert.equal(doc.production_type,"OWN_PRODUCTION");assert.equal(doc.products[0].uit_code,cis1);assert.equal(doc.products[0].certificate_document_data[0].certificate_number,"TEST-DECL");assert.equal(doc.products.length,1);
});
test("incomplete, unprinted, duplicate codes cannot be included",()=>{const f=fixture();f.batches[0].status="in_progress";assert.throws(()=>run(f));const g=fixture();g.codes[0].printed_at=null;assert.throws(()=>run(g));const h=fixture();h.codes[1].code=h.codes[0].code;assert.throws(()=>run(h));});
test("foreign code or pending emittance is rejected",()=>{const l=run(fixture());const wrong=upstream(cis2,"APPLIED");wrong.cisInfo.ownerInn="000000000000";assert.throws(()=>classify(l,[upstream(cis1,"APPLIED"),wrong]));assert.throws(()=>classify(l,[upstream(cis1,"EMITTED"),upstream(cis2,"APPLIED")]));});
test("actual response needs exact UUID and document type",()=>{assert.equal(responseId(a),a);assert.throws(()=>responseId("ok"));assert.equal(docStatus([{number:a,type:"LP_INTRODUCE_GOODS",status:"CHECKED_OK"}],a),"CHECKED_OK");assert.throws(()=>docStatus([{number:b,type:"LP_INTRODUCE_GOODS"}],a));});
