import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {handleVk} from './vk-connection-logic.mjs';
const origins=new Set(['https://streetstream.ru','https://www.streetstream.ru']);
const env=(k:string)=>Deno.env.get(k)||'';
const error=(code:string)=>Object.assign(new Error(code),{code});
export default async function vk(req:Request){
 const origin=req.headers.get('origin')||'';
 const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, private','Vary':'Origin','Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type',...(origins.has(origin)?{'Access-Control-Allow-Origin':origin}:{})};
 const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers});
 if(!origins.has(origin))return reply(403,{ok:false,code:'invalid_origin'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply(405,{ok:false,code:'invalid_request'});
 const bearer=req.headers.get('authorization')||'';
 if(!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(bearer))return reply(401,{ok:false,code:'auth_required'});
 try{
 const server=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
 const user=createClient(env('SUPABASE_URL'),env('SUPABASE_ANON_KEY'),{global:{headers:{Authorization:bearer}},auth:{persistSession:false,autoRefreshToken:false}});
 const result=await handleVk(req,{
   authorize:async()=>{const {data,error}=await user.auth.getUser();if(error||!data.user)return 401;const e=await server.from('employees').select('app_role,is_active').eq('auth_user_id',data.user.id).maybeSingle();return !e.error&&e.data?.app_role==='admin'&&e.data.is_active===true?200:403},
   status:async()=>{const {data,error:e}=await server.rpc('vk_community_status');if(e)throw error('storage_unavailable');return data},
   read:async(id:string)=>{const {data,error:e}=await server.rpc('vk_community_read',{p_expected_id:id});if(e)throw error('storage_unavailable');return data},
   save:async(token:string,m:any,id:string|null)=>{const {data,error:e}=await server.rpc('vk_community_stage',{p_token:token,p_group_id:m.communityId,p_screen_name:m.screenName,p_group_name:m.name,p_permissions_mask:m.permissionsMask,p_expected_id:id});if(e)throw error(e.code==='40001'?'connection_changed':'storage_unavailable');return data},
   fetcher:fetch
 });return reply(result.status,result.body)
 }catch{return reply(503,{ok:false,code:'storage_unavailable'})}
}
