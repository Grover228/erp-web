import { ean13Bits, buildProductPages } from "./labels.ts";
Deno.test("EAN-13: guard patterns, length and check digit",()=>{
 const b=ean13Bits("2042287999736");
 if(b.length!==95||!b.startsWith("101")||b.slice(45,50)!=="01010"||!b.endsWith("101")) throw Error("EAN pattern");
 for(const invalid of ["2042287999737","","OZN123"]) {
   let failed=false;try{ean13Bits(invalid)}catch{failed=true}if(!failed)throw Error("invalid code accepted");
 }
});
Deno.test("product pages: quantities and dimensions",async()=>{
 const pdf=await buildProductPages([{number:"111-222-1",items:[{article:"led-amg",barcode:"2042287999736",quantity:2}]},{number:"333-444-1",items:[{article:"led-bmw",barcode:"2042287999743",quantity:1}]}]);
 if(pdf.getPageCount()!==3)throw Error("wrong label count");
 for(const p of pdf.getPages()){const {width,height}=p.getSize();if(Math.abs(width-58*72/25.4)>.01||Math.abs(height-40*72/25.4)>.01)throw Error("wrong format");}
});
