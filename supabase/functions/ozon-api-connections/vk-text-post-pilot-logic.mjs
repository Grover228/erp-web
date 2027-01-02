// One attempt per owner-approved text publication, pilot hash optionally pinned. No attachments, pinning, scheduling, deletion or retry.
const GROUP_ID=235899081,uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,sha=/^[a-f0-9]{64}$/;
const exact=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===k;
const result=(status,body)=>({status,body}),ok=data=>result(200,{ok:true,...data}),fail=(status,code)=>result(status,{ok:false,code});
const postedStates=new Set(['draft','claimed','accepted','rejected','unknown']);
const safeCode=v=>Number.isSafeInteger(v)&&v>=1&&v<=99999?v:null;
const diagnosticStages=new Set(['api_permissions','api_identity','api_admin','refresh_exchange','refresh_state','refresh_rotation','refresh_identity','refresh_save']);
const diagnosticCodes=new Set(['connection_changed','group_changed','authorization_expired','refresh_pending','reauth_required','provider_rejected','scope_missing','not_group_admin','provider_unavailable','storage_unavailable']);
export function safePostPreflightError(e){
 const code=diagnosticCodes.has(e?.code)?e.code:'storage_unavailable';
 const stage=diagnosticStages.has(e?.stage)?e.stage:undefined,providerCode=safeCode(e?.providerCode);
 return {code,...(stage?{stage}:{}),...(providerCode!==null?{providerCode}:{})};
}
export function textPostEnabled(config,owner){
 return config?.enabled===true&&uuid.test(config.ownerId??'')&&config.ownerId===owner&&(sha.test(config.messageHash??'')||config.allowOwnerDrafts===true&&!config.messageHash);
}
function messageValid(v){return typeof v==='string'&&v===v.trim()&&Array.from(v).length>=1&&Array.from(v).length<=2000&&new TextEncoder().encode(v).length<=8000&&!/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/u.test(v)}
function safePost(p){
 if(p==null)return null;
 if(!uuid.test(p.intentId??'')||!sha.test(p.messageHash??'')||!messageValid(p.message)||!postedStates.has(p.state)||typeof p.expiresAt!=='string'||!Number.isFinite(Date.parse(p.expiresAt))||typeof p.verified!=='boolean'||(p.postId!==null&&(!Number.isSafeInteger(p.postId)||p.postId<1))||(p.providerCode!==null&&safeCode(p.providerCode)===null)||((p.state==='accepted')!==(p.postId!==null))||(p.verified&&p.state!=='accepted'))throw Error('storage_unavailable');
 return {intentId:p.intentId,message:p.message,messageHash:p.messageHash,state:p.state,expiresAt:p.expiresAt,postId:p.postId,providerCode:p.providerCode,verified:p.verified,
 ...(p.postId!==null?{url:'https://vk.ru/wall-'+GROUP_ID+'_'+p.postId}:{})};
}
async function readJson(fetcher,path,body){
 const response=await fetcher('https://api.vk.ru/method/'+path,{method:'POST',body:new URLSearchParams(body),headers:{'Content-Type':'application/x-www-form-urlencoded'},redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!response.ok)return null;
 const reader=response.body?.getReader();if(!reader)return null;const parts=[];let n=0;
 try{for(;;){const r=await reader.read();if(r.done)break;n+=r.value.length;if(n>262144){await reader.cancel();return null}parts.push(r.value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(n);let pos=0;for(const x of parts){bytes.set(x,pos);pos+=x.length}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{return null}
}
// Exact VK v5.199 method documented in VKCOM/vk-api-schema/wall/methods.json. guid is a fixed intent id.
export async function postOnce(fetcher,credential,post){
 if(typeof credential?.accessToken!=='string'||!uuid.test(post.intentId??'')||!messageValid(post.message))return {state:'unknown',postId:null,providerCode:null};
 try{
  const j=await readJson(fetcher,'wall.post',{access_token:credential.accessToken,v:'5.199',owner_id:String(-GROUP_ID),from_group:'1',message:post.message,guid:post.intentId});
  const code=safeCode(j?.error?.error_code),id=j?.response?.post_id;
  if(!j?.error&&Number.isSafeInteger(id)&&id>0)return {state:'accepted',postId:id,providerCode:null};
  // Explicit authorization/permission/parameter denials only; all other replies uncertain. Never retry either.
  return {state:[5,7,15,27,28,100].includes(code)?'rejected':'unknown',postId:null,providerCode:code};
 }catch{return {state:'unknown',postId:null,providerCode:null}}
}
export async function verifyPost(fetcher,credential,post){
 try{
  const j=await readJson(fetcher,'wall.getById',{access_token:credential.accessToken,v:'5.199',posts:'-'+GROUP_ID+'_'+post.postId});
  const rows=Array.isArray(j?.response)?j.response:j?.response?.items;
  return !j?.error&&Array.isArray(rows)&&rows.length===1&&rows[0]?.id===post.postId&&rows[0]?.owner_id===-GROUP_ID&&rows[0]?.from_id===-GROUP_ID&&rows[0]?.text===post.message;
 }catch{return false}
}
export async function handleTextPost(body,deps,actor,current,sessionHash,helpers){
 if(!textPostEnabled(deps.postPilot,actor.owner))return fail(403,'post_not_enabled');
 const base={owner:actor.owner,sessionHash,groupVersion:current?.id},pinned=deps.postPilot.messageHash,mode=pinned?'pinned':'owner_drafts',permitted=h=>sha.test(h??'')&&(!pinned||h===pinned);
 try{
  if(body.action==='post_status'&&exact(body,'action'))return ok({post:safePost(await deps.postStatus(actor.owner,null)),textPostEnabled:true,textPostMode:mode});
  if(!current||current.group_id!==GROUP_ID||!uuid.test(current.id))return fail(409,'group_changed');
  if(body.action==='post_preflight'&&exact(body,'action')){
   // Dedicated diagnostic never refreshes tokens and never claims a draft.
   const m=await helpers.readCurrent();
   if(!m?.active||Date.parse(m.expiresAt)<=deps.now()+45000)return fail(422,'authorization_expired');
   const credential=await deps.resolve({owner:actor.owner,groupVersion:current.id,keyId:m.id});if(credential?.userId!==m.userId)return fail(422,'authorization_expired');
   await helpers.verifyPublisher(deps.fetcher,credential);
   return ok({publicationPreflight:{status:'supported'},textPostEnabled:true,textPostMode:mode});
  }
  if(body.action==='post_prepare'&&exact(body,'action,message')){
   if(!messageValid(body.message))return fail(422,'post_text_not_approved');
   const messageHash=await helpers.hash(body.message);if(!permitted(messageHash))return fail(422,'post_text_not_approved');
   const post=safePost(await deps.postPrepare({...base,message:body.message,messageHash}));
   if(!post||post.messageHash!==messageHash||post.message!==body.message)return fail(409,'connection_changed');
   return ok({post,textPostEnabled:true,textPostMode:mode});
  }
  if(body.action==='post_confirm'&&exact(body,'action,confirm,intentId,messageHash')&&body.confirm===true&&uuid.test(body.intentId??'')&&permitted(body.messageHash)){
   const messageHash=body.messageHash;const preview=safePost(await deps.postStatus(actor.owner,body.intentId));
   if(!preview||preview.intentId!==body.intentId||preview.messageHash!==messageHash||await helpers.hash(preview.message)!==messageHash)return fail(409,'connection_changed');
   if(preview.state!=='draft')return ok({post:preview,textPostEnabled:true,textPostMode:mode});
   if(Date.parse(preview.expiresAt)<=deps.now())return fail(409,'post_draft_expired');
   // Revalidate live OAuth identity, required scope mask and community admin before durable claim.
   const {connection:m}=await helpers.ensureFresh(deps,actor,current,sessionHash);
   if(!m.active||m.userId<1||Date.parse(m.expiresAt)<=deps.now()+240000)return fail(422,'post_key_near_expiry');
   const credential=await deps.resolve({owner:actor.owner,groupVersion:current.id,keyId:m.id});
   if(credential?.userId!==m.userId)return fail(422,'authorization_expired');
   await helpers.verifyPublisher(deps.fetcher,{...credential,userId:m.userId});
   const binding={...base,keyId:m.id,intentId:preview.intentId};
   const claim=await deps.postClaim({...binding,messageHash});
   const claimed=safePost(claim?.post);
   if(!claimed||claimed.intentId!==preview.intentId||claimed.messageHash!==messageHash||claimed.message!==preview.message)return fail(409,'connection_changed');
   if(claim.claimed!==true)return ok({post:claimed,textPostEnabled:true,textPostMode:mode});
   if(claimed.state!=='claimed')return fail(409,'connection_changed');
   const outcome=await postOnce(deps.fetcher,credential,claimed);
   let saved;
   try{saved=safePost(await deps.postFinish({...binding,...outcome}))}
   catch{
    // VK may have accepted the request. Do not retry or synthesize a successful result.
    return fail(503,'post_result_unknown');
   }
   if(!saved||saved.intentId!==claimed.intentId||saved.state!==outcome.state||saved.postId!==outcome.postId)return fail(503,'post_result_unknown');
   if(saved.state==='accepted'&&await verifyPost(deps.fetcher,credential,saved)){
    try{const checked=safePost(await deps.postVerified({...binding,postId:saved.postId}));if(checked?.intentId===saved.intentId&&checked.postId===saved.postId&&checked.verified)saved=checked}catch{/* API accepted; verification persistence failure is not a retry */}
   }
   return ok({post:saved,textPostEnabled:true,textPostMode:mode});
  }
  return fail(400,'invalid_request');
 }catch(e){
  // Only fixed machine statuses from auth and DB; never provider raw response, token, device or request data.
  const detail=safePostPreflightError(e),code=detail.code;
  return result(code==='connection_changed'||code==='group_changed'||code==='refresh_pending'?409:code==='storage_unavailable'||code==='provider_unavailable'?503:422,{ok:false,...detail});
 }
}
