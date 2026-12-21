import { ean13Bits, buildProductPages, pickingLabelCode } from "./labels.ts";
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
Deno.test("picking sheet code: use only unambiguous Ozon parcel barcode", () => {
  const cases = [
    [{upper_barcode:"ii50356348951",lower_barcode:"650407300232000"}, "8951"],
    [{lower_barcode:"II50356354793"}, "4793"],
    [{upper_barcode:"ii50356357663",lower_barcode:"II50356357663"}, "7663"],
    [{upper_barcode:"ii123450007"}, "0007"],
    [{upper_barcode:"92995008-0502-1"}, undefined],
    [{upper_barcode:"ii123450007",lower_barcode:"ii000000007"}, undefined],
    [null, undefined],
  ] as const;
  for (const [input, expected] of cases) {
    if (pickingLabelCode(input) !== expected) throw Error("incorrect picking label code");
  }
});

Deno.test("new Ozon label: scanit from posting details takes priority", () => {
  if (pickingLabelCode(null, "ii50356357663") !== "7663") throw Error("missing Audi scanit");
  if (pickingLabelCode({ lower_barcode: "ii50356348951" }, "II50356354793") !== "4793") throw Error("scanit must take priority");
  if (pickingLabelCode(null, "0136730360-0441-1") !== undefined) throw Error("posting number is not a scanit");
});

Deno.test("product pages: mixed Cyrillic and ASCII articles embed correctly with or without picking code", async () => {
 const items = [
   {article:"led-жигули",barcode:"2042288000042",quantity:1},
   {article:"led-opel",barcode:"2042287999736",quantity:1},
   {article:"ЁЖ-Шильдик-№1",barcode:"2042287999743",quantity:1},
 ];
 const pdf = await buildProductPages([
   {number:"111-222-1",labelCode:"8047",items:items.slice(0,2)},
   {number:"333-444-1",items:items.slice(2)},
 ]);
 if (pdf.getPageCount() !== 3) throw Error("wrong label count");
 // These articles must be printed, not silently skipped or drawn with Helvetica.
 const saved = new TextDecoder().decode(await pdf.save({useObjectStreams:false}));
 if (!saved.includes("/Subtype /Type0") || !saved.includes("/ToUnicode")) throw Error("missing embedded Unicode font");
});
