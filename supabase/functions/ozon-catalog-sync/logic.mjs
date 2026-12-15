export function exactMatch(mapping, products, items) {
 const p=products.filter(x=>x.article===mapping.offer_id&&x.is_active===true);
 const i=items.filter(x=>x.article===mapping.offer_id&&x.is_active===true&&x.item_type==="resale_product");
 if(p.length+i.length!==1)throw Error("Нет единственного активного товара по артикулу");
 if(p.length&&(mapping.product_id===null||mapping.product_id===p[0].id))return {kind:"product",row:p[0]};
 if(i.length&&mapping.product_id===null)return {kind:"resale",row:i[0]};
 throw Error("Противоречие сохранённой связи");
}

export function remoteMatch(rows, mapping, idKey) {
 if(!Array.isArray(rows))throw Error("Неизвестный формат ответа Ozon");
 const found=rows.filter(x=>x.offer_id===mapping.offer_id);
 if(found.length!==1||String(found[0][idKey])!==String(mapping.ozon_product_id))throw Error("Не подтверждён артикул и ID Ozon");
 return found[0];
}

export function categoryRows(nodes,parent=0,path=[],out=[]){
 if(!Array.isArray(nodes))throw Error("Неизвестное дерево категорий Ozon");
 for(const n of nodes){
  const id=n.description_category_id||parent;
  const trail=[...path,n.category_name||n.type_name||""].filter(Boolean);
  if(Number.isSafeInteger(id)&&id>0&&Number.isSafeInteger(n.type_id)&&n.type_id>0&&trail.length)out.push({description_category_id:id,type_id:n.type_id,category_path:trail.join(" / "),metadata:{disabled:n.disabled===true}});
  if(Array.isArray(n.children))categoryRows(n.children,id,trail,out);
 }
 return out;
}

export function safeImages(info,attributes){
 const urls=[info.primary_image,info.images,attributes.primary_image,attributes.images,info.color_image,attributes.color_image].flat(2);
 return [...new Set(urls.filter(v=>typeof v==="string"&&/^https:\/\/(?:[a-z0-9-]+\.)*(?:ozon\.ru|ozone\.ru|ozonusercontent\.com|ozoncdn\.com)(?::443)?\/[^\s\\]*$/i.test(v)))];
}

export function compareFields(local,info,attributes,description,definitions){
 const clean=v=>typeof v==="string"?v.trim():typeof v==="number"?String(v):"";
 const valueByName=(names)=>{
  const ids=definitions.filter(d=>names.includes(clean(d.name).toLowerCase())).map(d=>String(d.id));
  const values=[...new Set((attributes.attributes||[]).filter(a=>ids.includes(String(a.id))&&(!a.complex_id||a.complex_id===0)).flatMap(a=>Array.isArray(a.values)?a.values.map(v=>clean(v.value)):[]).filter(Boolean))];
  return values.length===1?values[0]:"";
 };
 const codes=[...new Set([info.barcode,info.barcodes,attributes.barcode,attributes.barcodes].flat().map(clean).filter(Boolean))];
 const remote={name:clean(info.name||attributes.name),description:clean(description?.description),brand:valueByName(["бренд"]),color_name:valueByName(["цвет товара","цвет"]),size_name:valueByName(["российский размер","размер"]),composition:valueByName(["состав материала","состав"]),tnved:valueByName(["код тн вэд еаэс","тн вэд","код тн вэд"]),barcode:codes.length===1?codes[0]:codes.join(", "),gtin:valueByName(["gtin"])};
 return Object.entries(remote).filter(([k,v])=>v&&Object.hasOwn(local,k)).map(([field,value])=>({field,local:clean(local[field]),remote:value,state:!clean(local[field])?"empty":clean(local[field])===value?"same":"different"}));
}
