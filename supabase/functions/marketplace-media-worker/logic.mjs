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

// Compare re-encoded CDN images, not just different URL strings. Small normalized RGB
// sample grid is tolerant of JPEG compression and proportional resizing, not slide swaps.
export function imageGrid(decoded){
 const {width:w,height:h,data}=decoded??{};
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<100||h<100||w*h>25000000||data?.length!==w*h*4)throw Error('image_decode_invalid');
 const out=[];const cols=32,rows=48;
 for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
  const rgb=[0,0,0];
  for(let dy=0;dy<3;dy++)for(let dx=0;dx<3;dx++){
   const px=Math.min(w-1,Math.floor((x+(dx+.5)/3)*w/cols)),py=Math.min(h-1,Math.floor((y+(dy+.5)/3)*h/rows)),i=(py*w+px)*4;
   for(let c=0;c<3;c++)rgb[c]+=data[i+c];
  }
  out.push(...rgb.map(v=>v/9));
 }
 return {ratio:w/h,out};
}
export function gridDiff(a,b){
 if(!a||!b||a.out.length!==b.out.length||Math.abs(a.ratio/b.ratio-1)>.015)return {mean:255,largeFraction:1};
 let sum=0,large=0;for(let i=0;i<a.out.length;i++){const d=Math.abs(a.out[i]-b.out[i]);sum+=d;if(d>25)large++;}
 return {mean:sum/a.out.length,largeFraction:large/a.out.length};
}
export function verifyRehostedGrid(expected,actual){
 if(expected.length!==actual.length||!expected.length)return {matches:false,scores:[]};
 const scores=actual.map((a,i)=>{
  const self=gridDiff(expected[i],a);
  const other=Math.min(255,...expected.map((e,j)=>j===i?255:gridDiff(e,a).mean));
  return {...self,other,match:self.mean<=5&&self.largeFraction<=.05&&other-self.mean>=3}
 });
 return {matches:scores.every(s=>s.match),scores};
}
