export const maxPhotos=30;
const uuid="[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
export const localIdOk=value=>typeof value==="string"&&new RegExp("^"+uuid+"$","i").test(value);
export const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const urls=value=>typeof value==="string"?(value?[value]:[]):value;
export function trustedPhoto(value,origin){
  if(typeof value!=="string"||value.length>2000||/[\\\s]/.test(value))return false;
  try{
    const u=new URL(value);
    if(u.protocol!=="https:"||u.username||u.password||u.port||u.hash)return false;
    return /^(?:[a-z0-9-]+\.)*(?:ozon\.ru|ozone\.ru|ozonusercontent\.com|ozoncdn\.com)$/i.test(u.hostname)||erpPhoto(value,origin);
  }catch{return false}
}
export function erpPhoto(value,origin){
  if(typeof value!=="string"||value.length>2000||/[\\\s]/.test(value))return false;
  try{
    const u=new URL(value);
    return u.protocol==="https:"&&u.origin===origin&&!u.username&&!u.password&&!u.search&&!u.hash&&
      new RegExp("^/storage/v1/object/public/product-images/ozon/"+uuid+"\\.(jpg|png)$","i").test(u.pathname);
  }catch{return false}
}
export function currentGallery(remote,origin){
  const cover=urls(remote?.primary_image), photos=remote?.images, color=urls(remote?.color_image??[]);
  if(!Array.isArray(cover)||cover.length>1||!Array.isArray(photos)||!Array.isArray(color)||color.length>1||
    [...cover,...photos,...color].some(u=>!trustedPhoto(u,origin)))throw Error("Ozon не вернул полную галерею");
  const before=cover.length?[cover[0],...photos.filter(u=>u!==cover[0])]:[...photos];
  if(new Set(before).size!==before.length||before.length>maxPhotos)throw Error("Нельзя подтвердить порядок текущих фото");
  return {before,color:color[0]??""};
}
export function makePlan(gallery,added,origin,mode="append"){
  if(!["append","replace"].includes(mode))throw Error("Неизвестный режим галереи");
  if(!Array.isArray(added)||!added.length||added.some(u=>!erpPhoto(u,origin)))
    throw Error("Нужны новые фото из ERP");
  const after=mode==="replace"?[...added]:[...gallery.before,...added];
  if(after.length>maxPhotos||new Set(after).size!==after.length)
    throw Error("Нужны уникальные фото из ERP, не более 30 фотографий");
  return {before:gallery.before,after,color:gallery.color,...(mode==="replace"?{mode}: {})};
}
export function picturesPayload(offer,plan){
  const fields=plan.mode==="replace"?{primary_image:plan.after[0],images:plan.after.slice(1)}:{images:plan.after};
  return {items:[{offer_id:offer,...fields,...(plan.color?{color_image:plan.color}:{})}]};
}
export function coverFixReady(receipt,gallery,origin){
  const p=receipt?.plan;
  return receipt?.state==="accepted"&&p?.mode==="replace"&&!p.cover_retry&&p.before.length>0&&
   p.after.length>0&&gallery.color===p.color&&gallery.before.length===p.after.length+1&&
   gallery.before[0]===p.before[0]&&
   (same(gallery.before.slice(1),p.after)||(typeof origin==="string"&&
     gallery.before.slice(1).every((url,i)=>url===p.after[i]||(trustedPhoto(url,origin)&&!erpPhoto(url,origin)&&!p.before.includes(url)))&&
     new Set(gallery.before).size===gallery.before.length));
}
export function agrees(plan,gallery){
  return same(plan.before,gallery.before)&&plan.color===gallery.color;
}
export function confirmed(plan,gallery,origin,allowRehost){
  const keep=plan.mode==="replace"?[]:plan.before;
  if(gallery.color!==plan.color||gallery.before.length!==plan.after.length||
     !keep.every((u,i)=>gallery.before[i]===u))return false;
  const additions=gallery.before.slice(keep.length);
  const requested=plan.after.slice(keep.length);
  return additions.every((u,i)=>u===requested[i]||(allowRehost&&trustedPhoto(u,origin)&&!erpPhoto(u,origin)&&!plan.before.includes(u)));
}
export function verifyLink(offer,localId,kind,local,mapping,snapshot,remote){
  const pid=Number(mapping?.ozon_product_id);
  const saved=snapshot?.remote_snapshot;
  const direct=kind==="product"&&String(mapping?.product_id??"")===localId;
  const mirrored=snapshot?.imported_at&&String(snapshot.ozon_product_id)===String(pid)&&saved?.local_id===localId&&
    saved?.local_kind===kind&&saved?.info?.offer_id===offer&&
    (kind==="product"?snapshot.product_id===localId:snapshot.product_id==null)&&!mapping?.product_id;
  if(local?.id!==localId||local?.article!==offer||!Number.isSafeInteger(pid)||pid<1||
     mapping?.offer_id!==offer||remote?.offer_id!==offer||Number(remote?.id)!==pid||(!direct&&!mirrored))
     throw Error("Связь артикула ERP с товаром Ozon не подтверждена");
  return pid;
}

export const sameMeta=(x,y)=>Boolean(x&&y&&String(x.description??"").trim()===String(y.description??"").trim()&&Number(x.length)===Number(y.length));
export function metadataPlan(before,description,length){
  description=String(description??"").trim(); length=String(length??"").trim();
  if(!description||description.length>6000||!/^\d+(?:\.\d+)?$/.test(length)||Number(length)<=0||Number(length)>200)
    throw Error("Нужны аннотация до 6000 символов и действительная длина в см");
  const after={description,length};if(sameMeta(before,after))throw Error("Нет изменений");
  return {before,after};
}
export function metadataPayload(offer,plan){
  const {before,after}=plan;
  const attributes=[...(String(before.description??"").trim()!==after.description?[{id:4191,complex_id:0,values:[{value:after.description}]}]:[]),...(Number(before.length)!==Number(after.length)?[{id:8415,complex_id:0,values:[{value:after.length}]}]:[])];
  return {items:[{offer_id:offer,attributes}]};
}
