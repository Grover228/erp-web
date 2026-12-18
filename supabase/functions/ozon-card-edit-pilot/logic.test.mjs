import {test} from "node:test";
import assert from "node:assert/strict";
import {OFFER,PRODUCT,makeBase,plan,samePreview,picturesRequest} from "./logic.mjs";
const a="https://ir.ozone.ru/a.jpg",b="https://ir.ozone.ru/b.jpg";
const host="https://seller.supabase.co",newImage=host+"/storage/v1/object/public/product-images/ozon/7d736529-29f9-4493-a01a-226d8b5f8f16.jpg";
const identity={offer_id:OFFER,id:PRODUCT,description_category_id:17028718,type_id:96018};
const info={...identity,primary_image:[a],images:[a,b],color_image:[]};
const attrs={...identity,attributes:[{id:10097,values:[{value:"Белый"}]},{id:22126,values:[{value:"3"}]}]};
const desc={...identity,description:"Описание товара"};
const defs=[{id:4191,name:"Аннотация",type:"String",dictionary_id:0},
 {id:10097,name:"Название цвета",type:"String",dictionary_id:0},
 {id:22126,name:"Количество",type:"Integer",dictionary_id:0},
 {id:23536,name:"Маркировка",type:"Boolean",dictionary_id:0}];
const base=makeBase(info,attrs,desc,defs);
test("batch changes only listed fields, appends without changing photo order",()=>{
 const r=plan(base,[{id:4191,value:"Новое описание"},{id:10097,value:"Белый с чёрной окантовкой"},{id:22126,value:"3"}],newImage,host);
 assert.deepEqual(r.fields.map(x=>x.id),[4191,10097]);
 assert.equal(r.gallery.primary,a);
 assert.deepEqual(r.gallery.after,[b,newImage]);
});
test("wrong listing and unknown or protected fields are refused",()=>{
 assert.throws(()=>makeBase({...info,id:42},attrs,desc,defs));
 assert.throws(()=>plan(base,[{id:23536,value:"true"}],null,host));
 assert.throws(()=>plan(base,[{id:22126,value:"-1"}],null,host));
 assert.throws(()=>plan(base,[{id:4191,value:""}],null,host));
});
test("disallows repeated characteristics, untrusted image links and unknown gallery",()=>{
 assert.throws(()=>plan(base,[{id:4191,value:"a"},{id:4191,value:"b"}],null,host));
 assert.throws(()=>plan(base,[],"https://example.com/a.jpg",host));
 assert.throws(()=>plan(makeBase({...info,primary_image:[]},attrs,desc,defs),[],newImage,host));
});
test("change in remote title or gallery invalidates previous preview",()=>{
 const input=[{id:4191,value:"Новый текст"}];
 const r=plan(base,input,newImage,host);
 assert.equal(samePreview(r,plan(base,input,newImage,host)),true);
 assert.equal(samePreview(r,plan(makeBase(info,attrs,{...desc,description:"Изменено на Ozon"},defs),input,newImage,host)),false);
 assert.equal(samePreview(r,plan(makeBase({...info,images:[a,b,"https://ir.ozone.ru/c.jpg"]},attrs,desc,defs),input,newImage,host)),false);
});

test("V2 sends one item and main photo is first",()=>{
 const gallery=plan(base,[],newImage,host).gallery;
 assert.deepEqual(picturesRequest(gallery),{items:[{offer_id:OFFER,images:[a,b,newImage]}]});
 assert.throws(()=>picturesRequest({...gallery,after:[a]}));
});

test("stored JSONB key reordering does not invalidate the gallery; changed photo order still does",()=>{
 const old=plan(base,[],newImage,host).gallery;
 assert.equal(samePreview(old,{after:old.after,color:old.color,images:old.images,primary:old.primary}),true);
 assert.equal(samePreview(old,{...old,after:[...old.after].reverse()}),false);
});
