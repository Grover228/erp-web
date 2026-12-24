// Browser -> same-origin read-only API; no browser credentials or arbitrary Ozon endpoint.
const edge='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/ozon-delivery-readonly';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const reply=(status,code)=>new Response(JSON.stringify({ok:false,code}),{status,headers});
export async function POST(request){
 const origin=new URL(request.url).origin;
 if(request.headers.get('origin')!==origin||origin!=='https://streetstream.ru')return reply(403,'invalid_origin');
 const key=process.env.OZON_DELIVERY_PROXY_SECRET;
 if(process.env.OZON_DELIVERY_READONLY_ENABLED!=='true'||!key||key.length<32)return reply(503,'delivery_pending');
 if(Number(request.headers.get('content-length')||0)>4096)return reply(413,'invalid_request');
 try{
  const raw=await request.text();if(raw.length>4096)return reply(413,'invalid_request');
  const body=JSON.parse(raw);if(!['points','quote-pilot','probe-pilot'].includes(body?.action))return reply(403,'invalid_request');
  const r=await fetch(edge,{method:'POST',headers:{'Content-Type':'application/json','x-delivery-proxy-secret':key},body:raw,signal:AbortSignal.timeout(25000)});
  return new Response(r.body,{status:r.status,headers});
 }catch{return reply(503,'delivery_unavailable')}
}
