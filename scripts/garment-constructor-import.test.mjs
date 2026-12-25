import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {BUCKET,OBJECT,EXPECTED_BYTES,MAX_BYTES,EXPECTED_SHA,importOne,verifyBytes} from "../docs/garment-constructor/one-shot-import/importCore.mjs";
const conf={id:BUCKET,public:false,file_size_limit:MAX_BYTES,allowed_mime_types:["application/json"]};
function fake({bucket=null,stored=null,failList=false,uncertainUpload=false}={}){
 const calls=[];
 const storage={
  async listBuckets(){calls.push("listBuckets");return failList?{error:{}}:{data:bucket?[bucket]:[]}},
  async createBucket(id,options){calls.push("createBucket");assert.equal(id,BUCKET);assert.deepEqual(options,{public:false,fileSizeLimit:MAX_BYTES,allowedMimeTypes:["application/json"]});bucket=conf;return {data:{}}},
  from(id){assert.equal(id,BUCKET);return {async list(path){calls.push("list");assert.equal(path,"v1");return {data:stored?[{name:"streetstream-constructor.json"}]:[]}},async upload(path,bytes,opts){calls.push("upload");assert.equal(path,OBJECT);assert.deepEqual(opts,{contentType:"application/json",cacheControl:"0",upsert:false});stored=Uint8Array.from(bytes);return uncertainUpload?{error:{}}:{data:{}}},async download(path){calls.push("download");assert.equal(path,OBJECT);return stored?{data:new Blob([stored])}:{error:{}}}}}
 };
 return {storage,calls};
}
test("wrong bytes stop before all Storage operations",async()=>{const {storage,calls}=fake();await assert.rejects(importOne(storage,new Uint8Array(10),{apply:true}),/unexpected_size/);await assert.rejects(importOne(storage,new Uint8Array(EXPECTED_BYTES),{apply:true}),/unexpected_hash/);assert.deepEqual(calls,[]);});
const source=process.env.GARMENT_BUNDLE_TEST_PATH;
if(source){
 const bytes=new Uint8Array(await readFile(source));
 test("exact local bytes offline verification",async()=>{assert.equal(await verifyBytes(bytes),EXPECTED_SHA);});
 test("dry run on absent bucket reads only and creates nothing",async()=>{const x=fake();assert.equal((await importOne(x.storage,bytes)).status,"would_create_and_upload");assert.deepEqual(x.calls,["listBuckets"]);});
 test("create private restricted bucket, non-overwrite upload, verify readback, idempotent repeat",async()=>{const x=fake();assert.equal((await importOne(x.storage,bytes,{apply:true})).status,"uploaded_verified");assert.deepEqual(x.calls,["listBuckets","createBucket","listBuckets","list","upload","download"]);assert.equal((await importOne(x.storage,bytes,{apply:true})).status,"already_verified");assert.equal(x.calls.filter(c=>c==="upload").length,1);assert.equal(x.calls.filter(c=>c==="createBucket").length,1);});
 test("public or misconfigured existing bucket fails without modifying it",async()=>{for(const b of [{...conf,public:true},{...conf,file_size_limit:null},{...conf,allowed_mime_types:["*"]}]){const x=fake({bucket:b});await assert.rejects(importOne(x.storage,bytes,{apply:true}),/bucket_config_mismatch/);assert.deepEqual(x.calls,["listBuckets"]);}});
 test("different existing object is never overwritten",async()=>{const x=fake({bucket:conf,stored:new Uint8Array(EXPECTED_BYTES)});await assert.rejects(importOne(x.storage,bytes,{apply:true}),/unexpected_hash/);assert.deepEqual(x.calls,["listBuckets","list","download"]);});
 test("uncertain exact upload result succeeds only after hash verification",async()=>{const x=fake({bucket:conf,uncertainUpload:true});assert.equal((await importOne(x.storage,bytes,{apply:true})).status,"verified_after_uncertain_upload");assert.deepEqual(x.calls,["listBuckets","list","upload","download"]);});
 test("bucket list unavailable fails closed",async()=>{const x=fake({failList:true});await assert.rejects(importOne(x.storage,bytes,{apply:true}),/bucket_list_failed/);assert.deepEqual(x.calls,["listBuckets"]);});
}
