import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {imageIdentity,uploadProductImage} from '../src/integrations/productImageUpload.mjs';
if(!globalThis.crypto)Object.defineProperty(globalThis,'crypto',{value:webcrypto});
const base='https://example.supabase.co/storage/v1/object/public/product-images/';
const photo=(name='x.png',bytes=[1,2,3],type='image/png')=>Object.assign(new Blob([Uint8Array.from(bytes)],{type}),{name});
function storage() {
 const files=new Map(), actions=[];
 return {files,actions,
 async upload(path,file,opts){
  actions.push(['upload',path,opts]);
  assert.equal(opts.upsert,false);
  if(files.has(path))return {error:{status:409,statusCode:'ResourceAlreadyExists',message:'duplicate'}};
  files.set(path,file);return {error:null};
 },
 async download(path){actions.push(['download',path]);return {data:files.get(path),error:null}},
 getPublicUrl:path=>({data:{publicUrl:base+path}})};
}
test('same file with different filename uploads exactly one object; identical URL across common uploaders',async()=>{
 const bucket=storage();const a=await uploadProductImage(bucket,photo('a.png'));const b=await uploadProductImage(bucket,photo('b.png'));
 assert.equal(a,b);assert.match(a,/\/ozon\/[a-f0-9-]{36}\.png$/);assert.equal(bucket.files.size,1);assert.equal(bucket.actions.filter(x=>x[0]==='download').length,1);
 assert.ok(bucket.actions.filter(x=>x[0]==='upload').every(x=>x[2].cacheControl==='3600'));
});
test('different images, MIME and distinct legacy sal-005 namespace preserve existing API URL contracts',async()=>{
 const b=storage();const a=await uploadProductImage(b,photo());const x=await uploadProductImage(b,photo('new',[1,2,4]));const j=await uploadProductImage(b,photo('j',[1,2,3],'image/jpeg'));const sal=await uploadProductImage(b,photo(),'ozon/sal-005/');
 assert.equal(new Set([a,x,j,sal]).size,4);assert.match(sal,/\/ozon\/sal-005\/[a-f0-9-]{36}\.png$/);assert.equal(b.files.size,4);
 assert.equal(await uploadProductImage(b,photo(),'ozon/sal-005/'),sal);
});
test('collision/mismatched MIME/read error stop without overwrite or alternate UUID',async()=>{
 const b=storage(), f=photo();const {path}=await imageIdentity(f);
 b.files.set(path,photo('x',[1,2,4]));await assert.rejects(uploadProductImage(b,f),/занято/);assert.equal(b.files.size,1);
 b.files.set(path,photo('x',[1,2,3],'image/jpeg'));await assert.rejects(uploadProductImage(b,f),/совпадение/);
 b.download=async()=>({error:{message:'read error'},data:null});await assert.rejects(uploadProductImage(b,f),/совпадение/);
});
test('authorization/timeout never becomes conflict or hidden retry',async()=>{
 let n=0;const b=storage();b.upload=async()=>({error:{status:403,statusCode:'403',message:'auth'}});b.download=async()=>{n++;throw Error('unexpected')};
 await assert.rejects(uploadProductImage(b,photo()),/auth/);assert.equal(n,0);assert.equal(b.files.size,0);
});
test('reject unsupported types/prefix/size before sending',async()=>{
 const b=storage();await assert.rejects(uploadProductImage(b,photo('x',[])));await assert.rejects(uploadProductImage(b,photo('x',[1],'image/svg+xml')));await assert.rejects(uploadProductImage(b,photo(),'other/'));await assert.rejects(uploadProductImage(b,photo('x',[1],'image/jpeg'),'ozon/sal-005/'));assert.equal(b.actions.length,0);
});
test('all four upload entrypoints use helper; no direct upload/delete/overwrite or automatic seller submit',()=>{
 for(const name of ['OzonGalleryEditor','OzonProductCardImport','OzonCardEditPilot','OzonSalFiveImport']){
  const src=readFileSync(new URL('../src/pages/'+name+'.tsx',import.meta.url),'utf8');
  assert.match(src,/uploadProductImage\(/);assert.doesNotMatch(src,/\.upload\(|\.remove\(|\.update\(/);
 }
 const src=readFileSync(new URL('../src/pages/OzonGalleryEditor.tsx',import.meta.url),'utf8');
 assert.match(src,/previous\.includes\(publicUrl\)/);
 const body=src.slice(src.indexOf('async function upload('),src.indexOf('function move('));
 assert.doesNotMatch(body,/call\(|invoke\(|submit/);
});
