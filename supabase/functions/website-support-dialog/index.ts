import {createClient} from 'npm:@supabase/supabase-js@2.49.8';
import {parseDialogRequest,readDialog} from './logic.mjs';
const ORIGIN='https://streetstream.ru';
const source='https://b90c67a9264dea448e7e4d1d937a657f.supa.tatnet.cloud/rest/v1/rpc/read_website_support_dialog';
// Project public routing key only; no signing or service-role credential crosses projects.
const publishable='sb_publishable_E3Qxs6boqz8bCkfmPBcEwcwykudG';
const env=(n:string)=>Deno.env.get(n)||'';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, private','Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Vary':'Origin'};
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers});
Deno.serve(async req=>{
 if(req.headers.get('origin')!==ORIGIN)return reply(403,{ok:false,code:'invalid_origin'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply(405,{ok:false,code:'invalid_request'});
 let eventId:string;
 try{eventId=parseDialogRequest(await req.text())}catch{return reply(400,{ok:false,code:'invalid_request'})}
 const token=req.headers.get('authorization')||'';
 if(!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(token))return reply(401,{ok:false,code:'auth_required'});
 try{
  const client=createClient(env('SUPABASE_URL'),env('SUPABASE_ANON_KEY'),{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
  const server=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
  const result=await readDialog({eventId,
   authorize:async()=>{
    const {data,error}=await client.auth.getUser();if(error||!data.user)return null;
    const active=await client.rpc('erp_is_admin');return !active.error&&active.data===true?data.user.id:null;
   },
   sign:(actor:string,id:string)=>server.rpc('erp_support_dialog_sign',{p_actor:actor,p_event:id}),
   fetchDialog:async(signed:unknown)=>{
    const response=await fetch(source,{method:'POST',headers:{apikey:publishable,'Content-Type':'application/json'},body:JSON.stringify(signed),redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw Error('feed_unavailable');
    const raw=await response.text();if(raw.length>300000)throw Error('feed_unavailable');return JSON.parse(raw);
   }
  });
  return reply(result.status,result.body);
 }catch{return reply(503,{ok:false,code:'feed_unavailable'})}
});
