import {managePosts,managementEnabled} from './vk-post-management-logic.mjs';
import {handleTextPost,textPostEnabled,safePostPreflightError} from './vk-text-post-pilot-logic.mjs';
// VK ID OAuth 2.1. Disabled until exact Web app scopes are reviewed. No publication methods.
export const APP_ID=55009197, GROUP_ID=235899081;
export const REDIRECT='https://streetstream.ru/api/vk-oauth-callback';
const AUTHORIZE='https://id.vk.ru/authorize', EXCHANGE='https://id.vk.ru/oauth2/auth';
const REQUIRED=['wall','photos','groups'];
const stateRe=/^[A-Za-z0-9_-]{43}$/,valueRe=/^[A-Za-z0-9._~-]{1,4096}$/,deviceRe=/^[A-Za-z0-9._~-]{1,512}$/;
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const base64url=b=>btoa(String.fromCharCode(...b)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const random=()=>base64url(crypto.getRandomValues(new Uint8Array(32)));
const digest=async v=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v)));
export const hash=async v=>[...await digest(v)].map(x=>x.toString(16).padStart(2,'0')).join('');
const err=(code,stage,providerCode)=>Object.assign(new Error(code),{code,stage,providerCode});
const stages=new Set(['exchange_http','exchange_json','exchange_state','exchange_access','exchange_refresh','exchange_user','exchange_expiry','exchange_type','exchange_scope','api_permissions','api_identity','api_admin','api_settings','save','refresh_exchange','refresh_state','refresh_rotation','refresh_identity','refresh_save','wall_read','photo_upload_server']);
const oauthCodes=new Set(['invalid_request','invalid_grant','invalid_client','unauthorized_client','access_denied','unsupported_grant_type','invalid_scope','server_error','temporarily_unavailable']);
const safeProviderCode=v=>Number.isSafeInteger(v)&&v>=1&&v<=99999?v:typeof v==='string'&&oauthCodes.has(v)?v:null;
const detail=(stage,providerCode)=>({...(stages.has(stage)?{stage}:{}),...(safeProviderCode(providerCode)!==null?{providerCode:safeProviderCode(providerCode)}:{})});
const codeAllow=new Set(['invalid_request','state_invalid','not_enabled','group_changed','provider_unavailable','provider_rejected','scope_missing','not_group_admin','storage_unavailable','authorization_expired','connection_changed','user_cancelled','refresh_pending','reauth_required']);
const fail=(status,code,stage,providerCode)=>({status,body:{ok:false,code,...detail(stage,providerCode)}});
const success=data=>({status:200,body:{ok:true,...data}});
export const validCallback=(b)=>b&&typeof b.state==='string'&&stateRe.test(b.state)&&typeof b.code==='string'&&valueRe.test(b.code)&&typeof b.device_id==='string'&&deviceRe.test(b.device_id);
export function parseScopes(s){return typeof s==='string'?[...new Set(s.split(/[ ,]+/).filter(Boolean))]:[]}
const scopesOk=s=>REQUIRED.every(x=>parseScopes(s).includes(x));
const asMask=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const maskOk=m=>asMask(m)!==null&&(m&4)===4&&(m&8192)===8192&&(m&262144)===262144;
const exactKeys=(b,keys)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).sort().join(',')===keys;
function connectionMeta(m,now){
 if(m==null)return null;
 if(!uuid.test(m.id)||m.group_id!==GROUP_ID||m.app_id!==APP_ID||!Number.isSafeInteger(m.vk_user_id)||m.vk_user_id<1||!scopesOk(m.scopes)||typeof m.expires_at!=='string'||!Number.isFinite(Date.parse(m.expires_at))||typeof m.verified_at!=='string'||!Number.isFinite(Date.parse(m.verified_at)))throw err('storage_unavailable');
 if(!['unverified','supported','unsupported'].includes(m.settings_read))throw err('storage_unavailable');
 const refreshState=m.refresh_state??'available';
 if(!['available','pending','reauth_required'].includes(refreshState))throw err('storage_unavailable');
 return {id:m.id,groupId:m.group_id,appId:m.app_id,userId:m.vk_user_id,scopes:REQUIRED,expiresAt:m.expires_at,verifiedAt:m.verified_at,active:Date.parse(m.expires_at)>now&&refreshState==='available',needsRefresh:Date.parse(m.expires_at)<=now+120000,refreshState,settingsRead:m.settings_read};
}
async function limited(req,max){
 const n=Number(req.headers.get('content-length')??0);if(!Number.isFinite(n)||n<0||n>max)throw err('invalid_request');
 const rd=req.body?.getReader();if(!rd)throw err('invalid_request');let total=0,parts=[];try{for(;;){const x=await rd.read();if(x.done)break;total+=x.value.byteLength;if(total>max){await rd.cancel();throw err('invalid_request')}parts.push(x.value)}}finally{rd.releaseLock()}
 const b=new Uint8Array(total);let pos=0;for(const p of parts){b.set(p,pos);pos+=p.length}try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b))}catch{throw err('invalid_request')}
}
async function fetchJson(fetcher,url,body,stage){
 let r;try{r=await fetcher(url,{method:'POST',body,headers:{'Content-Type':'application/x-www-form-urlencoded'},redirect:'error',signal:AbortSignal.timeout(15000)})}catch{throw err('provider_unavailable',stage)}
 let j;try{j=await limited(r,262144)}catch{throw err('provider_rejected',stage==='exchange_http'?'exchange_json':stage)}
 if(!r.ok||!j||j.error)throw err('provider_rejected',stage,j?.error?.error_code??j?.error_code??j?.error);return j;
}
export async function tokenExchange(fetcher,b,verifier,now){
 if(!validCallback(b)||!stateRe.test(verifier))throw err('state_invalid');
 // Official VK SDK auth.ts exchangeCode: code in POST body; other documented parameters in query.
 const u=new URL(EXCHANGE);u.search=new URLSearchParams({grant_type:'authorization_code',redirect_uri:REDIRECT,client_id:String(APP_ID),code_verifier:verifier,state:b.state,device_id:b.device_id});
 const j=await fetchJson(fetcher,u.toString(),new URLSearchParams({code:b.code}),'exchange_http');
 if(j.state!==b.state)throw err('provider_rejected','exchange_state');
 if(typeof j.access_token!=='string'||j.access_token.length<20||!valueRe.test(j.access_token))throw err('provider_rejected','exchange_access');
 if(typeof j.refresh_token!=='string'||j.refresh_token.length<20||!valueRe.test(j.refresh_token))throw err('provider_rejected','exchange_refresh');
 if(!Number.isSafeInteger(j.user_id)||j.user_id<1)throw err('provider_rejected','exchange_user');
 if(!Number.isSafeInteger(j.expires_in)||j.expires_in<60||j.expires_in>31536000)throw err('provider_rejected','exchange_expiry');
 if(String(j.token_type||'').toLowerCase()!=='bearer')throw err('provider_rejected','exchange_type');
 if(!scopesOk(j.scope))throw err('scope_missing','exchange_scope');
 return {accessToken:j.access_token,refreshToken:j.refresh_token,deviceId:b.device_id,userId:j.user_id,scope:REQUIRED.join(' '),expiresAt:new Date(now+j.expires_in*1000).toISOString()};
}
// VK ID SDK Auth.refreshToken: exact query parameters; refresh_token only in POST body.
 // Rotation is one-way. Even ambiguous provider/storage outcomes require a new owner login.
