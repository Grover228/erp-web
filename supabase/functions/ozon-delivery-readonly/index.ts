import {readCatalogSnapshot,validateReservableCart} from "../website-catalog-readonly/catalog-logic.mjs";
import {signQuote,normalizeContact,contactHmac} from './quote-proof.mjs';
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import {equal,tokenExchange,hash} from '../ozon-delivery-oauth/logic.mjs';
import {readOnly,searchRequest,mapIds,parsePoints,buildQuote,parseQuote} from '../ozon-delivery-oauth/read-only.mjs';
import {cachedPoints,verifiedCustomer,authenticatedCustomer,customerQuote} from './public.mjs';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
const reply=(body:Record<string,unknown>,status=200)=>new Response(JSON.stringify(body),{status,headers});
const env=(n:string)=>Deno.env.get(n)||'';
Deno.serve(async req=>{
 const mode=req.headers.get('x-delivery-mode')||'admin';
 const key=mode==='preview'?env('OZON_DELIVERY_PREVIEW_PROXY_SECRET'):env('OZON_DELIVERY_PROXY_SECRET');
 if(req.method!=='POST'||key.length<32||!equal(req.headers.get('x-delivery-proxy-secret')||'',key))return reply({ok:false,code:'invalid_request'},403);
 if(env('OZON_DELIVERY_READONLY_ENABLED')!=='true')return reply({ok:false,code:'delivery_pending'},503);
 const db=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
 async function rpc(name:string,args:Record<string,unknown>){const {data,error}=await db.rpc(name,args);if(error)throw Error('Storage failed');return data;}
 async function getAccess(){
  const lease=crypto.randomUUID(),r=await rpc('ozon_delivery_acquire_token',{p_lease:lease});
  if(r?.status==='valid')return r.access_token;
  if(r?.status!=='refresh')throw Error('OAuth grant unavailable');
  const refreshed=await tokenExchange({clientId:env('OZON_DELIVERY_CLIENT_ID'),clientSecret:env('OZON_DELIVERY_CLIENT_SECRET'),refreshToken:r.refresh_token,expectedSellerId:'2755428'});
  if(!await rpc('ozon_delivery_finish_refresh',{p_lease:lease,p_payload:refreshed.payload,p_expiry:refreshed.expiry}))throw Error('OAuth refresh lease unavailable');
  return refreshed.payload.access_token;
 }
 try{
  const raw=await req.text();if(raw.length>4096)return reply({ok:false,code:'invalid_request'},413);
  const b=JSON.parse(raw);
  if(mode==='public'||mode==='preview'){
   const enabled=mode==='preview'?env('OZON_DELIVERY_PREVIEW_POINTS')==='true':env('OZON_DELIVERY_PUBLIC_POINTS')==='true';
   const quoteEnabled=mode==='preview'?env('OZON_DELIVERY_PREVIEW_QUOTE')==='true':env('OZON_DELIVERY_PUBLIC_QUOTE')==='true';
   const ownerAction=b.action==='owner-status'||b.action==='owner-quote';
   const pilotConfig=mode==='public'&&ownerAction?await rpc('ozon_delivery_owner_pilot_config',{}):null;
   const pilotEnabled=pilotConfig?.enabled===true;
   const draftEnabled=quoteEnabled&&env('OZON_DELIVERY_DRAFT_TEST_ENABLED')==='true'&&!!env('STREETSTREAM_ORDER_QUOTE_HMAC')&&!!env('STREETSTREAM_DRAFT_TEST_USER_ID');
   if(b.action==='status')return reply({ok:true,pointsEnabled:enabled,quoteEnabled,draftEnabled,phoneVerificationEnabled:env('OZON_DELIVERY_PHONE_VERIFICATION_ENABLED')==='true'});
   if(!enabled||!['points','quote','owner-status','owner-quote'].includes(b.action))return reply({ok:false,code:'delivery_pending'},503);
   const fingerprint=req.headers.get('x-delivery-client-key')||'';
   if(!/^[a-f0-9]{64}$/.test(fingerprint))return reply({ok:false,code:'invalid_request'},403);
   const isOwner=b.action==='owner-status'||b.action==='owner-quote';
   if(isOwner&&!pilotEnabled)return reply({ok:false,code:'delivery_pending'},503);
   if(!await rpc('ozon_delivery_public_allow',{p_subject:fingerprint,p_action:b.action==='points'||b.action==='owner-status'?'points':'quote'}))return reply({ok:false,code:'too_many_requests'},429);
   if(b.action==='points')return reply(await cachedPoints({lat:b.lat,long:b.long,zoom:b.zoom},getAccess));
   if(!isOwner&&!quoteEnabled)return reply({ok:false,code:'delivery_pending'},503);
   let customer,contactProof:string|null=null;
   if(isOwner){
     const u=await authenticatedCustomer(req.headers.get('x-ss-customer-token')||'');
     if(!u||u.id!==pilotConfig.user_id||!u.email_confirmed_at||!Number.isFinite(Date.parse(u.email_confirmed_at)))return reply({ok:false,code:'verified_phone_required'},403);
     if(b.action==='owner-status')return reply({ok:true,ownerPilot:true});
     const phone=normalizeContact(b.pilotPhone);
     if(!phone||b.phoneConsent!==true)return reply({ok:false,code:'verified_phone_required'},400);
     contactProof=await contactHmac(phone,pilotConfig.key);
     if(!equal(contactProof,pilotConfig.contact_hmac))return reply({ok:false,code:'pilot_contact_not_allowed'},403);
     customer={id:u.id,phone};
   }else customer=await verifiedCustomer(req.headers.get('x-ss-customer-token')||'');
   if(customer&&!validateReservableCart(b.lines,await readCatalogSnapshot(db)))return reply({ok:false,code:'product_unavailable'},409);
   const result=await customerQuote({pointId:b.pointId,lines:b.lines,skuMap:JSON.parse(env('OZON_DELIVERY_SKU_MAP')||'{}'),phoneConsent:b.phoneConsent,verifiedUser:customer,getAccess,allowQuote:async(id:string)=>await rpc('ozon_delivery_public_allow',{p_subject:await hash('customer:'+id),p_action:'quote'})});
   if((isOwner||draftEnabled)&&result.status===200&&customer?.id===(isOwner?pilotConfig.user_id:env('STREETSTREAM_DRAFT_TEST_USER_ID'))){
    const pointInfo=await readOnly('info',{map_point_ids:[String(b.pointId)]},await getAccess());
    const point=pointInfo.points?.find((x:any)=>x.enabled===true&&String(x.delivery_method?.map_point_id)===String(b.pointId));
    const address=String(point?.delivery_method?.address||'').slice(0,400);
    if(!address)return reply({ok:false,code:'quote_unavailable'},409);
    const q=result.body.quote;
    const proof=await signQuote({sub:customer.id,pickupId:String(b.pointId),pickupAddress:address,items:b.lines,goodsKopecks:q.goodsKopecks,deliveryKopecks:q.deliveryKopecks,totalKopecks:q.totalKopecks,deliveries:q.deliveries,recipientSource:isOwner?'owner_authorized_pilot':'auth_verified',...(isOwner?{contactHmac:contactProof}:{})},isOwner?pilotConfig.key:env('STREETSTREAM_ORDER_QUOTE_HMAC'));
    return reply({...result.body,draftProof:proof},result.status);
   }
   return reply(result.body,result.status);
  }
  if(mode!=='admin')return reply({ok:false,code:'invalid_request'},403);
  const pilot=b.action==='quote-pilot'||b.action==='probe-pilot'||b.action==='compare-pilot';
  if(!pilot&&b.action!=='points')return reply({ok:false,code:'invalid_request'},403);
  // Pilot owner-only. Number comes from separately verified environment, never an arbitrary browser phone.
  if(pilot&&(!env('OZON_DELIVERY_SETUP_CODE')||!equal(String(b.setup??''),env('OZON_DELIVERY_SETUP_CODE'))))return reply({ok:false,code:'invalid_request'},403);
  if(!pilot&&env('OZON_DELIVERY_PUBLIC_POINTS')!=='true')return reply({ok:false,code:'delivery_pending'},503);
  if(b.action==='points'){
   if(typeof b.lat!=='number'||typeof b.long!=='number')return reply({ok:false,code:'invalid_location'},400);
   const mapReq=searchRequest(b.lat,b.long),t=await getAccess(),m=await readOnly('map',mapReq,t);
   const ids=mapIds(m); if(!ids.length)return reply({ok:true,points:[]});
   const info=await readOnly('info',{map_point_ids:ids},t);
   return reply({ok:true,points:parsePoints(info,b.lat,b.long)});
  }
  const t=await getAccess();
  if(b.action==='probe-pilot'){
   const map=await readOnly('map',searchRequest(54.183,45.175),t);const ids=mapIds(map);
   const points=ids.length?parsePoints(await readOnly('info',{map_point_ids:ids},t),54.183,45.175):[];
   return reply({ok:true,readOnly:true,pointCount:points.length,points});
  }
  // Only an owner-authorized request may supply a one-time test number. It is
  // not persisted, logged, echoed, or accepted on the public points path.
  const phone=typeof b.testPhone==='string'?b.testPhone:'';
  if(!/^7\d{10}$/.test(phone)||b.phoneConfirmed!==true)return reply({ok:false,code:'verified_phone_required'},409);
  const skuMap=JSON.parse(env('OZON_DELIVERY_SKU_MAP')||'{}');
  const centers={moscow:[55.7558,37.6173],ekaterinburg:[56.8389,60.6057],novosibirsk:[55.0302,82.9204],saransk:[54.183,45.175]};
  const requested=b.action==='compare-pilot'?b.cities:[b.city??null];
  if(!Array.isArray(requested)||requested.length<1||requested.length>3||new Set(requested).size!==requested.length||requested.some(c=>c!==null&&!Object.hasOwn(centers,c)))return reply({ok:false,code:'invalid_city'},400);
  const started=performance.now();
  const checkedAt=performance.now();
  const available=await readOnly('check',{client_phone:phone},t);
  const buyerCheckMs=Math.round(performance.now()-checkedAt);
  if(available?.is_possible!==true)return reply({ok:false,code:'buyer_delivery_unavailable'},409);
  const results=await Promise.all(requested.map(async city=>{
    const t0=performance.now();let pointId=b.pointId,point=null,mapMs=0,infoMs=0;
    try{
     if(city!==null){
      const [lat,long]=centers[city as keyof typeof centers];
      let k=performance.now();const map=await readOnly('map',searchRequest(lat,long),t);mapMs=Math.round(performance.now()-k);
      const ids=mapIds(map);k=performance.now();const points=ids.length?parsePoints(await readOnly('info',{map_point_ids:ids},t),lat,long):[];infoMs=Math.round(performance.now()-k);
      point=points[0]??null;if(!point)return {city,ok:false,code:'point_unavailable',mapMs,infoMs};pointId=point.id;
     }
     const query=buildQuote({phone,pointId,lines:b.lines,skuMap,deliverySchema:'FBS'});
     const k=performance.now();const quote=parseQuote(await readOnly('quote',query,t),query.items);const checkoutMs=Math.round(performance.now()-k);
     if(!quote)return {city,ok:false,code:'quote_unavailable',mapMs,infoMs,checkoutMs};
     return {city,ok:true,quote,...(point?{point}:{}),timingsMs:{mapMs,infoMs,checkoutMs,total:Math.round(performance.now()-t0)}};
    }catch{return {city,ok:false,code:'delivery_unavailable',elapsedMs:Math.round(performance.now()-t0)}}
  }));
  if(b.action==='compare-pilot')return reply({ok:true,buyerCheckMs,elapsedMs:Math.round(performance.now()-started),results});
  const single=results[0];return reply({...single,buyerCheckMs},single.ok?200:409);
 }catch{return reply({ok:false,code:'delivery_unavailable'},503)}
});
