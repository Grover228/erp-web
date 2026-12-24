// Public website -> allowlisted read-only Edge API. Administrative actions never pass this route.
import {createHmac} from 'node:crypto';
const edge='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/ozon-delivery-readonly';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex','Referrer-Policy':'strict-origin-when-cross-origin','X-Content-Type-Options':'nosniff'};
const reply=(status,code)=>new Response(JSON.stringify({ok:false,code}),{status,headers});
export async function POST(request){
 const origin=new URL(request.url).origin;
 const isProduction=origin==='https://streetstream.ru';
 const isPreview=process.env.VERCEL_ENV==='preview'&&origin==='https://'+process.env.VERCEL_URL;
 if(request.headers.get('origin')!==origin||(!isProduction&&!isPreview))return reply(403,'invalid_origin');
 const key=isProduction?process.env.OZON_DELIVERY_PROXY_SECRET:process.env.OZON_DELIVERY_PREVIEW_PROXY_SECRET;
 if(!key||key.length<32||process.env.OZON_DELIVERY_READONLY_ENABLED!=='true')return reply(503,'delivery_pending');
 if(Number(request.headers.get('content-length')||0)>4096)return reply(413,'invalid_request');
 try{
  const raw=await request.text();if(raw.length>4096)return reply(413,'invalid_request');
  const body=JSON.parse(raw);if(!['status','points','quote','owner-status','owner-quote'].includes(body?.action))return reply(403,'invalid_request');
  // Only whitelisted fields pass to Edge. No arbitrary URLs or admin setup secrets. Only the separately authenticated owner pilot accepts a contact field, validated by Edge.
  let clean={action:body.action};
  if(body.action==='points')clean={...clean,lat:body.lat,long:body.long,zoom:body.zoom};
  if(body.action==='quote'||body.action==='owner-quote')clean={...clean,pointId:body.pointId,lines:body.lines,phoneConsent:body.phoneConsent};
  if(body.action==='owner-quote')clean.pilotPhone=body.pilotPhone;
  const ip=request.headers.get('x-vercel-forwarded-for')||request.headers.get('x-forwarded-for')||'unknown';
  const fingerprint=createHmac('sha256',key).update(ip.split(',')[0].trim().slice(0,100)).digest('hex');
  const out={'Content-Type':'application/json','x-delivery-proxy-secret':key,'x-delivery-client-key':fingerprint,'x-delivery-mode':isPreview?'preview':'public'};
  if(['quote','owner-status','owner-quote'].includes(body.action)){
   const auth=request.headers.get('authorization');
   if(!auth||!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(auth))return reply(401,'verified_phone_required');
   out['x-ss-customer-token']=auth.slice(7);
  }
  const r=await fetch(edge,{method:'POST',headers:out,body:JSON.stringify(clean),signal:AbortSignal.timeout(22000)});
  return new Response(r.body,{status:r.status,headers});
 }catch{return reply(503,'delivery_unavailable')}
}
