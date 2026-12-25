"use strict";
// No network, printer, queue or filesystem writes. Exercises the actual Windows renderer.
/* Run before starting the upgraded print service. */
const assert=require("node:assert/strict");
const {renderTspl}=require("./label-renderer");
const {renderProductLabels}=require("./product-labels.cjs");
const A=["0001101","0011001","0010011","0111101","0100011","0110001","0101111","0111011","0110111","0001011"];
const B=["0100111","0110011","0011011","0100001","0011101","0111001","0000101","0010001","0001001","0010111"];
const C=["1110010","1100110","1101100","1000010","1011100","1001110","1010000","1000100","1001000","1110100"];
const parity=["AAAAAA","AABABB","AABBAB","AABBBA","ABAABB","ABBAAB","ABBBAA","ABABAB","ABABBA","ABBABA"];
function decode(bytes) {
 const marker=Buffer.from("BITMAP 0,0,58,320,0,");
 const start=bytes.indexOf(marker)+marker.length;
 assert.ok(start>=marker.length);
 const bitmap=bytes.subarray(start,start+58*320);
 assert.equal(bitmap.length,58*320);
 assert.equal(bytes.subarray(start+58*320).toString("ascii"),"\r\nPRINT 1,4\r\n");
 // Actual packed monochrome raster. Probe row through center of bars.
 const row=Array.from({length:464},(_,x)=>(bitmap[240*58+(x>>3)]&(0x80>>(x&7)))?"0":"1").join("");
 const left=row.indexOf("1"),right=row.lastIndexOf("1");assert.ok(left>=33&&463-right>=21);assert.equal(right-left+1,285);
 const bits=Array.from({length:95},(_,i)=>row[left+3*i+1]).join("");
 assert.equal(bits.slice(0,3),"101");assert.equal(bits.slice(-3),"101");assert.equal(bits.slice(45,50),"01010");
 let code="",patt="";
 for(let i=0;i<6;i++){const d=bits.slice(3+7*i,10+7*i);if(A.includes(d)){code+=A.indexOf(d);patt+="A";}else{assert.ok(B.includes(d));code+=B.indexOf(d);patt+="B";}}
 code=parity.indexOf(patt)+code;
 for(let i=0;i<6;i++){const d=bits.slice(50+i*7,57+i*7);assert.ok(C.includes(d));code+=C.indexOf(d);}
 return code;
}
(async()=>{
 for(const [article,n,barcode] of [["SAL-001",3,"2042288000653"],["SAL-005",5,"2042288000660"]]){
  const label={brand:"СТРИТСТРИМ",title:"САЛФЕТКИ МАРЛЕВЫЕ",subtitle:"для кухни и уборки  •  "+n+" шт.",details:"20×20 см  •  4 слоя  •  100% хлопок",manufacturer:"Изготовитель: ИП Плодухин Алексей Алексеевич",address:"Россия, 430003, г. Саранск, ул. Рабочая, 111",article,usage:"Не для медицинского применения",barcode};
  const tspl=await renderProductLabels({layoutVersion:1,quantity:4,label},renderTspl);
  assert.equal(decode(tspl),barcode);console.log(article+" "+barcode+" 464x320; copies=4; raster decode OK");
 }
})().catch(error=>{console.error(error);process.exitCode=1});
