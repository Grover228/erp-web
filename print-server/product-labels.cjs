"use strict";
const L = ["0001101","0011001","0010011","0111101","0100011","0110001","0101111","0111011","0110111","0001011"];
const R = L.map(v=>v.replace(/[01]/g,c=>c==="1"?"0":"1"));
const G = R.map(v=>v.split("").reverse().join(""));
const PAR = ["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL","LGGLGL"];
function ean13(s) {
  if (typeof s !== "string" || !/^\d{13}$/.test(s) || [...s].reduce((sum,d,i)=>sum+Number(d)*(i%2?3:1),0)%10!==0) throw Error("Invalid EAN-13");
  return "101"+[...s.slice(1,7)].map((d,i)=>(PAR[Number(s[0])][i]==="L"?L:G)[Number(d)]).join("")+"01010"+[...s.slice(7)].map(d=>R[Number(d)]).join("")+"101";
}
const esc=value=>String(value).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
function line(value,max) {
  if(typeof value!=="string" || !value.trim() || [...value].length>max || /[\x00-\x1f\x7f"~\\]/.test(value)) throw Error("Unsafe, missing or too long product label data");
  return esc(value);
}
function productLabelHtml(payload) {
  if (!payload || payload.layoutVersion !== 1 || !Number.isSafeInteger(payload.quantity) || payload.quantity<1 || payload.quantity>5000) throw Error("Invalid product label quantity or layout");
  const l=payload.label;if(!l || typeof l!=="object") throw Error("Missing product label metadata");
  const bits=ean13(l.barcode);
  const bars=[...bits].map((b,i)=>b==="1"?`<rect x="${3*i}" y="0" width="3" height="${[0,2,46,48,92,94].includes(i)?91:87}"/>`:"").join("");
  // CSS zoom in existing renderer maps 1mm to 8 dots. Geometry:
  // x=89, y=197; 3 dots per module, 95 modules. 89/90 dots quiet zones.
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><style>
  @page{size:58mm 40mm;margin:0} *{box-sizing:border-box}
  html,body{margin:0;padding:0;background:#fff;color:#000;font-family:Arial,sans-serif}
  .label{position:relative;width:58mm;height:40mm;overflow:hidden}
  .line{position:absolute;left:2.25mm;width:53.5mm;text-align:center;white-space:nowrap;line-height:1;overflow:hidden}
  .brand{top:1.3mm;font-size:10.5pt;font-weight:700}
  .title{top:5.3mm;font-size:9.4pt;font-weight:700}
  .subtitle{top:8.9mm;font-size:8.1pt;font-weight:700}
  .details{top:12.5mm;font-size:7pt}
  .maker{top:15.7mm;font-size:5.6pt}
  .address{top:18.2mm;font-size:5.8pt}
  .usage{top:20.7mm;font-size:6.2pt}
  .ean{position:absolute;left:11.125mm;top:24.625mm;width:35.625mm;height:11.375mm}
  .digits{top:36.5mm;font-size:7.4pt;letter-spacing:.1mm}
  </style></head><body><section class="label package-label">
  <div class="line brand">${line(l.brand,27)}</div><div class="line title">${line(l.title,36)}</div>
  <div class="line subtitle">${line(l.subtitle,36)}</div><div class="line details">${line(l.details,54)}</div>
  <div class="line maker">${line(l.manufacturer,54)}</div><div class="line address">${line(l.address,54)}</div>
  <div class="line usage">${line(l.article+" | "+l.usage,54)}</div>
  <svg class="ean" viewBox="0 0 285 91" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">${bars}</svg>
  <div class="line digits">${l.barcode[0]} &nbsp; ${l.barcode.slice(1,7)} &nbsp; ${l.barcode.slice(7)}</div>
  </section></body></html>`;
}
async function renderProductLabels(payload, renderTspl) {
  return await renderTspl(productLabelHtml(payload),{copies:payload.quantity});
}
module.exports={ean13,productLabelHtml,renderProductLabels};