export async function refreshExchange(fetcher,credential,now){
 if(!credential||typeof credential.refreshToken!=='string'||credential.refreshToken.length<20||!valueRe.test(credential.refreshToken)||typeof credential.deviceId!=='string'||!deviceRe.test(credential.deviceId)||!Number.isSafeInteger(credential.userId)||credential.userId<1)throw err('reauth_required');
 const state=random(),u=new URL(EXCHANGE);
 u.search=new URLSearchParams({grant_type:'refresh_token',redirect_uri:REDIRECT,client_id:String(APP_ID),device_id:credential.deviceId,state});
 const j=await fetchJson(fetcher,u.toString(),new URLSearchParams({refresh_token:credential.refreshToken}),'refresh_exchange');
 if(j.state!==state)throw err('provider_rejected','refresh_state');
 if(typeof j.access_token!=='string'||j.access_token.length<20||!valueRe.test(j.access_token)||typeof j.refresh_token!=='string'||j.refresh_token.length<20||!valueRe.test(j.refresh_token)||j.refresh_token===credential.refreshToken)throw err('provider_rejected','refresh_rotation');
 if(j.user_id!==credential.userId)throw err('provider_rejected','refresh_identity');
 if(!Number.isSafeInteger(j.expires_in)||j.expires_in<120||j.expires_in>31536000||String(j.token_type||'').toLowerCase()!=='bearer')throw err('provider_rejected','refresh_exchange');
 if(!scopesOk(j.scope))throw err('scope_missing','refresh_exchange');
 return {accessToken:j.access_token,refreshToken:j.refresh_token,deviceId:credential.deviceId,userId:credential.userId,scope:REQUIRED.join(' '),expiresAt:new Date(now+j.expires_in*1000).toISOString()};
}
export async function ensureFresh(deps,actor,current,sessionHash,observedRejectedKey=null){
 const m=connectionMeta(await deps.status(actor.owner),deps.now());
 if(!m)throw err('authorization_expired');
 if(m.refreshState==='pending')throw err('refresh_pending');
 if(m.refreshState==='reauth_required')throw err('reauth_required');
 // This argument is only supplied by the internal provider-5 proof path;
 // it must match the currently stored key, never the request body.
 if(!m.needsRefresh&&observedRejectedKey!==m.id)return {connection:m,refreshed:false};
 const binding={owner:actor.owner,sessionHash,groupVersion:current.id,keyId:m.id};
 const claim=await deps.refreshClaim(binding);
 if(claim?.state==='pending')throw err('refresh_pending');
 if(claim?.state==='not_due')throw err('connection_changed');
 if(claim?.state!=='claimed'||!uuid.test(claim.attemptId)||claim.userId!==m.userId)throw err('reauth_required');
 const attempt={...binding,attemptId:claim.attemptId};
 try{
  const refreshed=await refreshExchange(deps.fetcher,claim,deps.now());
  const {mask,settingsRead}=await verifyUser(deps.fetcher,refreshed);
  const saved=connectionMeta(await deps.refreshStage({...attempt,token:{...refreshed,settingsRead},mask}),deps.now());
  if(!saved||saved.id===m.id||!saved.active||saved.needsRefresh||saved.userId!==m.userId||saved.settingsRead!==settingsRead)throw err('storage_unavailable','refresh_save');
  return {connection:saved,refreshed:true};
 }catch(e){
  // Burn the attempt even on timeout or failed revalidation; never repeat a consumed rotating token.
  try{await deps.refreshFail(attempt)}catch{/* persisted claim still blocks retries */}
  throw err('reauth_required',e?.stage,e?.providerCode);
 }
}
async function api(fetcher,method,token,params={}){
 // Only read-only preflight methods; no arbitrary method from caller.
 if(!['account.getAppPermissions','users.get','groups.getById','groups.getSettings','wall.get','photos.getWallUploadServer'].includes(method))throw err('invalid_request');
 const stage={'account.getAppPermissions':'api_permissions','users.get':'api_identity','groups.getById':'api_admin','groups.getSettings':'api_settings','wall.get':'wall_read','photos.getWallUploadServer':'photo_upload_server'}[method];
 const j=await fetchJson(fetcher,'https://api.vk.ru/method/'+method,new URLSearchParams({access_token:token,v:'5.199',...params}),stage);return j.response;
}
// Required live checks for writing: fresh granted scope mask, exact identity,
 // exact community and owner/admin level 3. Community settings are unrelated to wall.post.
