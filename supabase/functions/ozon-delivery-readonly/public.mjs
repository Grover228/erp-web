import {readOnly,mapIds,parsePoints,buildQuote,parseQuote} from '../ozon-delivery-oauth/read-only.mjs';
const AUTH_URL='https://b90c67a9264dea448e7e4d1d937a657f.supa.tatnet.cloud/auth/v1/user';
// This is the already published customer-project key, not ERP service role.
const AUTH_PUBLIC_KEY='sb_publishable_E3Qxs6boqz8bCkfmPBcEwcwykudG';
const cache=new Map(),pending=new Map();const TTL=120000,MAX_CACHE=200;
export const allowedCartIds=Object.freeze(['hat-58','wipes-3','wipes-5','shorts']);
const priceKopecks=Object.freeze({'hat-58':18600,'wipes-3':13900,'wipes-5':22600,'shorts':43400});
export function pricing(lines){
 if(!Array.isArray(lines)||!lines.length||lines.length>10||new Set(lines.map(l=>l.id)).size!==lines.length)throw Error('invalid lines');
 let total=0;for(const l of lines){if(!Object.hasOwn(priceKopecks,l.id)||!Number.isInteger(l.quantity)||l.quantity<1||l.quantity>20)throw Error('invalid item');total+=priceKopecks[l.id]*l.quantity}
 return total;
}
export function validViewport(lat,long,zoom){
 if(typeof lat!=='number'||typeof long!=='number'||!Number.isFinite(lat)||!Number.isFinite(long)||lat<40||lat>83||long<19&&long>-170||long>180||long<-180||!Number.isInteger(zoom)||zoom<10||zoom>19)throw Error('invalid viewport');
 return {lat:Math.round(lat*1000)/1000,long:Math.round(long*1000)/1000,zoom};
}
function viewportReq(lat,long,zoom){
 const delta=Math.min(.7,.035*2**(16-zoom));const dLon=Math.min(1.2,delta*1.7);
 return {viewport:{left_bottom:{lat:Math.max(-90,lat-delta),long:Math.max(-180,long-dLon)},right_top:{lat:Math.min(90,lat+delta),long:Math.min(180,long+dLon)}},zoom};
}
export async function cachedPoints({lat,long,zoom},getAccess){
 const v=validViewport(lat,long,zoom),key=[v.lat,v.long,v.zoom].join(':');
 const found=cache.get(key);if(found&&found.expires>Date.now())return {...found.payload,cached:true};
 if(pending.has(key))return pending.get(key);
 const request=(async()=>{
  const token=await getAccess(),m=await readOnly('map',viewportReq(v.lat,v.long,v.zoom),token);
  if(!Array.isArray(m?.clusters))throw Error('map schema');
  const clusters=m.clusters.filter(c=>Number(c.points_count)>1&&Number.isFinite(c.coordinate?.lat)&&Number.isFinite(c.coordinate?.long)).map(c=>({lat:c.coordinate.lat,long:c.coordinate.long,count:Number(c.points_count)})).slice(0,100);
  const ids=zoom>=14?mapIds(m):[];
  const points=ids.length?parsePoints(await readOnly('info',{map_point_ids:ids},token),lat,long):[];
  const payload={ok:true,points,clusters,cached:false};if(cache.size>=MAX_CACHE)cache.delete(cache.keys().next().value);cache.set(key,{expires:Date.now()+TTL,payload});return payload;
 })();pending.set(key,request);try{return await request}finally{pending.delete(key)}
}
export async function authenticatedCustomer(token,fetcher=fetch){
 if(typeof token!=='string'||!/^[A-Za-z0-9._-]{20,4096}$/.test(token))return null;
 const r=await fetcher(AUTH_URL,{headers:{apikey:AUTH_PUBLIC_KEY,Authorization:'Bearer '+token},signal:AbortSignal.timeout(6000)});
 if(!r.ok)return null;const user=await r.json();return user&&typeof user.id==='string'?user:null;
}
export async function verifiedCustomer(token,fetcher=fetch){
 const user=await authenticatedCustomer(token,fetcher);if(!user)return null;const phone=String(user.phone??'').replace(/^\+/,'');
 // Do not trust user_metadata, client-entered number, or email confirmation.
 if(!user.id||!user.phone_confirmed_at||!Number.isFinite(Date.parse(user.phone_confirmed_at))||!/^7\d{10}$/.test(phone))return null;
 return {id:String(user.id),phone};
}
export async function customerQuote({pointId,lines,skuMap,phoneConsent,verifiedUser,getAccess,allowQuote}){
 if(phoneConsent!==true||!verifiedUser)return {status:401,body:{ok:false,code:'verified_phone_required'}};
 if(!await allowQuote(verifiedUser.id))return {status:429,body:{ok:false,code:'too_many_requests'}};
 let goods;try{goods=pricing(lines)}catch{return {status:400,body:{ok:false,code:'invalid_items'}}}
 let req;try{req=buildQuote({phone:verifiedUser.phone,pointId,lines,skuMap,deliverySchema:'FBS'})}catch{return {status:409,body:{ok:false,code:'product_unavailable'}}}
 const t=await getAccess();
 const available=await readOnly('check',{client_phone:verifiedUser.phone},t);
 if(available?.is_possible!==true)return {status:409,body:{ok:false,code:'buyer_delivery_unavailable'}};
 const quote=parseQuote(await readOnly('quote',req,t),req.items);
 if(!quote)return {status:409,body:{ok:false,code:'quote_unavailable'}};
 const shown=quote.sellerDeliveryCostKopecks;
 // Preliminary total only. Commercial launch/payment not implemented.
 return {status:200,body:{ok:true,quote:{goodsKopecks:goods,deliveryKopecks:shown,totalKopecks:goods+shown,currency:'RUB',estimated:true,deliveries:quote.deliveries.map(({from,to,schema})=>({from,to,schema}))}}};
}
