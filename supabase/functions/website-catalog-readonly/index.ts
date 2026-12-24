import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import {equal} from '../ozon-delivery-oauth/logic.mjs';
import {publicCatalog,readCatalogSnapshot} from './catalog-logic.mjs';
const env=(name:string)=>Deno.env.get(name)||'';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
const respond=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers});
let cache:{until:number,variants:unknown}|null=null;let inFlight:Promise<unknown>|null=null;
Deno.serve(async req=>{
 if(req.method!=='POST')return respond(405,{ok:false,code:'invalid_request'});
 const mode=req.headers.get('x-website-catalog-mode');if(mode!=='public'&&mode!=='preview')return respond(403,{ok:false,code:'invalid_request'});
 const key=mode==='public'?env('OZON_DELIVERY_PROXY_SECRET'):env('OZON_DELIVERY_PREVIEW_PROXY_SECRET');
 if(key.length<32||!equal(req.headers.get('x-website-catalog-proxy')||'',key))return respond(403,{ok:false,code:'invalid_request'});
 if(env('WEBSITE_CATALOG_DISABLED')==='true')return respond(503,{ok:false,code:'catalog_pending'});
 try{const body=await req.text();if(body.length>128||JSON.parse(body).action!=='list')return respond(400,{ok:false,code:'invalid_request'});if(cache&&cache.until>Date.now())return respond(200,{ok:true,variants:cache.variants});if(!inFlight){const db=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});inFlight=(async()=>publicCatalog(await readCatalogSnapshot(db)))();}try{const variants=await inFlight;cache={until:Date.now()+5000,variants};return respond(200,{ok:true,variants});}finally{inFlight=null;}}catch{return respond(503,{ok:false,code:'catalog_unavailable'})}
});
