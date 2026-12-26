import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {resolve} from "node:path";
import {buildPatternPdf,patternBounds,tilePlan,MM_TO_PT,deriveCollar} from "../src/pages/constructor/patternPrint.mjs";
import {verifyBundleBytes} from "../src/pages/constructor/constructorData.mjs";
const part={cut:[[-2,-1],[31,-1],[31,43],[-2,43]],seam:[[-1,0],[30,0],[30,42],[-1,42]]};
const neckline=Array.from({length:30},(_,i)=>[i*6/29,5-(5-.35)*i/29]);
const necked={...part,seam:[...neckline,...Array.from({length:63},(_,i)=>[6-i*.19,40]),...neckline.slice(1).reverse().map(([x,y])=>[-x,y])]};
assert.equal(necked.seam.length,122);
const pattern={front:necked,back:necked,sleeve:part,chest:1,length:1};
const text=bytes=>new TextDecoder().decode(bytes);
test("centimetre vectors, exact mm conversion, full tile coverage and 10 mm overlap",()=>{
  const b=patternBounds(part),p=tilePlan(part);assert.equal(b.width,33);assert.equal(b.height,44);assert.equal(p.originX,-25);assert.equal(p.originY,-15);
  assert.equal(p.cols,2);assert.equal(p.rows,2);assert.equal(p.tiles[1].x,180);assert.equal(p.tiles[2].y,255);
  assert.ok(p.tiles.at(-1).x+190>=p.width);assert.ok(p.tiles.at(-1).y+265>=p.height);assert.ok(p.tiles.at(-1).x+190-p.width<180);
  assert.ok(Math.abs(MM_TO_PT*100-283.4645669)<0.000001);
});
test("valid deterministic non-scaled A4 PDF; page count, clipping, calibration and no fabricated sizes",()=>{
  const a=buildPatternPdf(pattern,"110"),b=buildPatternPdf(pattern,"110");assert.deepEqual(a.bytes,b.bytes);assert.equal(a.pageCount,19);
  const pdf=text(a.bytes);assert.match(pdf,/^%PDF-1\.4/);assert.match(pdf,/\/PrintScaling \/None/);assert.match(pdf,/\/MediaBox \[0 0 595\.27559 841\.88976\]/);
  assert.match(pdf,/100 x 100 mm/);assert.match(pdf,/W n/);assert.match(pdf,/10 mm/);assert.match(pdf,/COLLAR x1/);assert.equal((pdf.match(/\/Type \/Page /g)||[]).length,a.pageCount);
  const xref=Number(pdf.match(/startxref\n(\d+)/)?.[1]);assert.equal(pdf.slice(xref,xref+4),"xref");
  assert.throws(()=>buildPatternPdf(pattern,"128"));assert.throws(()=>buildPatternPdf({}, "122"));
});
test("constructor removes legacy installation action and marks shorts/122 mismatch",()=>{
  const page=readFileSync(new URL("../src/pages/constructor/GarmentConstructor.tsx",import.meta.url),"utf8");
  assert.doesNotMatch(page,/install_v1|bootstrapAvailable/);
  assert.match(page,/Скачать лекала А4 · 1:1/);assert.match(page,/100 × 100 мм/);assert.match(page,/узкий рукав V2/);assert.match(page,/Шорты \{height\}: черновик/);
  assert.match(page,/Полоса рибаны восстановлена по исходной методике/);assert.match(page,/не является|не равна|не широкая версия V1/);
});
if(process.env.GARMENT_BUNDLE_TEST_PATH)test("real private draft bundle generates true-scale PDFs for all verified sizes",async()=>{
 const data=readFileSync(process.env.GARMENT_BUNDLE_TEST_PATH),bundle=await verifyBundleBytes(Uint8Array.from(data).buffer);
 const output=process.env.GARMENT_PRINT_OUTPUT_DIR;
 if(output)mkdirSync(output,{recursive:true,mode:0o700});
 for(const height of ["110","116","122"]){
   const pdf=buildPatternPdf(bundle.patterns[height],height);assert.equal(pdf.pageCount,height==="122"?17:13);
   assert.match(text(pdf.bytes),new RegExp(`T-SHIRT ${height}`));assert.match(text(pdf.bytes),/COLLAR x1/);assert.ok(deriveCollar(bundle.patterns[height]).neckCm>20);
   if(output)writeFileSync(resolve(output,`generated-${height}.pdf`),pdf.bytes,{mode:0o600});
 }
});
