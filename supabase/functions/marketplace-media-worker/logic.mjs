export const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
export const safeOffer=x=>typeof x==='string'&&/^[A-Za-z0-9._-]{1,200}$/.test(x);
export function photo(x,origin) {
 if(typeof x!=='string'||x.length>2000||/[\s\\]/.test(x))return false;
 try{
  const u=new URL(x);
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash)return false;
  return (u.origin===origin&&/^\/storage\/v1\/object\/public\/product-images\/ozon\/[0-9a-f-]{36}\.jpg$/i.test(u.pathname)&&!u.search)
  || /^(?:[a-z0-9-]+\.)*(?:ozon\.ru|ozone\.ru|ozonusercontent\.com|ozoncdn\.com|yandex\.net|yandex\.ru|yandexcloud\.net)$/i.test(u.hostname);
 }catch{return false}
}
export function gallery(xs,origin,max=30) {
 if(!Array.isArray(xs)||xs.length>max||xs.some(x=>!photo(x,origin))||new Set(xs).size!==xs.length)throw Error('gallery_invalid');
 return xs;
}
export function ozonGallery(row,offer,expected,origin){
 if(row?.offer_id!==offer||!Number.isSafeInteger(Number(expected))||Number(expected)<1||Number(row.id)!==Number(expected))throw Error('ozon_identity_mismatch');
 const arr=x=>typeof x==='string'?(x?[x]:[]):x;
 const cover=arr(row.primary_image??[]), images=row.images, color=arr(row.color_image??[]);
 if(!Array.isArray(cover)||cover.length>1||!Array.isArray(images)||!Array.isArray(color)||color.length>1)throw Error('ozon_gallery_incomplete');
 return {pictures:gallery([...cover,...images.filter(x=>x!==cover[0])],origin),color:gallery(color,origin)[0]??'',name:String(row.name??'')};
}
export function yandexGallery(row,offer,origin){
 if(row?.offer?.offerId!==offer||row.offer.archived===true)throw Error('yandex_identity_mismatch');
 return {pictures:gallery(row.offer.pictures??[],origin,30),color:'',name:String(row.offer.name??'')};
}
export function planGallery(current,reference,positions,newUrls,origin,market){
 if(!Array.isArray(positions)||!positions.length||new Set(positions).size!==positions.length||positions.some(x=>!Number.isInteger(x)||x<1||x>reference.pictures.length))throw Error('common_positions_invalid');
 if(!newUrls.length||newUrls.some(x=>!photo(x,origin)||new URL(x).origin!==origin))throw Error('assets_invalid');
 const common=positions.map(x=>reference.pictures[x-1]);
 const after=gallery([...newUrls,...common],origin,market==='yandex'?30:30);
 if(eq(current.pictures,after))throw Error('no_change');
 return {mode:'replace',before:current.pictures,after,color:current.color,common,newUrls,reference:reference.pictures};
}
export function payload(market,offer,plan){
 if(!safeOffer(offer)||!Array.isArray(plan.after)||!plan.after.length)throw Error('invalid_payload');
 return market==='ozon'?{items:[{offer_id:offer,primary_image:plan.after[0],images:plan.after.slice(1),...(plan.color?{color_image:plan.color}:{})}]}
 :{offerMappings:[{offer:{offerId:offer,pictures:plan.after}}]};
}
export function readback(plan,current){
 const matches=eq(plan.after,current.pictures)&&plan.color===current.color;
 const unchanged=eq(plan.before,current.pictures)&&plan.color===current.color;
 return {matches,unchanged,pictures:current.pictures,color:current.color,commonExact:plan.common.every((x,i)=>current.pictures[plan.newUrls.length+i]===x),countExact:current.pictures.length===plan.after.length};
}
