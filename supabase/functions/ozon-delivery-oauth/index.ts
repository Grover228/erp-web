import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import {authorizationUrl,hash,equal,hex,tokenExchange} from './logic.mjs';
import {readOnly,searchRequest,mapIds,parsePoints} from './read-only.mjs';
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','Content-Type':'text/plain; charset=utf-8','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"};
const reply=(s:string,status=200,extra:Record<string,string>={})=>new Response(s,{status,headers:{...headers,...extra}});
const cookie='__Host-ss-ozon=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0';
const env=(n:string)=>Deno.env.get(n)||'';
const page='<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Ozon Доставка</title><h1>Настройка Ozon Доставки</h1><p>Только для владельца магазина.</p><form method="post"><label>Одноразовый код настройки <input name="setup" type="password" autocomplete="off" required></label> <button>Подключить</button></form></html>';
Deno.serve(async req=>{
 const proxy=env('OZON_DELIVERY_PROXY_SECRET'),setup=env('OZON_DELIVERY_SETUP_CODE'),clientId=env('OZON_DELIVERY_CLIENT_ID'),secret=env('OZON_DELIVERY_CLIENT_SECRET');
 if(proxy.length<32||setup.length<32||!clientId||!secret||env('OZON_DELIVERY_AUTH_ENABLED')!=='true')return reply('Настройка ещё не завершена.',503);
 if(!equal(req.headers.get('x-delivery-proxy-secret')||'',proxy))return reply('Запрос отклонён.',403);
 const db=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
 async function rpc(name:string,args:Record<string,unknown>){const {data,error}=await db.rpc(name,args);if(error)throw Error('Storage failed');return data;}
 const u=new URL(req.url);
 try{
  if(req.method==='POST'){
   const form=await req.formData();if(!equal(String(form.get('setup')??''),setup))return reply('Неверный код настройки.',403);
   if(await rpc('ozon_delivery_has_token',{}))return reply('Доступ уже подключён.',409);
   // Independent random, single-use server-side state. HttpOnly cookie binds it to this browser.
   const state=hex(crypto.getRandomValues(new Uint8Array(32)));
   await rpc('ozon_delivery_begin_state',{p_hash:await hash(state)});
   return reply('',303,{'Location':authorizationUrl(clientId,state),'Set-Cookie':'__Host-ss-ozon='+state+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=300'});
  }
  if(req.method!=='GET')return reply('Метод не поддерживается.',405);
  if(u.searchParams.get('result')==='connected')return reply(await rpc('ozon_delivery_has_token',{})?'Доступ Ozon Доставки сохранён. Можно закрыть страницу.':'Подключение ещё не завершено.');
  if(!u.searchParams.has('code')&&!u.searchParams.has('error')&&!u.searchParams.has('state'))return reply(page,200,{'Content-Type':'text/html; charset=utf-8'});
  const state=u.searchParams.get('state')??'',code=u.searchParams.get('code')??'',browser=req.headers.get('cookie')?.match(/(?:^|; *)__Host-ss-ozon=([a-f0-9]{64})(?:;|$)/)?.[1]??'';
  if(!/^[a-f0-9]{64}$/.test(state)||!equal(browser,state)||!await rpc('ozon_delivery_consume_state',{p_hash:await hash(state)}))return reply('Срок подтверждения истёк. Начните настройку заново.',403,{'Set-Cookie':cookie});
  if(u.searchParams.has('error')||!code||code.length>4096)return reply('Доступ не был подтверждён.',400,{'Set-Cookie':cookie});
  if(await rpc('ozon_delivery_has_token',{}))return reply('Доступ уже подключён.',409,{'Set-Cookie':cookie});
  const grant=await tokenExchange({clientId,clientSecret:secret,code,expectedSellerId:'2755428'});
  const saved=await rpc('ozon_delivery_store_initial',{p_payload:grant.payload,p_expiry:grant.expiry});
  if(saved){
   // One-time owner-authorized smoke test; no raw token, buyer, address, code, or point identifiers are logged.
   const probe=(async()=>{try{const map=await readOnly('map',searchRequest(54.183,45.175),grant.payload.access_token);const ids=mapIds(map);const points=ids.length?parsePoints(await readOnly('info',{map_point_ids:ids},grant.payload.access_token),54.183,45.175):[];console.info(JSON.stringify({event:'ozon-delivery-owner-probe',status:'ok',pointCount:points.length}));}catch{console.info(JSON.stringify({event:'ozon-delivery-owner-probe',status:'failed'}));}})();
   const runtime=(globalThis as any).EdgeRuntime;if(runtime?.waitUntil)runtime.waitUntil(probe);else await probe;
  }
  return saved?reply('',303,{'Set-Cookie':cookie,'Location':'https://streetstream.ru/api/ozon-delivery-oauth?result=connected'}):reply('Доступ уже подключён. Новая авторизация не заменяла действующий токен.',409,{'Set-Cookie':cookie});
 }catch{return reply('Не удалось завершить подключение. Начните настройку заново.',502,{'Set-Cookie':cookie});}
});
