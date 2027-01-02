import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {handleUserOAuth} from './vk-user-oauth-logic.mjs';
const origin='https://streetstream.ru',env=(k:string)=>Deno.env.get(k)||'';
export const USER_OAUTH_ENABLED=true; // Exact owner scope approval + staged verification required before flipping.
const error=(code:string)=>Object.assign(new Error(code),{code});
export default async function vkUser(req:Request){
 const requestOrigin=req.headers.get('origin')||'';
 const h={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, private','Vary':'Origin','Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type',...(requestOrigin===origin?{'Access-Control-Allow-Origin':origin}:{})};
 const reply=(s:number,b:unknown)=>new Response(JSON.stringify(b),{status:s,headers:h});
 if(requestOrigin!==origin)return reply(403,{ok:false,code:'invalid_origin'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:h});
 if(req.method!=='POST')return reply(405,{ok:false,code:'invalid_request'});
 const bearer=req.headers.get('authorization')||'';
 if(!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(bearer))return reply(401,{ok:false,code:'auth_required'});
 try{
  const server=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
  const user=createClient(env('SUPABASE_URL'),env('SUPABASE_ANON_KEY'),{global:{headers:{Authorization:bearer}},auth:{persistSession:false,autoRefreshToken:false}});
  const rpc=async(name:string,args:unknown)=>{const {data,error:e}=await server.rpc(name,args as any);if(e)throw error(e.code==='40001'?'connection_changed':e.code==='22023'?'state_invalid':'storage_unavailable');return data};
  const params=(a:any)=>({p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_state_hash:a.stateHash});
  const result=await handleUserOAuth(req,{
   // Hard disabled by default until owner-approved app scope screenshot/profile acceptance and rollout.
   enabled:USER_OAUTH_ENABLED,
   authorize:async()=>{const {data,error:e}=await user.auth.getUser();if(e||!data.user)return {status:401};const employee=await server.from('employees').select('app_role,is_active').eq('auth_user_id',data.user.id).maybeSingle();if(employee.error||employee.data?.app_role!=='admin'||employee.data.is_active!==true)return {status:403};
    let claims;try{const segment=bearer.split(' ')[1].split('.')[1];claims=JSON.parse(atob(segment.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(segment.length/4)*4,'=')))}catch{return {status:401}};if(claims.sub!==data.user.id||typeof claims.session_id!=='string')return {status:401};return {status:200,owner:data.user.id,session:claims.session_id}},
   status:(owner:string)=>rpc('vk_user_oauth_status',{p_owner:owner}),
   resolve:(a:any)=>rpc('vk_user_oauth_access_for_probe',{p_owner:a.owner,p_group_version:a.groupVersion,p_key_id:a.keyId}),
   postPilot:{enabled:env('VK_TEXT_POST_PILOT_ENABLED')==='true',ownerId:env('VK_TEXT_POST_OWNER_ID'),messageHash:env('VK_TEXT_POST_PILOT_MESSAGE_SHA256'),allowOwnerDrafts:env('VK_TEXT_POST_ALLOW_OWNER_DRAFTS')==='true',managementEnabled:env('VK_POST_MANAGEMENT_ENABLED')==='true'},
   manageStatus:(owner:string,intentId:string|null)=>rpc('vk_post_mgmt_status',{p_owner:owner,p_intent_id:intentId}),
   managePrepare:(a:any)=>rpc('vk_post_mgmt_prepare',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_manifest_text:a.manifestText,p_manifest_hash:a.manifestHash}),
   manageRecover:(a:any)=>rpc('vk_post_mgmt_recover',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_key_id:a.keyId,p_intent_id:a.intentId,p_manifest_hash:a.manifestHash}),
   manageClaim:(a:any)=>rpc('vk_post_mgmt_claim',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_key_id:a.keyId,p_intent_id:a.intentId,p_manifest_hash:a.manifestHash}),
   manageRecordPhoto:(a:any)=>rpc('vk_post_mgmt_record_photo',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_key_id:a.keyId,p_intent_id:a.intentId,p_index:a.index,p_sha256:a.sha256,p_ref:a.ref}),
   manageFinish:(a:any)=>rpc('vk_post_mgmt_finish',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_key_id:a.keyId,p_intent_id:a.intentId,p_state:a.state,p_post_id:a.postId,p_provider_code:a.providerCode}),
   manageVerified:(a:any)=>rpc('vk_post_mgmt_verified',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_key_id:a.keyId,p_intent_id:a.intentId,p_post_id:a.postId}),
   postStatus:(owner:string,intentId:string|null)=>rpc('vk_text_post_status',{p_owner:owner,p_intent_id:intentId}),
   postPrepare:(a:any)=>rpc('vk_text_post_prepare',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_message:a.message,p_message_hash:a.messageHash}),
   postClaim:(a:any)=>rpc('vk_text_post_claim',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_key_id:a.keyId,p_intent_id:a.intentId,p_message_hash:a.messageHash}),
   postFinish:(a:any)=>rpc('vk_text_post_finish',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_key_id:a.keyId,p_intent_id:a.intentId,p_state:a.state,p_post_id:a.postId,p_provider_code:a.providerCode}),
   postVerified:(a:any)=>rpc('vk_text_post_verified',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_key_id:a.keyId,p_intent_id:a.intentId,p_post_id:a.postId}),
   refreshClaim:(a:any)=>rpc('vk_user_oauth_refresh_claim',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_key_id:a.keyId}),
   refreshStage:(a:any)=>rpc('vk_user_oauth_refresh_stage',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_key_id:a.keyId,p_attempt_id:a.attemptId,p_token:a.token,p_permissions_mask:a.mask}),
   refreshFail:(a:any)=>rpc('vk_user_oauth_refresh_fail',{p_owner:a.owner,p_session_hash:a.sessionHash,p_group_version:a.groupVersion,p_key_id:a.keyId,p_attempt_id:a.attemptId}),
   group:()=>rpc('vk_community_status',{}),
   begin:(a:any)=>rpc('vk_user_oauth_begin',{...params(a),p_verifier:a.verifier}),
   cancel:(a:any)=>rpc('vk_user_oauth_cancel',params(a)),
   claim:(a:any)=>rpc('vk_user_oauth_claim',params(a)),
   save:(a:any)=>rpc('vk_user_oauth_stage',{...params(a),p_token:a.token,p_permissions_mask:a.mask}),
   now:()=>Date.now(),fetcher:fetch
  });const b=result.body as any;
  if(result.status>=400&&typeof b.stage==='string')console.warn(JSON.stringify({event:'vk_user_oauth_failure',code:b.code,stage:b.stage,...(b.providerCode!==undefined?{providerCode:b.providerCode}:{})}));
  if(b.publicationPreflight)console.info(JSON.stringify({event:'vk_text_post_preflight_result',...b.publicationPreflight}));
  return reply(result.status,result.body)
 }catch{return reply(503,{ok:false,code:'storage_unavailable'})}
}
