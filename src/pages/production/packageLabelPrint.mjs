const L=["0001101","0011001","0010011","0111101","0100011","0110001","0101111","0111011","0110111","0001011"];
const R=L.map(v=>v.replace(/[01]/g,c=>c==="1"?"0":"1"));
const G=R.map(v=>[...v].reverse().join(""));
const PAR=["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL","LGGLGL"];
const clean=v=>String(v??"").trim();
const esc=v=>clean(v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
export function ean13(value){
 const s=clean(value);
 if(!/^\d{13}$/.test(s)||[...s].reduce((sum,n,i)=>sum+Number(n)*(i%2?3:1),0)%10!==0)throw new Error("Неверный EAN-13 товара.");
 return "101"+[...s.slice(1,7)].map((n,i)=>(PAR[Number(s[0])][i]==="L"?L:G)[Number(n)]).join("")+"01010"+[...s.slice(7)].map(n=>R[Number(n)]).join("")+"101";
}
// One approved category template applies to all current and future kit sizes,
// never infer non-marked status merely from missing GTIN/codes.
// Add new categories only after confirming their non-marked classification.
const APPROVED_PACKAGE_CATEGORIES = {
 "салфетки": { title:"САЛФЕТКИ МАРЛЕВЫЕ", usage:"Не для медицинского применения" },
};
export function isPackageLabelCandidate(product){
 return Boolean(product && Object.hasOwn(APPROVED_PACKAGE_CATEGORIES,clean(product.category).toLowerCase()) && !clean(product.gtin) && /марлев/i.test(clean(product.label_name||product.name)));
}
export function buildPackageLabelData({product,consumables,operations,quantity,allocatedCount,allocationConfirmed,batchNumber}){
 if(!allocationConfirmed || allocatedCount!==0 || !isPackageLabelCandidate(product))return null;
 if(!Number.isSafeInteger(quantity)||quantity<1||quantity>500)throw Error("Количество этикеток должно быть целым от 1 до 500.");
 // Exactly one label for one finished sales unit, in the order's own tech card.
 const labelNorm=consumables.filter(row=>clean(row.consumable?.article).toLowerCase()==='этикетки').reduce((sum,row)=>sum+Number(row.quantity),0);
 if(labelNorm!==1 || !operations.some(row=>clean(row.operation_name).toLowerCase()==='упаковка'))throw Error("В техкарте нет нормы одной этикетки на комплект или операции «Упаковка».");
 const name=clean(product.name);
 const kit=name.match(/(?:^|[,\s])(\d+)\s*шт\.?\s*$/i);
 const layers=name.match(/(?:^|[,\s])(\d+)\s*сло(?:й|я|ев)\b/i) || name.match(/(?:^|[,\s])(\d+)\s*сло(?:й|я|ев)(?=[,\s]|$)/i);
 if(!kit||!layers||Number(kit[1])<1||Number(layers[1])<1)throw Error("В названии комплекта нет количества салфеток или слоёв.");
 const brand=clean(product.brand),article=clean(product.article).toUpperCase(),size=clean(product.size_name),composition=clean(product.composition),barcode=clean(product.barcode);
 if(!brand||!article||!size||!composition||!barcode)throw Error("Заполните бренд, артикул, размер, состав и штрихкод товара.");
 ean13(barcode);
 const template=APPROVED_PACKAGE_CATEGORIES[clean(product.category).toLowerCase()];
 return {quantity,batchNumber:clean(batchNumber),label:{brand,title:template.title,subtitle:"для кухни и уборки  •  "+kit[1]+" шт.",details:size+"  •  "+layers[1]+" "+((Number(layers[1])%100>=11&&Number(layers[1])%100<=14)?"слоёв":Number(layers[1])%10===1?"слой":[2,3,4].includes(Number(layers[1])%10)?"слоя":"слоёв")+"  •  "+composition,manufacturer:"Изготовитель: ИП Плодухин Алексей Алексеевич",address:"Россия, 430003, г. Саранск, ул. Рабочая, 111",article,usage:template.usage,barcode}};
}
export function buildPackageLabelHtml(data,autoPrint=true){
 if(!data||!Number.isSafeInteger(data.quantity)||data.quantity<1||data.quantity>500)throw Error("Некорректное число товарных этикеток.");
 const l=data.label, bits=ean13(l.barcode);
 const bar=[...bits].map((b,i)=>b==="1"?`<rect x="${3*i}" y="0" width="3" height="${[0,2,46,48,92,94].includes(i)?91:87}"/>`:"").join("");
 const label=`<section class="label"><div class="line brand">${esc(l.brand)}</div><div class="line title">${esc(l.title)}</div><div class="line subtitle">${esc(l.subtitle)}</div><div class="line details">${esc(l.details)}</div><div class="line maker">${esc(l.manufacturer)}</div><div class="line address">${esc(l.address)}</div><div class="line usage">${esc(l.article)} | ${esc(l.usage)}</div><svg class="ean" viewBox="0 0 285 91" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">${bar}</svg><div class="line digits">${l.barcode[0]} &nbsp; ${l.barcode.slice(1,7)} &nbsp; ${l.barcode.slice(7)}</div></section>`;
 return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Товарные этикетки ${esc(data.batchNumber)}</title><style>
 @page{size:58mm 40mm;margin:0} *{box-sizing:border-box}
 html,body{margin:0;padding:0;background:#fff;color:#000;font-family:Arial,sans-serif}
 .label{position:relative;width:58mm;height:40mm;overflow:hidden;break-after:page;page-break-after:always}
 .label:last-child{break-after:auto;page-break-after:auto}
 .line{position:absolute;left:2.25mm;width:53.5mm;text-align:center;white-space:nowrap;line-height:1;overflow:hidden}
 .brand{top:1.3mm;font-size:10.5pt;font-weight:700}.title{top:5.3mm;font-size:9.4pt;font-weight:700}.subtitle{top:8.9mm;font-size:8.1pt;font-weight:700}
 .details{top:12.5mm;font-size:7pt}.maker{top:15.7mm;font-size:5.6pt}.address{top:18.2mm;font-size:5.8pt}.usage{top:20.7mm;font-size:6.2pt}
 .ean{position:absolute;left:11.125mm;top:24.625mm;width:35.625mm;height:11.375mm}.digits{top:36.5mm;font-size:7.4pt;letter-spacing:.1mm}
 .toolbar{padding:12px;text-align:center;font-size:14px}
 @media print{.toolbar{display:none}}
 @media screen{body{background:#e5e7eb;padding:8mm}.label{background:white;margin:0 auto 8mm;box-shadow:0 2mm 5mm #0002}}
 </style></head><body><div class="toolbar"><button type="button" id="print">Печать · ${data.quantity} шт.</button> <span id="note">58×40 мм · Масштаб 100% · 1 копия</span></div>
 ${label.repeat(data.quantity)}
 <script>(function(){let attempted=false;const btn=document.getElementById('print'),note=document.getElementById('note');
 const check=()=>Array.from(document.querySelectorAll('.line')).every(el=>el.scrollWidth<=el.clientWidth+1);
 const print=()=>{if(!check()){note.textContent='Текст не помещается на этикетке. Проверьте данные.';return}
 if(attempted&&!window.confirm('Повторить печать? Сначала проверьте напечатанные этикетки.'))return;attempted=true;window.focus();window.print()};
 btn.addEventListener('click',print);
 ${autoPrint ? "Promise.resolve(document.fonts && document.fonts.ready).then(()=>setTimeout(print,250));" : ""}
 })();</script></body></html>`;
}
