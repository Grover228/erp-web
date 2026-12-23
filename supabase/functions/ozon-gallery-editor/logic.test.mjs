import test from 'node:test';
import assert from 'node:assert/strict';
import {agrees,confirmed,coverFixReady,picturesPayload,metadataPlan,metadataPayload,currentGallery,erpPhoto,makePlan,trustedPhoto,verifyLink} from './logic.mjs';
const origin="https://example.supabase.co";
const id="f7499793-c7ae-47d0-aa3d-94569f7f92ee";
const cover="https://ir.ozone.ru/cover.jpg",second="https://ir.ozone.ru/second.jpg",third="https://ir.ozone.ru/new.jpg";
const file=origin+"/storage/v1/object/public/product-images/ozon/"+id+".jpg";
const g=currentGallery({primary_image:[cover],images:[cover,second]},origin);
test("cover and existing order preserved; mixed URL formats",()=>{
 assert.deepEqual(g,{before:[cover,second],color:""});
 assert.deepEqual(makePlan(g,[file],origin).after,[cover,second,file]);
 assert.deepEqual(currentGallery({primary_image:"",images:[]},origin).before,[]);
 assert.throws(()=>currentGallery({primary_image:[cover],images:[second,second]},origin));
});
test("foreign files, duplicate entries, and over-limit galleries are blocked",()=>{
 assert.equal(trustedPhoto("https://not-ozone.ru/cover.jpg",origin),false);
 assert.equal(erpPhoto(file+"?x=1",origin),false);
 assert.throws(()=>makePlan(g,[third],origin));
 assert.throws(()=>makePlan(g,[file,file],origin));
 assert.throws(()=>makePlan({before:Array.from({length:30},(_,n)=>""+n),color:""},[file],origin));
});
test("changed before or color stops write; accepted readback preserves prefix",()=>{
 const plan=makePlan(g,[file],origin);
 assert.equal(agrees(plan,{before:[second,cover],color:""}),false);
 assert.equal(agrees(plan,{...g,color:third}),false);
 assert.equal(confirmed(plan,g,origin,true),false);
 assert.equal(confirmed(plan,{...g,before:[second,cover,third]},origin,true),false);
 assert.equal(confirmed(plan,{...g,before:[cover,second,third]},origin,false),false);
 assert.equal(confirmed(plan,{...g,before:[cover,second,third]},origin,true),true);
 assert.equal(confirmed(plan,{...g,before:[cover,second,file]},origin,false),true);
});
test("autolink, resale mirror, and attempts at mismatched card IDs",()=>{
 const local={id,article:"sal-005"}, map={offer_id:"sal-005",ozon_product_id:5,product_id:id}, remote={offer_id:"sal-005",id:5};
 assert.equal(verifyLink("sal-005",id,"product",local,map,null,remote),5);
 assert.throws(()=>verifyLink("sal-005",id,"product",local,{...map,product_id:"other"},null,remote));
 assert.throws(()=>verifyLink("sal-005",id,"product",local,map,null,{...remote,id:6}));
 const mirror={imported_at:"date",ozon_product_id:5,product_id:null,remote_snapshot:{local_id:id,local_kind:"resale",info:{offer_id:"sal-005"}}};
 assert.equal(verifyLink("sal-005",id,"resale",local,{...map,product_id:null},mirror,remote),5);
 assert.throws(()=>verifyLink("sal-005",id,"resale",local,map,mirror,remote));
});

test("replacement plans discard old gallery but retain exact rollback and color",()=>{
 const color="https://ir.ozone.ru/color.jpg";
 const old={...g,color};
 const next=makePlan(old,[file],origin,"replace");
 assert.deepEqual(next,{before:[cover,second],after:[file],color,mode:"replace"});
 assert.equal(agrees(next,old),true);
 assert.equal(confirmed(next,{before:[file],color},origin,false),true);
 assert.equal(confirmed(next,{before:[third],color},origin,true),true);
 assert.equal(confirmed(next,{before:[cover],color},origin,true),false);
 assert.equal(confirmed(next,{before:[third],color:""},origin,true),false);
 assert.throws(()=>makePlan(old,[],origin,"replace"));
 assert.throws(()=>makePlan(old,[third],origin,"replace"));
 assert.throws(()=>makePlan(old,[file],origin,"wrong"));
});

test("explicit primary image and guarded one-time cover repair",()=>{
 const plan=makePlan(g,[file],origin,"replace");
 assert.deepEqual(picturesPayload("led-kia",plan),{items:[{offer_id:"led-kia",primary_image:file,images:[]}]});
 const receipt={state:"accepted",plan};
 assert.equal(coverFixReady(receipt,{...g,before:[cover,file]}),true);
 assert.equal(coverFixReady(receipt,{...g,before:[cover,third]}),false);
 assert.equal(coverFixReady(receipt,{...g,before:[cover,file,second]}),false);
 assert.equal(coverFixReady({...receipt,plan:{...plan,cover_retry:true}},{...g,before:[cover,file]}),false);
 assert.equal(coverFixReady({...receipt,state:"uncertain"},{...g,before:[cover,file]}),false);
 assert.deepEqual(picturesPayload("led-kia",makePlan(g,[file],origin)),{items:[{offer_id:"led-kia",images:[cover,second,file]}]});
});

test("guard accepts Ozon rehosted only after exact old-cover plus replacement length",()=>{
 const plan=makePlan(g,[file],origin,"replace");
 const receipt={state:"accepted",plan};
 assert.equal(coverFixReady(receipt,{...g,before:[cover,third]},origin),true);
 assert.equal(coverFixReady(receipt,{...g,before:[cover,second]},origin),false);
 assert.equal(coverFixReady(receipt,{...g,before:[cover,"https://foreign.test/new.jpg"]},origin),false);
});

test("metadata only updates requested description and length fields",()=>{
 const p=metadataPlan({description:"Старый текст",length:"16"},"Новая аннотация","10");
 assert.deepEqual(metadataPayload("led-kia",p),{items:[{offer_id:"led-kia",attributes:[{id:4191,complex_id:0,values:[{value:"Новая аннотация"}]},{id:8415,complex_id:0,values:[{value:"10"}]}]}]});
 assert.throws(()=>metadataPlan(p.after,"Новая аннотация",10));
 assert.throws(()=>metadataPlan(p.before,"",10));
 assert.throws(()=>metadataPlan(p.before,"Новая",0));
 const q=metadataPlan(p.before,"Новая аннотация",16);
 assert.deepEqual(metadataPayload("led-kia",q).items[0].attributes.map(a=>a.id),[4191]);
});