export async function verifyPublisher(fetcher,t){
 const mask=await api(fetcher,'account.getAppPermissions',t.accessToken);if(!maskOk(mask))throw err('scope_missing','api_permissions');
 const users=await api(fetcher,'users.get',t.accessToken);if(!Array.isArray(users)||users.length!==1||users[0]?.id!==t.userId)throw err('provider_rejected','api_identity');
 const g=await api(fetcher,'groups.getById',t.accessToken,{group_id:String(GROUP_ID),fields:'is_admin,admin_level'});const list=Array.isArray(g)?g:g?.groups;
 if(!Array.isArray(list)||list.length!==1||list[0]?.id!==GROUP_ID||!(list[0].is_admin===1||list[0].is_admin===true)||list[0].admin_level!==3)throw err('not_group_admin','api_admin');
 return {mask};
}
export async function verifyUser(fetcher,t){
 const {mask}=await verifyPublisher(fetcher,t);
 let settingsRead='supported';
 try{const settings=await api(fetcher,'groups.getSettings',t.accessToken,{group_id:String(GROUP_ID)});if(!settings||typeof settings!=='object'||Array.isArray(settings))throw err('not_group_admin','api_settings')}
 catch(e){if(e?.code==='provider_rejected'&&e?.stage==='api_settings'&&e?.providerCode===3)settingsRead='unsupported';else throw e}
 // Earlier exact identity, scoped mask and administrator checks remain mandatory; unavailable settings are not a denial.
 return {mask,settingsRead};
}
export function validWallUploadUrl(value){
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['vk.ru','vk.com','userapi.com','vkuserphoto.ru'].some(d=>u.hostname===d||u.hostname.endsWith('.'+d))&&u.href.length<=16384}catch{return false}
}
export async function probePublishing(fetcher,credential){
 if(!credential||typeof credential.accessToken!=='string'||credential.accessToken.length<20||!valueRe.test(credential.accessToken))throw err('authorization_expired');
 const run=async(method,params,validate)=>{try{const v=await api(fetcher,method,credential.accessToken,params);if(!validate(v))return {status:'unconfirmed'};return {status:'supported'}}catch(e){return {status:'unavailable',...(safeProviderCode(e?.providerCode)!==null?{providerCode:safeProviderCode(e.providerCode)}:{})}}};
 const wall=await run('wall.get',{owner_id:String(-GROUP_ID),count:'1',filter:'owner'},v=>v&&Number.isSafeInteger(v.count)&&v.count>=0&&Array.isArray(v.items)&&v.items.length<=1&&v.items.every(p=>p?.owner_id===-GROUP_ID));
 const photo=await run('photos.getWallUploadServer',{group_id:String(GROUP_ID)},v=>v&&validWallUploadUrl(v.upload_url));
 return {wallRead:wall,wallPhotoUploadServer:photo,publicationEnabled:false,postingVerified:false};
}
const confirmedEarlyRejection=(proof,probe)=>proof?.status==='unavailable'&&proof.code==='provider_rejected'&&proof.stage==='api_permissions'&&proof.providerCode===5&&probe?.wallRead?.status==='unavailable'&&probe.wallRead.providerCode===5&&probe?.wallPhotoUploadServer?.status==='unavailable'&&probe.wallPhotoUploadServer.providerCode===5;
async function resolveCurrent(deps,actor,current,m){
 if(!m.active)throw err('authorization_expired');
 const credential=await deps.resolve({owner:actor.owner,groupVersion:current.id,keyId:m.id});
 if(credential?.userId!==m.userId)throw err('authorization_expired');
 return credential;
}
async function readPublishingProof(deps,credential){
 const probe=await probePublishing(deps.fetcher,credential);
 let publicationPreflight;
 try{await verifyPublisher(deps.fetcher,credential);publicationPreflight={status:'supported'}}
 catch(e){publicationPreflight={status:'unavailable',...safePostPreflightError(e)}}
 return {probe,publicationPreflight};
}
export async function probeWithRenewal(deps,actor,current,sessionHash){
 let freshness=await ensureFresh(deps,actor,current,sessionHash),m=freshness.connection;
 let credential=await resolveCurrent(deps,actor,current,m);
 if(!textPostEnabled(deps.postPilot,actor.owner))return probePublishing(deps.fetcher,credential);
 let proof=await readPublishingProof(deps,credential),renewed=freshness.refreshed;
 // VK 5 from all three fixed read-only methods is the provider's denial of this same access key.
 // No browser flag and no repeated renewal of a newly issued key in this request.
 if(!renewed&&confirmedEarlyRejection(proof.publicationPreflight,proof.probe)){
  freshness=await ensureFresh(deps,actor,current,sessionHash,m.id);m=freshness.connection;
  credential=await resolveCurrent(deps,actor,current,m);
  renewed=freshness.refreshed;proof=await readPublishingProof(deps,credential);
 }
 return {...proof.probe,publicationPreflight:{...proof.publicationPreflight,...(renewed?{authorizationRenewed:true}:{})}};
}
export async function publishingCredential(deps,actor,current,sessionHash){
 let fresh=await ensureFresh(deps,actor,current,sessionHash),m=fresh.connection;
 let credential=await resolveCurrent(deps,actor,current,m);
 const usable=()=>{if(m.userId<1||Date.parse(m.expiresAt)<=deps.now()+240000)throw err('post_key_near_expiry')};
 usable();
 try{await verifyPublisher(deps.fetcher,credential)}
 catch(e){
  const preflight={status:'unavailable',...safePostPreflightError(e)};
  if(fresh.refreshed||preflight.stage!=='api_permissions'||preflight.providerCode!==5||preflight.code!=='provider_rejected')throw e;
  const probe=await probePublishing(deps.fetcher,credential);
  if(!confirmedEarlyRejection(preflight,probe))throw e;
  fresh=await ensureFresh(deps,actor,current,sessionHash,m.id);m=fresh.connection;
  credential=await resolveCurrent(deps,actor,current,m);usable();
  // Still no durable posting claim; only the replacement credential is used.
  await verifyPublisher(deps.fetcher,credential);
 }
 return {connection:m,credential};
}
export async function handleUserOAuth(req,deps){
 try {
 const actor=await deps.authorize();if(!actor||actor.status!==200)return fail(actor?.status===401?401:403,actor?.status===401?'auth_required':'admin_required');
 if(!uuid.test(actor.owner)||!uuid.test(actor.session))return fail(403,'admin_required');
 let b;try{b=await limited(req,managementEnabled(deps.postPilot,actor.owner)?4500000:12000)}catch{return fail(400,'invalid_request')}
 if(b?.action==='status'&&exactKeys(b,'action')){
  const m=connectionMeta(await deps.status(actor.owner),deps.now());return success({enabled:deps.enabled===true,appId:APP_ID,groupId:GROUP_ID,connection:m,publicationEnabled:false,...(textPostEnabled(deps.postPilot,actor.owner)?{textPostEnabled:true}:{}),...(managementEnabled(deps.postPilot,actor.owner)?{managementEnabled:true}:{})});
 }
 if(deps.enabled!==true)return fail(503,'not_enabled');
 const sessionHash=await hash(actor.session);
 if(b?.action==='manage_status')return managePosts(b,deps,actor,null,sessionHash,{hash,publishingCredential,validWallUploadUrl});
 if(b?.action==='post_status')return handleTextPost(b,deps,actor,null,sessionHash,{hash,ensureFresh,verifyPublisher});
 const current=await deps.group();if(!current||current.group_id!==GROUP_ID||!uuid.test(current.id))throw err('group_changed');
 if(['manage_list','manage_prepare','manage_confirm','manage_diagnose','manage_recover'].includes(b?.action))return managePosts(b,deps,actor,current,sessionHash,{hash,publishingCredential,validWallUploadUrl});
 if(b?.action==='post_prepare'||b?.action==='post_confirm'||b?.action==='post_preflight')return handleTextPost(b,deps,actor,current,sessionHash,{hash,ensureFresh,verifyPublisher,publishingCredential,readCurrent:async()=>connectionMeta(await deps.status(actor.owner),deps.now())});
 if(b?.action==='refresh'&&exactKeys(b,'action')){
  const refreshed=await ensureFresh(deps,actor,current,sessionHash);
  return success({...refreshed,publicationEnabled:false});
 }
 if(b?.action==='probe_publish'&&exactKeys(b,'action'))return success(await probeWithRenewal(deps,actor,current,sessionHash));
 if(b?.action==='begin'&&exactKeys(b,'action')){
  const state=random(),verifier=random(),stateHash=await hash(state),challenge=base64url(await digest(verifier));
  await deps.begin({owner:actor.owner,sessionHash,groupVersion:current.id,stateHash,verifier});
  const url=new URL(AUTHORIZE);url.search=new URLSearchParams({client_id:String(APP_ID),redirect_uri:REDIRECT,response_type:'code',scope:REQUIRED.join(' '),state,code_challenge:challenge,code_challenge_method:'s256'});
  return success({authorizationUrl:url.toString(),expiresIn:600,publicationEnabled:false});
 }
 if(b?.action==='cancel'&&exactKeys(b,'action,state')&&stateRe.test(b.state)){await deps.cancel({owner:actor.owner,sessionHash,groupVersion:current.id,stateHash:await hash(b.state)});return success({cancelled:true,publicationEnabled:false})}
 if(b?.action==='finish'&&exactKeys(b,'action,code,device_id,state')&&validCallback(b)){
  const stateHash=await hash(b.state);
  // Atomically consume before any upstream request. No retry after an uncertain exchange.
  const attempt=await deps.claim({owner:actor.owner,sessionHash,groupVersion:current.id,stateHash});if(!attempt||!stateRe.test(attempt.verifier))throw err('state_invalid');
  const token=await tokenExchange(deps.fetcher,b,attempt.verifier,deps.now());
  const {mask,settingsRead}=await verifyUser(deps.fetcher,token);
  const m=connectionMeta(await deps.save({owner:actor.owner,sessionHash,groupVersion:current.id,stateHash,token:{...token,settingsRead},mask}),deps.now());if(!m||!m.active||m.userId!==token.userId||m.settingsRead!==settingsRead)throw err('storage_unavailable','save');
  return success({connected:true,connection:m,publicationEnabled:false});
 }
 return fail(400,'invalid_request');
 }catch(e){const code=codeAllow.has(e?.code)?e.code:'storage_unavailable';return fail(code==='invalid_request'||code==='state_invalid'?400:code==='provider_unavailable'||code==='storage_unavailable'||code==='not_enabled'?503:code==='connection_changed'||code==='refresh_pending'?409:422,code,e?.stage,e?.providerCode)}
}
