// Wipes are pre-labelled by our production workflow; only the Ozon parcel label is needed.
const SHIPPING_ONLY = new Set(["sal-001","sal-005"]);
const str = value => String(value ?? "").trim();
// Only one selling unit, exact posting SKU and verified product card may produce a footer.
export function singleShippingFooter(posting, remote) {
  if(!Array.isArray(posting?.products)||posting.products.length!==1)return null;
  const item=posting.products[0];
  if(Number(item.quantity)!==1)return null;
  const article=str(item.offer_id),sku=str(item.sku);
  if(!/^[1-9]\d*$/.test(sku)||!article||article.length>48||!/^[\p{L}\p{N}._ -]+$/u.test(article))return null;
  const matches=remote.filter(x=>x.offer_id===article);
  if(matches.length!==1)return null;
  const row=matches[0];
  const skus=[row.sku,...(Array.isArray(row.sources)?row.sources.map(s=>s.sku):[])].map(str);
  if(!skus.includes(sku))return null;
  const current=str(posting.scanit);
  const candidates=[...new Set([posting.barcodes?.upper_barcode,posting.barcodes?.lower_barcode].map(str).filter(v=>/^ii\d{4,}$/i.test(v)).map(v=>v.toLowerCase()))];
  const parcel=/^ii\d{4,}$/i.test(current)?current.toLowerCase():(candidates.length===1?candidates[0]:null);
  if(!parcel)return null;
  const label=article.toUpperCase()+ (article==='sal-001'?' · 3 ШТ.':article==='sal-005'?' · 5 ШТ.':'');
  return {text:label,parcel,sku};
}
export async function buildLabelPlan(client, ozon, postings, validateBarcode, labelCode) {
  const offers = [...new Set(postings.flatMap(p => p.products.map(i => str(i.offer_id))))];
  if(offers.some(a=>!a)||offers.length>100) throw Error("Некорректные артикулы заказа.");
  const own=offers.filter(a=>SHIPPING_ONLY.has(a));
  const resale=offers.filter(a=>!SHIPPING_ONLY.has(a));
  const ownRows=own.length?await client.from("products").select("article,is_active").in("article",own):{data:[],error:null};
  if(ownRows.error)throw Error("Не удалось проверить салфетки в ERP.");
  const resaleRows=resale.length?await client.from("items").select("article,barcode,item_type,is_active").in("article",resale):{data:[],error:null};
  if(resaleRows.error)throw Error("Не удалось прочитать товарные штрихкоды ERP.");
  const raw=await ozon("/v3/product/info/list",{offer_id:offers});
  const remote=raw?.items??raw?.result?.items;
  if(!Array.isArray(remote))throw Error("Ozon не вернул карточки товаров для сверки.");
  let units=0,productCount=0,shippingOnlyCount=0;
  const orders=postings.map(p=>{
    const items=[];
    for(const i of p.products){
      const article=str(i.offer_id),quantity=Number(i.quantity);
      if(!Number.isSafeInteger(quantity)||quantity<=0||(units+=quantity)>100)throw Error("Неверное количество или больше 100 товаров.");
      const found=remote.filter(x=>x.offer_id===article);
      if(found.length!==1)throw Error(article+": карточка Ozon не сопоставлена однозначно.");
      if(SHIPPING_ONLY.has(article)){
        const matched=(ownRows.data??[]).filter(x=>x.article===article);
        if(matched.length!==1||matched[0].is_active!==true)throw Error(article+": не найдено активное изделие ERP.");
        shippingOnlyCount+=quantity;
        continue;
      }
      const matched=(resaleRows.data??[]).filter(x=>x.article===article);
      if(matched.length!==1||matched[0].is_active!==true||matched[0].item_type!=="resale_product")
        throw Error(article+": поддерживается только однозначно сопоставленный активный товар на перепродажу либо салфетки SAL-001/SAL-005.");
      const barcode=str(matched[0].barcode);
      validateBarcode(barcode);
      const codes=[str(found[0].barcode),...(Array.isArray(found[0].barcodes)?found[0].barcodes.map(str):[])];
      if(!codes.includes(barcode))throw Error(article+": штрихкод ERP не подтверждён карточкой Ozon.");
      items.push({article,barcode,quantity});
      productCount+=quantity;
    }
    return {number:p.posting_number,labelCode:labelCode(p.barcodes,p.scanit),items,footer:singleShippingFooter(p,remote)};
  });
  return {orders,productCount,shippingOnlyCount};
}
