import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import {equal,tokenExchange} from '../ozon-delivery-oauth/logic.mjs';
import {readOnly,searchRequest,mapIds,parsePoints,buildQuote,parseQuote} from '../ozon-delivery-oauth/read-only.mjs';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
const reply=(body:Record<string,unknown>,status=200)=>new Response(JSON.stringify(body),{status,headers});
const env=(n:string)=>Deno.env.get(n)||'';
Deno.serve(async req=>{
 const key=env('OZON_DELIVERY_PROXY_SECRET');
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
  const b=JSON.parse(raw),pilot=b.action==='quote-pilot'||b.action==='probe-pilot';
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
  const phone=env('OZON_DELIVERY_TEST_PHONE');
  if(!/^7\d{10}$/.test(phone)||env('OZON_DELIVERY_TEST_PHONE_CONFIRMED')!=='true')return reply({ok:false,code:'verified_phone_required'},409);
  const skuMap=JSON.parse(env('OZON_DELIVERY_SKU_MAP')||'{}');
  let pointId=b.pointId,point=null;
  // Owner-only comparative Moscow pilot: select a genuine Ozon pickup point near its centre.
  if(b.city==='moscow'){
    const lat=55.7558,long=37.6173;
    const ids=mapIds(await readOnly('map',searchRequest(lat,long),t));
    const points=ids.length?parsePoints(await readOnly('info',{map_point_ids:ids},t),lat,long):[];
    point=points[0]??null;if(!point)return reply({ok:false,code:'point_unavailable'},409);pointId=point.id;
  }
  const query=buildQuote({phone,pointId,lines:b.lines,skuMap,deliverySchema:'FBS'});
  const available=await readOnly('check',{client_phone:phone},t);
  if(available?.is_possible!==true)return reply({ok:false,code:'buyer_delivery_unavailable'},409);
  const quote=parseQuote(await readOnly('quote',query,t),query.items);
  if(!quote)return reply({ok:false,code:'quote_unavailable'},409);
  return reply({ok:true,quote,...(point?{point}:{} )});
 }catch{return reply({ok:false,code:'delivery_unavailable'},503)}
});
