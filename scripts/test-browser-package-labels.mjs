import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPackageLabelData, buildPackageLabelHtml, ean13, isPackageLabelCandidate } from "../src/pages/production/packageLabelPrint.mjs";
const product=(n,barcode,article)=>({name:"Салфетки марлевые 20×20 см, 4 слоя, "+n+" шт.",category:"Салфетки",article,gtin:null,brand:"СТРИТСТРИМ",label_name:n===3?"Салфетки марлевые":null,size_name:"20×20 см",composition:"100% хлопок",barcode});
const args=(p)=>({product:p,consumables:[{quantity:"1.000",consumable:{article:"этикетки"}},{quantity:"1.000",consumable:{article:"зип-пакет"}}],operations:[{operation_name:"Раскрой"},{operation_name:"Стачивание"},{operation_name:"Упаковка"}],quantity:4,allocatedCount:0,allocationConfirmed:true,batchNumber:"PK-TEST"});
test("SAL pack counts come from product metadata, print counts from completed quantity",()=>{
 for(const [n,barcode,article] of [[3,"2042288000653","sal-001"],[5,"2042288000660","sal-005"]]){
  const p=product(n,barcode,article), data=buildPackageLabelData(args(p));
  assert.equal(data.quantity,4);assert.match(data.label.subtitle,new RegExp(n+" шт\\."));assert.equal(data.label.barcode,barcode);
  const html=buildPackageLabelHtml(data);
  assert.equal((html.match(/<section class="label">/g)||[]).length,4);
  assert.match(html,/@page\{size:58mm 40mm;margin:0\}/);
  assert.match(html,/1 копия/);assert.match(html,/window\.print\(\)/);
  assert.doesNotMatch(html,/DataMatrix|DMATRIX|QR пачки|Честный ЗНАК/);
 }
});
test("future wipe kit needs no SKU-specific change; category, product name and tech-card drive print",()=>{
 const p=product(7,"2042288000653","NEW-SAL");assert.equal(isPackageLabelCandidate(p),true);assert.equal(buildPackageLabelData(args(p)).label.subtitle,"для кухни и уборки  •  7 шт.");
});
test("fail closed on marking, missing allocation, missing facts or one-label norm",()=>{
 const p=product(3,"2042288000653","sal-001");
 assert.equal(buildPackageLabelData({...args(p),allocatedCount:1}),null);assert.equal(buildPackageLabelData({...args(p),allocationConfirmed:false}),null);
 assert.equal(buildPackageLabelData(args({...p,gtin:"04600000000001"})),null);
 assert.equal(buildPackageLabelData(args({...p,category:"Шапки"})),null);
 assert.throws(()=>buildPackageLabelData({...args(p),consumables:[]}));
 assert.throws(()=>buildPackageLabelData({...args(p),consumables:[{quantity:2,consumable:{article:"этикетки"}}]}));
 assert.throws(()=>buildPackageLabelData({...args(p),operations:[]}));
 assert.throws(()=>buildPackageLabelData(args({...p,barcode:"2042288000654"})));
 assert.throws(()=>buildPackageLabelData(args({...p,composition:""})));
 assert.throws(()=>buildPackageLabelData({...args(p),quantity:0}));
});
test("actual SVG barcode modules decode both EANs with correct quiet space",()=>{
 const A=["0001101","0011001","0010011","0111101","0100011","0110001","0101111","0111011","0110111","0001011"];
 const B=["0100111","0110011","0011011","0100001","0011101","0111001","0000101","0010001","0001001","0010111"];
 const C=["1110010","1100110","1101100","1000010","1011100","1001110","1010000","1000100","1001000","1110100"];
 const parity=["AAAAAA","AABABB","AABBAB","AABBBA","ABAABB","ABBAAB","ABBBAA","ABABAB","ABABBA","ABBABA"];
 for(const [n,code] of [[3,"2042288000653"],[5,"2042288000660"]]){
  const html=buildPackageLabelHtml(buildPackageLabelData({...args(product(n,code,"SAL-00"+n)),quantity:1}),false), row=Array(464).fill("0");
  assert.match(html,/left:11\.125mm;top:24\.625mm;width:35\.625mm;height:11\.375mm/);
  for(const m of html.matchAll(/<rect x="(\d+)" y="0" width="3" height="(\d+)"/g)){const x=Number(m[1]);assert.ok(Number(m[2])<=91);for(let i=x+89;i<x+92;i++)row[i]="1";}
  const left=row.indexOf("1"),right=row.lastIndexOf("1");assert.ok(left>=33&&463-right>=21);assert.equal(right-left+1,285);
  const bits=Array.from({length:95},(_,i)=>row[left+3*i+1]).join("");
  assert.equal(bits,ean13(code));assert.equal(bits.slice(0,3),"101");assert.equal(bits.slice(45,50),"01010");assert.equal(bits.slice(-3),"101");
  let digits="",patt="";
  for(let i=0;i<6;i++){const v=bits.slice(3+7*i,10+7*i);if(A.includes(v)){digits+=A.indexOf(v);patt+="A"}else{assert.ok(B.includes(v));digits+=B.indexOf(v);patt+="B"}}
  digits=parity.indexOf(patt)+digits;
  for(let i=0;i<6;i++){const v=bits.slice(50+i*7,57+i*7);assert.ok(C.includes(v));digits+=C.indexOf(v)}
  assert.equal(digits,code);
 }
});
test("both production paths queue the same guarded profile RPC; no browser popup in cutting",()=>{
 const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
 const mobile=read("src/pages/production/CuttingQuickStart.tsx"),desktop=read("src/Production.tsx"),common=read("src/pages/production/packageLabelQueue.ts");
 const start=mobile.slice(mobile.indexOf("async function startCutting"),mobile.indexOf("async function queueCompletedCuttingPrint"));
 const finish=mobile.slice(mobile.indexOf("async function finishCutting"),mobile.indexOf("async function printPackagePreview"));
 assert.doesNotMatch(start,/finishSubmittingRef\.current=true/);assert.match(finish,/finishSubmittingRef\.current=true/);assert.match(finish,/finally\s*\{[\s\S]*finishSubmittingRef\.current=false/);
 assert.match(mobile,/allocationConfirmed&&allocatedCount===0/);assert.match(mobile,/queueCompletedCuttingPrint\(completedBatch,ordinaryPackage\)/);
 assert.match(desktop,/Array\.isArray\(allocatedCodes\)&&allocatedCodes.length===0/);
 assert.match(mobile,/queuePackageLabels\(batch.id,qty\)/);assert.match(desktop,/queuePackageLabels\(createdBatch.id,addedQuantity\)/);
 for(const source of [mobile,desktop]){assert.doesNotMatch(source,/packagePopup|packageOpened|job_type:\s*"product_labels"/);assert.match(source,/chz_labels/)}
 assert.match(common,/rpc\('enqueue_batch_product_labels',\{p_batch_id:batchId\}\)/);
 assert.match(read("src/pages/production/chzLabelPrint.ts"),/renderDataMatrixDataUrl\(code\)/);
});
