export const OFFER = "sal-001";
export const PRODUCT = 7376136612;
const allowed = new Map([[4191,"String"],[4180,"String"],[10097,"String"],[4384,"String"],[4067,"String"],[22126,"Integer"],[11650,"Integer"]]);
// Postgres JSONB can reorder object keys, never gallery array elements.
const canonical = value => Array.isArray(value) ? value.map(canonical) :
  value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])) : value;
const same = (a,b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const safeExisting = value => typeof value === "string" && /^https:\/\/(?:[a-z0-9-]+\.)*(?:ozone\.ru|ozon\.ru|ozoncdn\.com)\/[^\s\\]+$/i.test(value);

export function makeBase(info, attrs, desc, defs) {
  const matches = row => row?.offer_id === OFFER && Number(row.id ?? row.product_id) === PRODUCT;
  if (![info,attrs,desc].every(matches) || info.description_category_id !== 17028718 || info.type_id !== 96018 ||
      attrs.description_category_id !== 17028718 || attrs.type_id !== 96018 ||
      !Array.isArray(defs) || !Array.isArray(attrs.attributes) || typeof desc.description !== "string") throw Error("Связь и категория салфеток не подтверждены");
  const fields = [];
  for (const def of defs) {
    if (!allowed.has(def.id) || def.type !== allowed.get(def.id) || def.dictionary_id !== 0 || def.is_collection || def.attribute_complex_id || typeof def.name !== "string") continue;
    const matches = attrs.attributes.filter(a => a.id === def.id);
    if (matches.length > 1 || (matches[0] && (!Array.isArray(matches[0].values) || matches[0].values.length !== 1 || typeof matches[0].values[0]?.value !== "string"))) continue;
    fields.push({id:def.id, name:def.name, type:def.type, value:def.id === 4191 ? desc.description : matches[0]?.values[0]?.value ?? ""});
  }
  const primary = info.primary_image;
  const other = info.images;
  const color = info.color_image;
  const canAppend = Array.isArray(primary) && primary.length === 1 && Array.isArray(other) && other.every(safeExisting) &&
    primary.every(safeExisting) && Array.isArray(color) && color.length <= 1 && color.every(safeExisting) &&
    [...new Set([...primary,...other])].length < 30;
  return {fields:fields.sort((a,b)=>a.id-b.id),
    gallery:canAppend ? {primary:primary[0],images:[...new Set(other)].filter(v=>v!==primary[0]),color:color[0]??""} : null};
}
export function plan(base, changes, newImage, expectedOrigin) {
  if (!Array.isArray(changes) || changes.length > allowed.size || new Set(changes.map(x=>x?.id)).size !== changes.length) throw Error("Некорректный набор правок");
  const fields = changes.map(change=>{
    const field=base.fields.find(a=>a.id===change?.id);
    const value=typeof change?.value==="string"?change.value.trim():"";
    const max=field?.id===4191?6000:field?.id===4180?200:500;
    if(!field||!value||value.length>max||/<\/?(?:script|style|iframe)\b/i.test(value)||
      (field.type==="Integer"&&!/^[1-9][0-9]{0,5}$/.test(value))) throw Error("Недопустимая правка характеристики");
    return {...field,after:value};
  }).filter(x=>x.after!==x.value);
  let gallery = null;
  if(newImage){
    if(!base.gallery || typeof newImage!=="string") throw Error("Текущую галерею не удалось подтвердить");
    const url=new URL(newImage);
    if(url.origin!==expectedOrigin||url.protocol!=="https:"||url.search||url.hash||!/^\/storage\/v1\/object\/public\/product-images\/ozon\/[0-9a-f-]{36}\.(?:jpg|png)$/.test(url.pathname)) throw Error("Фото должно быть добавлено из ERP");
    gallery={...base.gallery,after:[...base.gallery.images,newImage]};
  }
  return {fields,gallery};
}
export function samePreview(a,b){return same(a,b);}

export function picturesRequest(gallery) {
  if (!gallery?.primary || !Array.isArray(gallery.after) || gallery.after.length < 1 ||
      gallery.after.length > 29 || new Set([gallery.primary,...gallery.after]).size !== gallery.after.length+1) {
    throw Error("Не подтверждён полный порядок фото");
  }
  return {items:[{offer_id:OFFER,images:[gallery.primary,...gallery.after],...(gallery.color?{color_image:gallery.color}:{})}]};
}
