export function quantityByArticle(packs){
 const r={};
 for(const p of packs){
  const a=String(p.article||"").trim(),n=Number(p.quantity);
  if(!a||!Number.isSafeInteger(n)||n<=0)throw Error("Некорректный состав подборки.");
  r[a]=(r[a]||0)+n;
 }
 return r;
}
export function qrAllocations(selection,items){
 const packs=selection.summary.packs,byArticle=quantityByArticle(packs);
 const articleMap=new Map();
 for(const item of items){
  const article=String(item.offer_id||item.contractor_item_code||"");
  const key=String(item.contractor_item_code||item.offer_id||item.sku||item.barcode||"");
  if(!article||!key||articleMap.has(article)||byArticle[article]!==Number(item.quantity))throw Error("Товарный состав Ozon отличается от QR-подборки.");
  articleMap.set(article,key);
 }
 if(articleMap.size!==Object.keys(byArticle).length)throw Error("Не все позиции QR найдены в поставке Ozon.");
 return selection.boxes.map(box=>{
  const result={};
  for(const [a,q] of Object.entries(quantityByArticle(packs.filter(p=>box.includes(p.id)))))result[articleMap.get(a)]=q;
  if(!Object.keys(result).length)throw Error("Пустая коробка QR.");
  return result;
 });
}
