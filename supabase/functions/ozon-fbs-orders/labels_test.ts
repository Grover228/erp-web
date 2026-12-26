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

import * as pdf from "npm:pdf-lib@1.17.1";
import {shippingFooterProfile} from "./shipping-footer.mjs";
// Redacted synthetic PDF structure: no customer's label numbers or QR payloads.
Deno.test("transport profile validates full parcel and rejects unknown layout/geometry/resources",async()=>{
 const doc=await pdf.PDFDocument.create(),p=doc.addPage([164.25,113.25]),ctx=doc.context;
 const k=pdf.PDFName.of;
 const makeForm=(bbox:number[])=>ctx.register(ctx.flateStream('',{Type:'XObject',Subtype:'Form',BBox:bbox}));
 const cMap=ctx.register(ctx.flateStream('3 beginbfrange\n<00ab><00ab><0069>\n<0165><0165><0030>\n<0166><0166><0031>\nendbfrange'));
 const font=ctx.register(ctx.obj({Type:'Font',Subtype:'Type0',BaseFont:'ABCDEF+Onest-Bold',ToUnicode:cMap}));
 p.node.set(k('Resources'),ctx.obj({Font:{F1:font},XObject:{Fm1:makeForm([0,0,37.5,37.5]),Fm2:makeForm([0,0,63,13.5]),Fm3:makeForm([0,0,37.5,37.5])}}));
 const content='q 1 1 1 rg 0 0 164.25 113.25 re f Q q 1 1 1 rg 7.5 65.63 37.5 37.5 re f Q q 1 0 0 1 7.5 65.63 cm /Fm1 Do Q q 1 0 0 1 50.63 77.63 cm /Fm2 Do Q q 1 1 1 rg 119.25 65.63 37.5 37.5 re f Q q 1 0 0 1 119.25 65.63 cm /Fm3 Do Q q 0 21.91 164.25 27.81 re W n q BT /F1 18 Tf 9.04 27.9 Td <00ab00ab0165016601650166>Tj ET Q Q q 98.22 24.19 m 98.22 41.44 l 98.22 43.09 99.56 44.44 101.22 44.44 c 154.84 44.44 l 154.84 24.19 l 98.22 24.19 l W n 98.22 44.44 m 151.84 44.44 l 153.49 44.44 154.84 43.09 154.84 41.44 c 154.84 24.19 l 98.22 24.19 l 98.22 44.44 l W n 154.84 44.44 m 154.84 27.19 l 154.84 25.53 153.49 24.19 151.84 24.19 c 98.22 24.19 l 98.22 44.44 l 154.84 44.44 l W n 154.84 24.19 m 101.22 24.19 l 99.56 24.19 98.22 25.53 98.22 27.19 c 98.22 44.44 l 154.84 44.44 l 154.84 24.19 l W n q 0 0 0 rg 98.22 24.19 56.62 20.25 re f Q Q q BT /F1 18 Tf 101.97 27.54 Td 1 1 1 rg 1.05 Tc <0165016601650166>Tj ET Q q 0 35.81 164.25 0 re W n Q';
 const set=(s:string)=>p.node.set(k('Contents'),ctx.register(ctx.flateStream(s)));
 set(content);
 if(!shippingFooterProfile(p,'ii01010101',pdf))throw Error('known profile rejected');
 if(shippingFooterProfile(p,'ii01010100',pdf))throw Error('wrong full parcel accepted');
 set(content+' q 0 0 0 rg 5 8 20 8 re f Q');
 if(shippingFooterProfile(p,'ii01010101',pdf))throw Error('footer occupied');
 set(content.replace('7.5 65.63 cm','7.5 2.00 cm'));
 if(shippingFooterProfile(p,'ii01010101',pdf))throw Error('moved QR accepted');
 set(content);
 p.setRotation(pdf.degrees(90));
 if(shippingFooterProfile(p,'ii01010101',pdf))throw Error('rotated page accepted');
});
