const safe=(status,code)=>({status,body:{ok:false,code}});
const ok=body=>({status:200,body:{ok:true,readOnly:true,...body}});
const err=(code)=>Object.assign(new Error(code),{code});
const codes=new Set(['vk_rejected','vk_unavailable','community_mismatch','invalid_response','storage_unavailable','connection_changed']);
const tokenPattern=/^[A-Za-z0-9_.-]{32,512}$/;
const slug=/^[a-zA-Z0-9_.]{2,80}$/;
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function normalizeCommunity(input){
 if(typeof input!=='string'||input.length>160)return null;
 let s=input.trim();
 if(/^https:\/\//i.test(s)){let u;try{u=new URL(s)}catch{return null}if(!['vk.com','www.vk.com','vk.ru','www.vk.ru'].includes(u.hostname)||u.port||u.username||u.password||u.search||u.hash)return null;s=u.pathname.replace(/^\//,'').replace(/\/$/,'')}
 s=s.replace(/^(club|public|event)(?=\d+$)/i,'');
 if(/^\d+$/.test(s))return /^[1-9]\d{0,14}$/.test(s)?s:null;
 return slug.test(s)?s.toLowerCase():null;
}
const validMeta=m=>m&&typeof m.id==='string'&&uuid.test(m.id)&&Number.isSafeInteger(m.group_id)&&m.group_id>0&&typeof m.screen_name==='string'&&slug.test(m.screen_name)&&typeof m.group_name==='string'&&m.group_name.length>0&&m.group_name.length<=160&&!/[\u0000-\u001f\u007f]/.test(m.group_name)&&Number.isSafeInteger(m.permissions_mask)&&m.permissions_mask>=0&&typeof m.verified_at==='string'&&Number.isFinite(Date.parse(m.verified_at));
const meta=m=>{if(!m)return null;if(!validMeta(m))throw err('storage_unavailable');return {id:m.id,communityId:m.group_id,screenName:m.screen_name,name:m.group_name,permissionsMask:m.permissions_mask,verifiedAt:m.verified_at}};
async function readLimited(req,max=4096){
 const n=Number(req.headers.get('content-length')??0);if(!Number.isFinite(n)||n<0||n>max)throw Error('body');
 const rd=req.body?.getReader();if(!rd)throw Error('body');
 let total=0,parts=[];try{for(;;){const x=await rd.read();if(x.done)break;total+=x.value.byteLength;if(total>max){await rd.cancel();throw Error('body')}parts.push(x.value)}}finally{rd.releaseLock()}
 const all=new Uint8Array(total);let off=0;for(const p of parts){all.set(p,off);off+=p.length}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(all));
}
async function responseLimited(r,max=65536){if(!r.ok)throw err('vk_unavailable');try{return await readLimited(r,max)}catch{throw err('invalid_response')}}
export async function verifyCommunity(fetcher,token,community){
 if(!tokenPattern.test(token)||!normalizeCommunity(community))throw err('community_mismatch');
 async function request(method){
  // Only two fixed official read methods; token in POST body, never URL or error response.
  const body=new URLSearchParams({access_token:token,v:'5.199'});
  let r;try{r=await fetcher('https://api.vk.com/method/'+method,{method:'POST',body,headers:{'Content-Type':'application/x-www-form-urlencoded'},redirect:'error',signal:AbortSignal.timeout(10000)})}catch{throw err('vk_unavailable')}
  const j=await responseLimited(r);if(!j||j.error)throw err('vk_rejected');return j.response;
 }
 const perms=await request('groups.getTokenPermissions');
 if(!Number.isSafeInteger(perms?.mask)||perms.mask<0||!Array.isArray(perms.permissions)||perms.permissions.length>64)throw err('invalid_response');
 // No group parameter: resolve the community belonging to the group token itself, not public arbitrary group lookup.
 const current=await request('groups.getById');
 const rows=Array.isArray(current)?current:current?.groups;
 if(!Array.isArray(rows)||rows.length!==1)throw err('invalid_response');
 const g=rows[0];
 if(!Number.isSafeInteger(g?.id)||g.id<=0||typeof g.screen_name!=='string'||!slug.test(g.screen_name)||typeof g.name!=='string'||g.name.length<1||g.name.length>160||/[\u0000-\u001f\u007f]/.test(g.name)||g.name.includes(token)||g.screen_name.includes(token)||g.deactivated)throw err('invalid_response');
 if(String(g.id)!==community&&g.screen_name.toLowerCase()!==community)throw err('community_mismatch');
 return {communityId:g.id,screenName:g.screen_name,name:g.name,permissionsMask:perms.mask};
}
const inspectFields='counters,market,wall,main_section,secondary_section,has_group_channel,messages,can_create_topic,can_upload_doc,has_market_app,can_message,links';
const bool=v=>v===true||v===1?true:v===false||v===0?false:null;
const nonnegative=v=>Number.isSafeInteger(v)&&v>=0?v:null;
function projectSnapshot(g){
 const counters={};for(const key of ['addresses','albums','audios','audio_playlists','docs','market','photos','topics','videos','video_playlists','market_services','podcasts','articles','clips'])counters[key]=nonnegative(g.counters?.[key]);
 const links=Array.isArray(g.links)?g.links:null;
 const ozonLinks=links?links.filter(l=>{try{const u=new URL(l.url);return u.protocol==='https:'&&(u.hostname==='ozon.ru'||u.hostname.endsWith('.ozon.ru'))}catch{return false}}).length:null;
 return {counters,marketEnabled:bool(g.market?.enabled??g.market?.market?.enabled),marketApp:bool(g.has_market_app),wallMode:nonnegative(g.wall),mainSection:nonnegative(g.main_section),secondarySection:nonnegative(g.secondary_section),hasGroupChannel:bool(g.has_group_channel),messagesEnabled:bool(g.messages?.enabled??g.messages?.is_enabled??g.messages),canCreateTopic:bool(g.can_create_topic),canUploadDoc:bool(g.can_upload_doc),canMessage:bool(g.can_message),linkCount:links?.length??null,ozonLinkCount:ozonLinks,fullAdminSettingsAvailable:false};
}
export async function inspectCommunity(fetcher,token,groupId){
 if(typeof token!=='string'||!tokenPattern.test(token)||!Number.isSafeInteger(groupId)||groupId<=0)throw err('storage_unavailable');
 // Owner-pinned current group from Vault. No arbitrary method, group id or token from caller.
 let r;try{r=await fetcher('https://api.vk.com/method/groups.getById',{method:'POST',body:new URLSearchParams({access_token:token,v:'5.199',fields:inspectFields}),headers:{'Content-Type':'application/x-www-form-urlencoded'},redirect:'error',signal:AbortSignal.timeout(10000)})}catch{throw err('vk_unavailable')}
 const j=await responseLimited(r);if(!j||j.error)throw err('vk_rejected');
 const rows=Array.isArray(j.response)?j.response:j.response?.groups;
 if(!Array.isArray(rows)||rows.length!==1||rows[0]?.id!==groupId||rows[0]?.deactivated)throw err('community_mismatch');
 return projectSnapshot(rows[0]);
}
export async function handleVk(req,deps){
 try{
  const auth=await deps.authorize();if(auth!==200)return safe(auth===401?401:403,auth===401?'auth_required':'admin_required');
  let b;try{b=await readLimited(req)}catch{return safe(400,'invalid_request')}
  if(!b||Array.isArray(b)||typeof b!=='object')return safe(400,'invalid_request');
  const keys=Object.keys(b).sort().join(',');
  if(b.action==='status'&&keys==='action'){const current=await deps.status();return ok({configured:!!current,connection:meta(current)})}
  if(b.action==='inspect'&&keys==='action'){
   const current=await deps.status();if(!validMeta(current))throw err('storage_unavailable');
   const token=await deps.read(current.id);const snapshot=await inspectCommunity(deps.fetcher,token,current.group_id);
   return ok({configured:true,connection:meta(current),snapshot});
  }
  if(b.action==='check'&&keys==='action'){
   const current=await deps.status();if(!current)return ok({configured:false,connection:null});
   const token=await deps.read(current.id);if(typeof token!=='string'||!tokenPattern.test(token))throw err('storage_unavailable');
   const live=await verifyCommunity(deps.fetcher,token,String(current.group_id));return ok({configured:true,connection:meta(current),live});
  }
  if(b.action==='save'&&keys==='action,community,expectedId,token'){
   const community=normalizeCommunity(b.community);
   if(!community)return safe(400,'invalid_community');
   if(typeof b.token!=='string'||!tokenPattern.test(b.token))return safe(400,'invalid_token');
   if(!(b.expectedId===null||typeof b.expectedId==='string'&&uuid.test(b.expectedId)))return safe(400,'invalid_request');
   const current=await deps.status();if((current?.id??null)!==b.expectedId)return safe(409,'connection_changed');
   const check=await verifyCommunity(deps.fetcher,b.token,community);
   const saved=await deps.save(b.token,check,b.expectedId);
   const m=meta(saved);if(!m||m.communityId!==check.communityId||m.id===b.expectedId)throw err('storage_unavailable');
   return ok({configured:true,connection:m,live:check});
  }
  return safe(400,'invalid_request');
 }catch(e){const code=codes.has(e?.code)?e.code:'storage_unavailable';return safe(code==='connection_changed'?409:code==='vk_unavailable'||code==='storage_unavailable'?503:422,code)}
}
