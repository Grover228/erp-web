// Same-origin callback gateway. No Seller/Ozon credentials or service-role key in Vercel.
const redirectUri='https://streetstream.ru/api/ozon-delivery-oauth';
const edge='https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/ozon-delivery-oauth';
const baseHeaders={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; form-action 'self' https://seller.ozon.ru; base-uri 'none'; frame-ancestors 'none'"};
const OWNER_FORM='<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ozon Доставка</title><h1>Настройка Ozon Доставки</h1><p>Только для владельца магазина.</p><form method="post" action="/api/ozon-delivery-oauth"><label>Одноразовый код настройки <input name="setup" type="password" autocomplete="off" required></label> <button type="submit">Подключить</button></form></html>';
const fail=(message,status=503)=>new Response(message,{status,headers:{...baseHeaders,'Content-Type':'text/plain; charset=utf-8'}});
async function forward(request){
  const url=new URL(request.url);
  if (url.origin!=='https://streetstream.ru') return fail('OAuth callback belongs to streetstream.ru.',404);
  const key=process.env.OZON_DELIVERY_PROXY_SECRET;
  if (!key || key.length<32) return fail('Настройка Ozon Доставки ещё не завершена.');
  try{
    const headers={'x-delivery-proxy-secret':key};
    if (request.method==='POST'){
      const origin=request.headers.get('origin');
      // no-referrer can cause browsers to send a null Origin for a form navigation.
      // Accept that only for a browser-attested same-origin document navigation. A
      // client still needs the 256-bit owner-only setup code checked by the Edge.
      const sameOriginNavigation=(origin===null||origin==='null')&&request.headers.get('sec-fetch-site')==='same-origin'&&request.headers.get('sec-fetch-mode')==='navigate'&&request.headers.get('sec-fetch-dest')==='document';
      if(origin!=='https://streetstream.ru'&&!sameOriginNavigation) return fail('Запрос отклонён.',403);
      if(Number(request.headers.get('content-length')??0)>4096)return fail('Запрос слишком большой.',413);
      headers['content-type']='application/x-www-form-urlencoded';
    }
    const cookie=request.headers.get('cookie');
    // Forward only our scoped OAuth cookie, never ERP/customer session cookies.
    const stateCookie=cookie?.match(/(?:^|; *)__Host-ss-ozon=([A-Za-z0-9._-]{20,300})(?:;|$)/)?.[1];
    if(stateCookie)headers.cookie='__Host-ss-ozon='+stateCookie;
    const target=new URL(edge);
    if(request.method==='GET'){
      for(const k of ['code','state','error','result']){const v=url.searchParams.get(k); if(v&&v.length<4096)target.searchParams.set(k,v);}
    }
    const body=request.method==='POST'?await request.text():undefined;
    if(body&&body.length>4096)return fail('Запрос слишком большой.',413);
    const upstream=await fetch(target,{method:request.method,headers,body,redirect:'manual',signal:AbortSignal.timeout(20000)});
    // Supabase's default function hostname downgrades HTML responses. Render only this known static form, never upstream HTML.
    if(request.method==='GET'&&!target.search&&upstream.status===200)return new Response(OWNER_FORM,{status:200,headers:{...baseHeaders,'Content-Type':'text/html; charset=utf-8'}});
    const outHeaders=new Headers(baseHeaders);
    const location=upstream.headers.get('location');
    if(location){
      const u=new URL(location,redirectUri);
      if(!(u.origin==='https://seller.ozon.ru'&&u.pathname==='/app/appstore/oauth/authorize')&&!(u.origin==='https://streetstream.ru'&&u.pathname==='/api/ozon-delivery-oauth'&&['','?result=connected'].includes(u.search)))return fail('Запрос отклонён.',502);
      outHeaders.set('location',u.href);
    }
    const setCookie=upstream.headers.get('set-cookie');if(setCookie?.startsWith('__Host-ss-ozon='))outHeaders.set('set-cookie',setCookie);
    outHeaders.set('content-type','text/plain; charset=utf-8');
    return new Response(upstream.body,{status:upstream.status,headers:outHeaders});
  }catch{return fail('Связь с сервисом Ozon Доставки временно недоступна.');}
}
export function GET(request){return forward(request)}
export function POST(request){return forward(request)}
