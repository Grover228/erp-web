// Audited owner-confirmed community post management. No direct arbitrary VK method, deletion, pinning or background posting.
const GROUP=235899081,MAX_PHOTOS=3,MAX_BYTES=1048576,sha=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===k;
const positive=n=>Number.isSafeInteger(n)&&n>0, code=n=>positive(n)&&n<=99999?n:null;
const textOk=t=>typeof t==='string'&&Array.from(t).length<=2000&&new TextEncoder().encode(t).length<=8000&&!/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/u.test(t);
const err=(code,stage,providerCode,reason)=>Object.assign(Error(code),{code,stage,providerCode,reason});
const success=body=>({status:200,body:{ok:true,...body}}),failure=(status,code,stage,providerCode)=>({status,body:{ok:false,code,...(stage?{stage}:{}),...(providerCode!==null&&providerCode!==undefined?{providerCode}:{})}});
export const managementEnabled=(cfg,owner)=>cfg?.enabled===true&&cfg.managementEnabled===true&&sha.test(cfg.messageHash??'')&&uuid.test(cfg.ownerId??'')&&cfg.ownerId===owner;
const knownTypes=new Set(['photo','video','audio','doc']);
const access=/^[A-Za-z0-9_-]{1,128}$/;
const keptRef=/^(photo|video|audio|doc)-?[1-9][0-9]{0,15}_[1-9][0-9]{0,15}(_[A-Za-z0-9_-]{1,128})?$/;
const newPhotoRef=/^photo(-235899081|[1-9][0-9]{0,15})_[1-9][0-9]{0,15}(_[A-Za-z0-9_-]{1,128})?$/;
const actualInt=v=>Number.isSafeInteger(v)?v:typeof v==='string'&&/^-?[1-9][0-9]{0,15}$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
const validPhotoOwner=(id,userId)=>id===-GROUP||(positive(userId)&&id===userId);
const refsMatchOwner=(refs,userId)=>refs.every(r=>{const m=newPhotoRef.exec(r.ref);return !!m&&validPhotoOwner(Number(m[1]),userId)});
function webLink(v){try{const u=new URL(v);return typeof v==='string'&&v.length<=2048&&!/[\u0000-\u0020,\u007F]/u.test(v)&&['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?v:null}catch{return null}}
function mediaUrl(v){try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['vk.ru','vk.com','userapi.com','vkuserphoto.ru'].some(d=>u.hostname===d||u.hostname.endsWith('.'+d))&&u.href.length<8192?u.href:null}catch{return null}}
function attach(a){
 const type=typeof a?.type==='string'&&/^[a-z_]{1,30}$/.test(a.type)?a.type:'unknown',item=a?.[type];
 if(type==='link'){const ref=webLink(item?.url);return {type,ref,thumb:null}}
 if(!knownTypes.has(type)||!Number.isSafeInteger(item?.owner_id)||item.owner_id===0||!positive(item.id))return {type,ref:null,thumb:null};
 const key=item.access_key??a.access_key;
 if(key!=null&&(!access.test(key)||typeof key!=='string'))return {type,ref:null,thumb:null};
 const ref=type+item.owner_id+'_'+item.id+(key?'_'+key:'');
 const thumb=type==='photo'&&Array.isArray(item.sizes)?item.sizes.filter(s=>Number.isFinite(s?.width)&&s.width<=1000).sort((x,y)=>y.width-x.width).map(s=>mediaUrl(s.url)).find(Boolean)??null:null;
 return {type,ref:keptRef.test(ref)?ref:null,thumb};
}
const identity=ref=>keptRef.test(ref)?ref.replace(/^((?:photo|video|audio|doc)-?[0-9]+_[0-9]+)_.+$/,'$1'):ref;
function mediaIdentity(a){const type=a?.type,item=a?.[type];if(type==='link')return webLink(item?.url);if(!knownTypes.has(type))return null;const owner=actualInt(item?.owner_id),id=actualInt(item?.id);return owner!==null&&owner!==0&&positive(id)?type+owner+'_'+id:null;}
const safeIdentities=refs=>refs.map(x=>typeof x==='string'&&/^(photo|video|audio|doc)-?[0-9]+_[0-9]+$/.test(x)?x:x===null?'missing':'link');
export async function snapshot(post,hash){
 if(post?.owner_id!==-GROUP||post.from_id!==-GROUP||!positive(post.id)||typeof post.text!=='string')throw err('vk_post_mismatch','wall_read');
 const raw=post.attachments??[];if(!Array.isArray(raw)||raw.length>10)throw err('vk_post_mismatch','wall_read');
 const attachments=raw.map(attach),refs=attachments.map(a=>a.ref),canPreserve=refs.every(Boolean)&&refs.filter(x=>webLink(x)).length<=1;
 const baseHash=await hash(JSON.stringify({id:post.id,text:post.text,refs,types:attachments.map(a=>a.type),edited:post.edited??null}));
 // Unknown or complex post features are shown but are not eligible for editing.
 const editable=canPreserve&&textOk(post.text)&&(post.can_edit===1||post.can_edit===true)&&!post.copy_history?.length&&!post.donut?.is_donut&&!post.marked_as_ads&&!post.is_archived&&!post.geo&&!post.signer_id;
 return {id:post.id,text:post.text,refs,identityRefs:raw.map(mediaIdentity),baseHash,editable,attachments:attachments.map(a=>({type:a.type,thumb:a.thumb})),date:positive(post.date)?post.date:null,likes:Number.isSafeInteger(post.likes?.count)&&post.likes.count>=0?post.likes.count:null};
}
const publicPost=s=>({id:s.id,text:s.text,baseHash:s.baseHash,editable:s.editable,attachments:s.attachments,date:s.date,likes:s.likes,url:'https://vk.ru/wall-'+GROUP+'_'+s.id});
async function readJson(fetcher,url,body,stage,headers){
 let r;try{r=await fetcher(url,{method:'POST',body,headers,redirect:stage==='photo_upload'?'manual':'error',signal:AbortSignal.timeout(10000)})}catch(e){throw err('provider_unavailable',stage,null,e?.name==='TimeoutError'?'timeout':'transport')}
 if(r.status>=300&&r.status<400)throw err('provider_rejected',stage,null,'redirect_refused');
 const reader=r.body?.getReader();if(!reader)throw err('provider_rejected',stage,null,'missing_body');
 let total=0,parts=[];try{for(;;){const z=await reader.read();if(z.done)break;total+=z.value.length;if(total>1048576){await reader.cancel();throw err('provider_rejected',stage,null,'response_too_large')}parts.push(z.value)}}catch(e){if(e?.code)throw e;throw err('provider_unavailable',stage,null,'response_read')}finally{reader.releaseLock()}
 const all=new Uint8Array(total);let at=0;for(const p of parts){all.set(p,at);at+=p.length}
 let j;try{j=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(all))}catch{throw err('provider_rejected',stage,null,'invalid_json')}
 if(!r.ok||!j||j.error)throw err('provider_rejected',stage,code(j?.error?.error_code),j?.error?'provider_error':'http_error');
 return j;
}
async function vk(fetcher,method,token,params,stage){
 if(!['wall.get','wall.getById','photos.getWallUploadServer','photos.get','photos.getById','photos.saveWallPhoto','wall.post','wall.edit'].includes(method))throw err('invalid_request');
 if(typeof token!=='string'||token.length<20||! /^[A-Za-z0-9._~-]{20,4096}$/.test(token))throw err('authorization_expired');
 const j=await readJson(fetcher,'https://api.vk.ru/method/'+method,new URLSearchParams({access_token:token,v:'5.199',...params}),stage,{'Content-Type':'application/x-www-form-urlencoded'});return j.response;
}
async function wall(fetcher,credential,offset,hash){
 const r=await vk(fetcher,'wall.get',credential.accessToken,{owner_id:String(-GROUP),count:'20',offset:String(offset),filter:'owner'},'wall_read');
 if(!Number.isSafeInteger(r?.count)||r.count<0||!Array.isArray(r.items)||r.items.length>20)throw err('vk_post_mismatch','wall_read');
 const items=[];for(const raw of r.items){if(raw?.owner_id!==-GROUP)throw err('vk_post_mismatch','wall_read');if(raw.from_id===-GROUP)items.push(await snapshot(raw,hash))}
 return {count:r.count,items};
}
async function getPost(fetcher,credential,id,hash){
 const r=await vk(fetcher,'wall.getById',credential.accessToken,{posts:'-'+GROUP+'_'+id},'wall_read'),items=Array.isArray(r)?r:r?.items;
 if(!Array.isArray(items)||items.length!==1||items[0]?.id!==id)throw err('vk_post_mismatch','wall_read');
 return snapshot(items[0],hash);
}
function validSpecs(v){return Array.isArray(v)&&v.length<=MAX_PHOTOS&&new Set(v.map(x=>x?.sha256)).size===v.length&&v.every(x=>exact(x,'bytes,mime,sha256')&&sha.test(x.sha256??'')&&['image/jpeg','image/png'].includes(x.mime)&&positive(x.bytes)&&x.bytes<=MAX_BYTES)}
function manifestValid(m){return exact(m,'baselineHash,kind,photos,retained,targetPostId,text')&&['create','edit'].includes(m.kind)&&textOk(m.text)&&validSpecs(m.photos)&&Array.isArray(m.retained)&&m.retained.length+m.photos.length<=10&&m.retained.every(x=>typeof x==='string'&&(keptRef.test(x)||!!webLink(x)))&&m.retained.filter(x=>webLink(x)).length<=1&&(m.text.length>0||m.retained.length+m.photos.length>0)&&(m.kind==='create'?m.targetPostId===null&&m.baselineHash===null&&m.retained.length===0:positive(m.targetPostId)&&sha.test(m.baselineHash??''))}
const canonical=m=>JSON.stringify({kind:m.kind,targetPostId:m.targetPostId,baselineHash:m.baselineHash,text:m.text,retained:m.retained,photos:m.photos.map(p=>({sha256:p.sha256,mime:p.mime,bytes:p.bytes}))});
function validReceipt(r,i,m){return exact(r,'index,ref,sha256')&&r.index===i&&r.sha256===m.photos[i]?.sha256&&newPhotoRef.test(r.ref)}
async function queue(p,hash){
 if(p==null)return null;
 if(!uuid.test(p.intentId??'')||!sha.test(p.manifestHash??'')||typeof p.manifestText!=='string'||await hash(p.manifestText)!==p.manifestHash||!['draft','claimed','accepted','rejected','unknown'].includes(p.state)||!Number.isFinite(Date.parse(p.expiresAt))||typeof p.verified!=='boolean'||!Array.isArray(p.savedPhotoRefs))throw err('storage_unavailable');
 let m;try{m=JSON.parse(p.manifestText)}catch{throw err('storage_unavailable')}
 if(!manifestValid(m)||canonical(m)!==p.manifestText||m.kind!==p.operationKind||m.text!==p.message||p.savedPhotoRefs.length>m.photos.length||!p.savedPhotoRefs.every((x,i)=>validReceipt(x,i,m))||(p.state==='accepted')!==positive(p.postId))throw err('storage_unavailable');
 return {p,m};
}
function projectQueue(q){if(!q)return null;const {p,m}=q;return {intentId:p.intentId,manifestHash:p.manifestHash,kind:m.kind,targetPostId:m.targetPostId,text:m.text,retainedCount:m.retained.length,photos:m.photos,state:p.state,expiresAt:p.expiresAt,postId:p.postId,providerCode:p.providerCode,verified:p.verified,savedCount:p.savedPhotoRefs.length,finished:p.finished===true,superseded:p.superseded===true,retryOf:p.retryOf??null,...(p.postId?{url:'https://vk.ru/wall-'+GROUP+'_'+p.postId}:{})}}
async function decodePhotos(encoded,specs){
 if(!Array.isArray(encoded)||encoded.length!==specs.length)throw err('photo_mismatch');
 const out=[];for(let i=0;i<specs.length;i++){
  const s=specs[i],v=encoded[i];if(typeof v!=='string'||v.length!==4*Math.ceil(s.bytes/3)||! /^[A-Za-z0-9+/]+={0,2}$/.test(v))throw err('photo_mismatch');
  let bytes;try{bytes=Uint8Array.from(atob(v),c=>c.charCodeAt(0))}catch{throw err('photo_mismatch')}
  const png=[137,80,78,71,13,10,26,10],magic=s.mime==='image/png'?png.every((x,j)=>bytes[j]===x):bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
  if(!magic||bytes.length!==s.bytes||digest!==s.sha256)throw err('photo_mismatch');
  out.push(bytes);
 }return out;
}
async function savePhoto(deps,credential,bytes,photo,validUpload){
 const info=await vk(deps.fetcher,'photos.getWallUploadServer',credential.accessToken,{group_id:String(GROUP)},'photo_upload_server');
 if(!validUpload(info?.upload_url))throw err('provider_rejected','photo_upload_server',null,'invalid_upload_url');
 const body=new FormData();body.append('photo',new Blob([bytes],{type:photo.mime}),photo.mime==='image/png'?'streetstream.png':'streetstream.jpg');
 const uploaded=await readJson(deps.fetcher,info.upload_url,body,'photo_upload');
 const server=typeof uploaded.server==='string'&&/^[1-9][0-9]{0,14}$/.test(uploaded.server)?Number(uploaded.server):uploaded.server;
 if(!positive(server))throw err('provider_rejected','photo_upload',null,'invalid_server');
 if(typeof uploaded.photo!=='string'||uploaded.photo.length<2||uploaded.photo.length>262144)throw err('provider_rejected','photo_upload',null,'invalid_photo_parameter');
 if(typeof uploaded.hash!=='string'||! /^[\x21-\x7e]{1,256}$/.test(uploaded.hash))throw err('provider_rejected','photo_upload',null,'invalid_hash');
 const saved=await vk(deps.fetcher,'photos.saveWallPhoto',credential.accessToken,{group_id:String(GROUP),server:String(server),photo:uploaded.photo,hash:uploaded.hash},'photo_save');
 if(!Array.isArray(saved)||saved.length!==1||!saved[0]||typeof saved[0]!=='object')throw err('provider_rejected','photo_save',null,'saved_photo_shape');
 const photoOwner=actualInt(saved[0].owner_id),photoId=actualInt(saved[0].id);
 if(!validPhotoOwner(photoOwner,credential.userId))throw err('provider_rejected','photo_save',null,photoOwner===null?'saved_photo_owner_missing':'saved_photo_owner_foreign');
 if(!positive(photoId))throw err('provider_rejected','photo_save',null,'saved_photo_id_missing');
 const a=attach({type:'photo',photo:{...saved[0],owner_id:photoOwner,id:photoId}});if(!newPhotoRef.test(a.ref??''))throw err('provider_rejected','photo_save',null,'saved_photo_ref');
 return a.ref;
}
// Restricted to the authenticated owner and this fixed group; only metadata from the draft window.
async function diagnoseSavedPhotos(deps,credential,q){
 const userId=credential.userId;if(!positive(userId))throw err('authorization_expired');
 const start=Math.floor((Date.parse(q.p.expiresAt)-600000)/1000),end=Math.min(Math.floor((Date.parse(q.p.expiresAt)+180000)/1000),Math.floor(deps.now()/1000));
 if(!positive(start)||end<start)return [];
 const results=[];
 for(const [kind,owner] of [['group',-GROUP],['oauth_owner',userId]]){
  try{
   const r=await vk(deps.fetcher,'photos.get',credential.accessToken,{owner_id:String(owner),album_id:'wall',rev:'1',count:'20',offset:'0',extended:'0'},'photo_read');
   if(!Number.isSafeInteger(r?.count)||!Array.isArray(r.items)||r.items.length>20)throw err('provider_rejected','photo_read',null,'invalid_json');
   const candidates=r.items.filter(p=>p?.owner_id===owner&&positive(p.id)&&positive(p.date)&&p.date>=start&&p.date<=end).map(p=>({id:p.id,date:p.date,width:positive(p.width)?p.width:null,height:positive(p.height)?p.height:null,postId:positive(p.post_id)?p.post_id:null}));
   results.push({kind,status:'read',candidates});
  }catch(e){results.push({kind,status:'unavailable',providerCode:code(e?.providerCode)})}
 }
 return results;
}
async function sameBaseline(deps,c,m,hash){
 if(m.kind==='edit'){const fresh=await getPost(deps.fetcher,c,m.targetPostId,hash);if(!fresh.editable||fresh.baseHash!==m.baselineHash||JSON.stringify(fresh.refs)!==JSON.stringify(m.retained))throw err('post_changed','wall_read');}
 else if(m.text.trim()){const recent=await wall(deps.fetcher,c,0,hash);if(recent.items.some(p=>p.text===m.text))throw err('duplicate_post','wall_read')}
}
const knownErrors=new Set(['connection_changed','group_changed','authorization_expired','post_key_near_expiry','refresh_pending','reauth_required','provider_rejected','scope_missing','not_group_admin','provider_unavailable','storage_unavailable','photo_mismatch','post_changed','duplicate_post','vk_post_mismatch','invalid_request','post_draft_expired','post_result_unknown']);
const stages=new Set(['api_permissions','api_identity','api_admin','refresh_exchange','refresh_state','refresh_rotation','refresh_identity','refresh_save','wall_read','photo_read','photo_upload_server','photo_upload','photo_save','wall_post','wall_edit','readback']);
const reasons=new Set(['timeout','transport','redirect_refused','missing_body','response_too_large','response_read','invalid_json','provider_error','http_error','invalid_upload_url','invalid_server','invalid_photo_parameter','invalid_hash','saved_photo_identity','saved_photo_shape','saved_photo_owner_missing','saved_photo_owner_foreign','saved_photo_id_missing','saved_photo_ref','photo_receipt','wall_response']);
function detail(e){return {code:knownErrors.has(e?.code)?e.code:'storage_unavailable',stage:stages.has(e?.stage)?e.stage:undefined,providerCode:code(e?.providerCode),...(reasons.has(e?.reason)?{reason:e.reason}:{})}}
function errorResult(e){const d=detail(e);return failure(['connection_changed','post_changed','duplicate_post','post_draft_expired','refresh_pending'].includes(d.code)?409:['provider_unavailable','storage_unavailable','post_result_unknown'].includes(d.code)?503:422,d.code,d.stage,d.providerCode)}
const photoIdentity=/^photo(-?[1-9][0-9]{0,15})_([1-9][0-9]{0,15})$/;
async function getExactPhoto(deps,credential,ref){
 if(!newPhotoRef.test(ref))throw err('invalid_request','photo_read');
 const r=await vk(deps.fetcher,'photos.getById',credential.accessToken,{photos:ref.slice(5),extended:'0',photo_sizes:'1'},'photo_read'),items=Array.isArray(r)?r:r?.items;
 if(!Array.isArray(items)||items.length!==1||mediaIdentity({type:'photo',photo:items[0]})!==identity(ref))throw err('vk_post_mismatch','photo_read');
 return items[0];
}
function renditions(p){const rows=[...(Array.isArray(p.sizes)?p.sizes:[]),...(Array.isArray(p.images)?p.images:[])];const map=new Map();for(const r of rows){if(!positive(r?.width)||!positive(r?.height)||r.width>2048||r.height>2048||Math.min(r.width,r.height)<320)continue;const u=mediaUrl(r.url);if(u)map.set(r.width+'x'+r.height,{url:u,area:r.width*r.height});}return map;}
async function imageSha(deps,url){
 if(!mediaUrl(url))return null;let r;try{r=await deps.fetcher(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000)})}catch{return null;}
 if(!r.ok||!/^image\/(jpeg|png|webp)(;|$)/i.test(r.headers.get('content-type')??''))return null;
 const reader=r.body?.getReader();if(!reader)return null;let total=0,parts=[];
 try{for(;;){const z=await reader.read();if(z.done)break;total+=z.value.length;if(total>4194304){await reader.cancel();return null}parts.push(z.value)}}catch{return null}finally{reader.releaseLock()}
 if(total<128)return null;const all=new Uint8Array(total);let at=0;for(const p of parts){all.set(p,at);at+=p.length}return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',all)),x=>x.toString(16).padStart(2,'0')).join('');
}
async function copiedMediaMatch(deps,q,credential,actual,expected){
 const refs=actual.identityRefs;if(!Array.isArray(refs)||refs.length!==expected.length||!refs.every(Boolean))return false;
 for(let i=0;i<expected.length;i++){
  if(refs[i]===expected[i])continue;
  // Only an uploaded photo from this OAuth user -> verified target community copy.
  // Existing attachment IDs must remain exactly the same; foreign media is never fetched.
  if(i<q.m.retained.length)return false;
  const src=photoIdentity.exec(expected[i]),dst=photoIdentity.exec(refs[i]);
  if(!src||!dst||Number(src[1])!==credential.userId||Number(dst[1])!==-GROUP)return false;
  const receipt=q.p.savedPhotoRefs[i-q.m.retained.length]?.ref;
  if(!receipt||identity(receipt)!==expected[i])return false;
  let a,b;try{a=await getExactPhoto(deps,credential,receipt);b=await getExactPhoto(deps,credential,refs[i]);}catch(e){console.info(JSON.stringify({event:'vk_post_copy_readback',intentId:q.p.intentId,phase:'metadata',...detail(e)}));return false;}
  const aa=renditions(a),bb=renditions(b);const common=[...aa.keys()].filter(k=>bb.has(k)).sort((x,y)=>aa.get(y).area-aa.get(x).area);
  const thumbsEqual=typeof a.thumb_hash==='string'&&a.thumb_hash.length>0&&a.thumb_hash===b.thumb_hash;
  let matched=false;for(const k of common.slice(0,2)){const [x,y]=await Promise.all([imageSha(deps,aa.get(k).url),imageSha(deps,bb.get(k).url)]);if(x&&x===y){matched=true;break;}}
  console.info(JSON.stringify({event:'vk_post_copy_readback',intentId:q.p.intentId,phase:'content',source:expected[i],target:refs[i],commonDimensions:common.slice(0,2),thumbsEqual,exactBytes:matched}));
  if(!matched)return false;
 }
 return true;
}
async function verifyAccepted(deps,q,credential,binding,hash){
 if(!q||q.p.state!=='accepted'||q.p.verified||!positive(q.p.postId))return q;
 const expected=[...q.m.retained,...q.p.savedPhotoRefs.map(r=>r.ref)].map(identity);
 let actual;try{actual=await getPost(deps.fetcher,credential,q.p.postId,hash)}catch(e){console.warn(JSON.stringify({event:'vk_post_readback',intentId:q.p.intentId,phase:'read',...detail(e)}));return q;}
 const actualRefs=actual.identityRefs,textMatch=actual.text===q.m.text,directMatch=Array.isArray(actualRefs)&&actualRefs.every(Boolean)&&JSON.stringify(actualRefs)===JSON.stringify(expected);
 const refsMatch=directMatch||(textMatch&&await copiedMediaMatch(deps,q,credential,actual,expected));
 console.info(JSON.stringify({event:'vk_post_readback',intentId:q.p.intentId,phase:'compare',textMatch,refsMatch,expected:safeIdentities(expected),actual:safeIdentities(actualRefs??[])}));
 if(!textMatch||!refsMatch)return q;
 try{const verified=await queue(await deps.manageVerified({...binding,postId:q.p.postId}),hash);if(verified?.p.intentId===q.p.intentId&&verified.p.verified)return verified;}
 catch(e){console.warn(JSON.stringify({event:'vk_post_readback',intentId:q.p.intentId,phase:'receipt',...detail(e)}));}
 return q;
}
export async function managePosts(body,deps,actor,current,sessionHash,helpers){
 if(!managementEnabled(deps.postPilot,actor.owner))return failure(403,'post_not_enabled');
 const base={owner:actor.owner,groupVersion:current?.id,sessionHash};
 const getCredential=()=>helpers.publishingCredential(deps,actor,current,sessionHash);
 try{
  if(body.action==='manage_status'&&exact(body,'action')){
   let q=await queue(await deps.manageStatus(actor.owner,null),helpers.hash);
   if(q?.p.state==='accepted'&&!q.p.verified){
    try{const g=await deps.group();if(!g||g.group_id!==GROUP||!uuid.test(g.id))throw err('group_changed');const {connection:m,credential}=await helpers.publishingCredential(deps,actor,g,sessionHash);if(!refsMatchOwner(q.p.savedPhotoRefs,credential.userId))throw err('connection_changed');q=await verifyAccepted(deps,q,credential,{owner:actor.owner,sessionHash,groupVersion:g.id,keyId:m.id,intentId:q.p.intentId},helpers.hash);}catch(e){console.warn(JSON.stringify({event:'vk_post_readback',intentId:q.p.intentId,phase:'credential',...detail(e)}));}
   }
   return success({managementEnabled:true,post:projectQueue(q)});
  }
  if(!current||current.group_id!==GROUP||!uuid.test(current.id))return failure(409,'group_changed');
  if(body.action==='manage_diagnose'&&exact(body,'action')){
   const q=await queue(await deps.manageStatus(actor.owner,null),helpers.hash);
   if(!q||q.p.state!=='unknown'||q.p.superseded===true)return failure(409,'connection_changed');
   const {credential}=await getCredential();let baselineUnchanged=false;
   try{await sameBaseline(deps,credential,q.m,helpers.hash);baselineUnchanged=true}catch(e){if(!['post_changed','duplicate_post'].includes(e?.code))throw e;}
   const upload=await vk(deps.fetcher,'photos.getWallUploadServer',credential.accessToken,{group_id:String(GROUP)},'photo_upload_server');
   const uploadReady=helpers.validWallUploadUrl(upload?.upload_url),hostClass=uploadReady?['vk.ru','vk.com','userapi.com','vkuserphoto.ru'].find(d=>new URL(upload.upload_url).hostname===d||new URL(upload.upload_url).hostname.endsWith('.'+d)):null;
   const savedPhotoCandidates=q.p.finished===true&&q.m.photos.length>q.p.savedPhotoRefs.length?await diagnoseSavedPhotos(deps,credential,q):[];
   console.info(JSON.stringify({event:'vk_post_photo_reconciliation',intentId:q.p.intentId,baselineUnchanged,savedPhotoCandidates}));
   return success({managementEnabled:true,post:projectQueue(q),diagnose:{baselineUnchanged,uploadReady,hostClass,wallCallExcluded:q.p.finished===true&&q.m.photos.length>q.p.savedPhotoRefs.length,savedPhotoCandidates}});
  }
  if(body.action==='manage_recover'&&exact(body,'action,confirm,intentId,manifestHash')&&body.confirm===true&&uuid.test(body.intentId??'')&&sha.test(body.manifestHash??'')){
   const q=await queue(await deps.manageStatus(actor.owner,body.intentId),helpers.hash);
   if(!q||q.p.intentId!==body.intentId||q.p.manifestHash!==body.manifestHash||q.p.state!=='unknown'||q.p.finished!==true||q.p.superseded===true||q.m.photos.length<=q.p.savedPhotoRefs.length)return failure(409,'connection_changed');
   const {connection:m,credential}=await getCredential();if(Date.parse(m.expiresAt)<=deps.now()+300000)return failure(422,'post_key_near_expiry');
   if(!refsMatchOwner(q.p.savedPhotoRefs,credential.userId))return failure(409,'connection_changed');
   await sameBaseline(deps,credential,q.m,helpers.hash);
   const next=await queue(await deps.manageRecover({...base,keyId:m.id,intentId:q.p.intentId,manifestHash:q.p.manifestHash}),helpers.hash);
   if(!next||next.p.intentId===q.p.intentId||next.p.manifestText!==q.p.manifestText||next.p.manifestHash!==q.p.manifestHash||next.p.state!=='draft'||next.p.retryOf!==q.p.intentId||JSON.stringify(next.p.savedPhotoRefs)!==JSON.stringify(q.p.savedPhotoRefs))return failure(409,'connection_changed');
   return success({managementEnabled:true,post:projectQueue(next)});
  }
  if(body.action==='manage_list'&&exact(body,'action,offset')&&Number.isSafeInteger(body.offset)&&body.offset>=0&&body.offset<=1000){
   const {credential}=await getCredential(),r=await wall(deps.fetcher,credential,body.offset,helpers.hash);
   return success({managementEnabled:true,count:r.count,items:r.items.map(publicPost)});
  }
  if(body.action==='manage_prepare'&&exact(body,'action,baselineHash,kind,photos,targetPostId,text')&&['create','edit'].includes(body.kind)&&validSpecs(body.photos)){
   let text=body.text,retained=[];
   if(body.kind==='edit'){
    if(!positive(body.targetPostId)||!sha.test(body.baselineHash??''))return failure(422,'invalid_request');
    const {credential}=await getCredential(),old=await getPost(deps.fetcher,credential,body.targetPostId,helpers.hash);
    if(!old.editable||old.baseHash!==body.baselineHash)return failure(409,'post_changed');
    retained=old.refs;if(text===null)text=old.text;
    if(text===old.text&&body.photos.length===0)return failure(422,'invalid_request');
   }
   const m={kind:body.kind,targetPostId:body.targetPostId,baselineHash:body.baselineHash,text,retained,photos:body.photos};
   if(!manifestValid(m))return failure(422,'invalid_request');
   const manifestText=canonical(m),manifestHash=await helpers.hash(manifestText);
   const q=await queue(await deps.managePrepare({...base,manifestText,manifestHash}),helpers.hash);
   if(!q||q.p.manifestHash!==manifestHash)return failure(409,'connection_changed');
   return success({managementEnabled:true,post:projectQueue(q)});
  }
  if(body.action==='manage_confirm'&&exact(body,'action,confirm,intentId,manifestHash,photos')&&body.confirm===true&&uuid.test(body.intentId??'')&&sha.test(body.manifestHash??'')){
   const preview=await queue(await deps.manageStatus(actor.owner,body.intentId),helpers.hash);
   if(!preview||preview.p.intentId!==body.intentId||preview.p.manifestHash!==body.manifestHash)return failure(409,'connection_changed');
   if(preview.p.state!=='draft'||preview.p.superseded===true)return success({managementEnabled:true,post:projectQueue(preview)});
   if(Date.parse(preview.p.expiresAt)<=deps.now())return failure(409,'post_draft_expired');
   const bytes=await decodePhotos(body.photos,preview.m.photos);
   const {connection:m,credential}=await getCredential();
   if(Date.parse(m.expiresAt)<=deps.now()+300000)return failure(422,'post_key_near_expiry');
   if(!refsMatchOwner(preview.p.savedPhotoRefs,credential.userId))return failure(409,'connection_changed');
   await sameBaseline(deps,credential,preview.m,helpers.hash);
   const binding={...base,keyId:m.id,intentId:preview.p.intentId};
   const claim=await deps.manageClaim({...binding,manifestHash:preview.p.manifestHash});
   let claimed=await queue(claim?.post,helpers.hash);
   if(!claimed||claimed.p.intentId!==preview.p.intentId||claimed.p.manifestHash!==preview.p.manifestHash)return failure(409,'connection_changed');
   if(claim.claimed!==true)return success({managementEnabled:true,post:projectQueue(claimed)});
   if(claimed.p.state!=='claimed'||JSON.stringify(claimed.p.savedPhotoRefs)!==JSON.stringify(preview.p.savedPhotoRefs))return failure(409,'connection_changed');
   let outcome={state:'unknown',postId:null,providerCode:null},reason=null,wallCalled=false;
   try{
    for(let i=claimed.p.savedPhotoRefs.length;i<bytes.length;i++){
     const ref=await savePhoto(deps,credential,bytes[i],claimed.m.photos[i],helpers.validWallUploadUrl);
     try{claimed=await queue(await deps.manageRecordPhoto({...binding,index:i,sha256:claimed.m.photos[i].sha256,ref}),helpers.hash)}catch{throw err('storage_unavailable','photo_save',null,'photo_receipt')}
     if(!claimed||claimed.p.savedPhotoRefs.length!==i+1||claimed.p.savedPhotoRefs[i].ref!==ref)throw err('storage_unavailable','photo_save',null,'photo_receipt');
    }
    // Detect manual edits during upload; if changed, do not overwrite them.
    if(claimed.m.kind==='edit')await sameBaseline(deps,credential,claimed.m,helpers.hash);
    const refs=[...claimed.m.retained,...claimed.p.savedPhotoRefs.map(r=>r.ref)];
    const params={owner_id:String(-GROUP),message:claimed.m.text,attachments:refs.join(',')};
    if(claimed.m.kind==='create'){params.from_group='1';params.guid=claimed.p.intentId}else params.post_id=String(claimed.m.targetPostId);
    wallCalled=true;
    const r=await vk(deps.fetcher,claimed.m.kind==='create'?'wall.post':'wall.edit',credential.accessToken,params,claimed.m.kind==='create'?'wall_post':'wall_edit');
    if(positive(r?.post_id)&&(claimed.m.kind==='create'||r.post_id===claimed.m.targetPostId))outcome={state:'accepted',postId:r.post_id,providerCode:null};
    else reason={code:'post_result_unknown',stage:claimed.m.kind==='create'?'wall_post':'wall_edit',providerCode:null,reason:'wall_response'};
   }catch(e){
    reason=detail(e);
    // Known explicit no-write refusal or stale baseline: never retry. Partial photo assets remain recorded.
    const certain=e?.code==='post_changed'||e?.code==='duplicate_post'||(e?.code==='provider_rejected'&&[5,7,15,27,28,100].includes(e?.providerCode));
    outcome={state:certain?'rejected':'unknown',postId:null,providerCode:reason.providerCode};
   }
   let saved;try{saved=await queue(await deps.manageFinish({...binding,...outcome}),helpers.hash)}catch{return failure(503,'post_result_unknown')}
   if(!saved||saved.p.state!==outcome.state||saved.p.intentId!==preview.p.intentId||saved.p.postId!==outcome.postId)return failure(503,'post_result_unknown');
   if(saved.p.state==='accepted')saved=await verifyAccepted(deps,saved,credential,binding,helpers.hash);
   if(reason)console.warn(JSON.stringify({event:'vk_post_management_result',intentId:preview.p.intentId,wallCalled,savedCount:saved.p.savedPhotoRefs.length,state:saved.p.state,...reason}));
   return success({managementEnabled:true,post:projectQueue(saved),wallCalled,...(reason?{diagnostic:reason}:{})});
  }
  return failure(400,'invalid_request');
 }catch(e){return errorResult(e)}
}
