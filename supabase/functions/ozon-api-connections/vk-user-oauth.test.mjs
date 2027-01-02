import test from 'node:test';import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {handleUserOAuth,APP_ID,GROUP_ID,REDIRECT,hash,tokenExchange,probePublishing,validWallUploadUrl} from './vk-user-oauth-logic.mjs';
const owner='11111111-1111-1111-1111-111111111111',session='22222222-2222-2222-2222-222222222222',groupVersion='33333333-3333-3333-3333-333333333333',id='44444444-4444-4444-4444-444444444444',now=Date.parse('2026-12-30T17:00:00Z');
const token='vk1.a.'+'A'.repeat(50),refresh='refresh_'+ 'B'.repeat(50),code='code_'+ 'C'.repeat(50),device='device-1';
const req=b=>new Request('https://example.invalid',{method:'POST',body:JSON.stringify(b)});
function fixture(enabled=true){
 let attempts=new Map(),calls=[],writes=[],claims=0,cancels=0,status=null,actor={status:200,owner,session},group={id:groupVersion,group_id:GROUP_ID},granted='wall photos groups',role=3,state;
 const assertBinding=a=>{assert.equal(a.owner,owner);assert.equal(a.sessionHash,createHash('sha256').update(session).digest('hex'));assert.equal(a.groupVersion,groupVersion)};
 const deps={enabled,authorize:async()=>actor,status:async()=>status,group:async()=>group,now:()=>now,
 resolve:async(a)=>{assert.equal(a.owner,owner);assert.equal(a.groupVersion,groupVersion);assert.equal(a.keyId,id);return {accessToken:token,userId:123}},
 begin:async(a)=>{assertBinding(a);attempts.set(a.stateHash,{...a,used:false})},cancel:async(a)=>{assertBinding(a);cancels++;const x=attempts.get(a.stateHash);if(x)x.used=true},
 claim:async(a)=>{assertBinding(a);claims++;const x=attempts.get(a.stateHash);if(!x||x.used)return null;x.used=true;return {verifier:x.verifier}},
 save:async(a)=>{assertBinding(a);assert.equal(a.token.accessToken,token);assert.equal(a.token.refreshToken,refresh);writes.push(a);status={id,group_id:GROUP_ID,app_id:APP_ID,vk_user_id:123,scopes:'wall photos groups',expires_at:a.token.expiresAt,verified_at:new Date(now).toISOString(),settings_read:a.token.settingsRead};return status},
 fetcher:async(url,opt)=>{calls.push(new URL(url).pathname);assert.equal(opt.method,'POST');assert.equal(opt.redirect,'error');if(url.startsWith('https://id.vk.ru/oauth2/auth?')){const p=new URL(url).searchParams;state=p.get('state');assert.equal(p.get('client_id'),String(APP_ID));assert.equal(p.get('redirect_uri'),REDIRECT);assert.equal(p.get('device_id'),device);assert.equal(opt.body.get('code'),code);const a=attempts.get(await hash(state));assert.equal(p.get('code_verifier'),a.verifier);return Response.json({state,access_token:token,refresh_token:refresh,user_id:123,expires_in:3600,token_type:'Bearer',scope:granted})}
 assert.equal(opt.body.get('access_token'),token);if(url.endsWith('account.getAppPermissions'))return Response.json({response:270340});if(url.endsWith('users.get'))return Response.json({response:[{id:123,name:token}]});if(url.endsWith('groups.getById')){assert.equal(opt.body.get('group_id'),String(GROUP_ID));return Response.json({response:{groups:[{id:GROUP_ID,is_admin:1,admin_level:role}]}})}if(url.endsWith('groups.getSettings')){assert.equal(opt.body.get('group_id'),String(GROUP_ID));return Response.json({response:{title:token}})}assert.fail(url)}
 };
 return {deps,attempts,calls,writes,get claims(){return claims},get cancels(){return cancels},actor:x=>actor=x,group:x=>group=x,scopes:x=>granted=x,role:x=>role=x}
}
const invoke=(f,b)=>handleUserOAuth(req(b),f.deps);
async function begin(f){const r=await invoke(f,{action:'begin'});assert.equal(r.status,200);const u=new URL(r.body.authorizationUrl);assert.equal(u.origin,'https://id.vk.ru');assert.equal(u.pathname,'/authorize');assert.equal(u.searchParams.get('scope'),'wall photos groups');const state=u.searchParams.get('state');const a=f.attempts.get(await hash(state));assert.equal(u.searchParams.get('code_challenge'),createHash('sha256').update(a.verifier).digest('base64url'));assert.ok(!r.body.authorizationUrl.includes(a.verifier));return {action:'finish',state,code,device_id:device}}
test('disabled/no admin/no group: no auth URL, state, token or provider call',async()=>{const f=fixture(false);assert.equal((await invoke(f,{action:'status'})).body.enabled,false);assert.equal((await invoke(f,{action:'begin'})).body.code,'not_enabled');f.deps.enabled=true;f.actor({status:403});assert.equal((await invoke(f,{action:'begin'})).status,403);f.actor({status:401});assert.equal((await invoke(f,{action:'begin'})).status,401);f.actor({status:200,owner,session});f.group({id:groupVersion,group_id:999});assert.equal((await invoke(f,{action:'begin'})).body.code,'group_changed');assert.equal(f.attempts.size+f.calls.length+f.writes.length,0)});
test('PKCE OAuth exact group/app, read-only scope/admin verification, one use, no secrets returned',async()=>{const f=fixture(),b=await begin(f);const r=await invoke(f,b);assert.equal(r.status,200);assert.equal(r.body.connected,true);assert.equal(r.body.publicationEnabled,false);assert.equal(f.calls.length,5);assert.deepEqual(f.calls,['/oauth2/auth','/method/account.getAppPermissions','/method/users.get','/method/groups.getById','/method/groups.getSettings']);assert.equal(f.writes.length,1);for(const value of [token,refresh,code,device])assert.ok(!JSON.stringify(r).includes(value));const status=await invoke(f,{action:'status'});assert.equal(status.body.connection.active,true);assert.ok(!JSON.stringify(status).includes(token));assert.equal((await invoke(f,b)).body.code,'state_invalid');assert.equal(f.calls.length,5);assert.equal(f.writes.length,1)});
test('missing scope or actual admin role never stored; cancellation and malformed request never call API',async()=>{const f=fixture(),b=await begin(f);f.scopes('groups');assert.equal((await invoke(f,b)).body.code,'scope_missing');assert.equal(f.writes.length,0);const x=await begin(f);f.scopes('wall photos groups');f.role(2);assert.equal((await invoke(f,x)).body.code,'not_group_admin');assert.equal(f.writes.length,0);const c=await begin(f);assert.equal((await invoke(f,{action:'cancel',state:c.state})).body.cancelled,true);const before=f.calls.length;assert.equal((await invoke(f,c)).body.code,'state_invalid');assert.equal((await invoke(f,{...c,token})).body.code,'invalid_request');assert.equal(f.calls.length,before);assert.equal(f.writes.length,0)});
test('provider errors, echoed token and uncertain exchange remain generic; no retry',async()=>{const f=fixture(),b=await begin(f);f.deps.fetcher=async()=>{throw Error(token)};const r=await invoke(f,b);assert.equal(r.body.code,'provider_unavailable');assert.ok(!JSON.stringify(r).includes(token));assert.equal((await invoke(f,b)).body.code,'state_invalid');assert.equal(f.writes.length,0)});

test('diagnostic identifies exact failed stage, numeric provider code, and never exposes response content',async()=>{const f=fixture(),b=await begin(f);const old=f.deps.fetcher;f.deps.fetcher=async(url,opt)=>url.endsWith('account.getAppPermissions')?Response.json({error:{error_code:5,error_msg:token,request_params:[{value:refresh}]}}):old(url,opt);const r=await invoke(f,b);assert.deepEqual(r,{status:422,body:{ok:false,code:'provider_rejected',stage:'api_permissions',providerCode:5}});assert.ok(!JSON.stringify(r).includes(token));assert.ok(!JSON.stringify(r).includes(refresh));assert.equal(f.writes.length,0);assert.equal((await invoke(f,b)).body.code,'state_invalid')});
test('OAuth errors use only known machine code, no raw VK message; malformed token classified without contents',async()=>{const f=fixture(),b=await begin(f);f.deps.fetcher=async()=>Response.json({error:'invalid_grant',error_description:token},{status:400});assert.deepEqual((await invoke(f,b)).body,{ok:false,code:'provider_rejected',stage:'exchange_http',providerCode:'invalid_grant'});const b2=await begin(f);f.deps.fetcher=async()=>Response.json({error:token,error_description:refresh});assert.deepEqual((await invoke(f,b2)).body,{ok:false,code:'provider_rejected',stage:'exchange_http'});const b3=await begin(f);f.deps.fetcher=async()=>Response.json({state:b3.state,access_token:token,refresh_token:refresh,user_id:'123',expires_in:3600,token_type:'Bearer',scope:'wall photos groups'});assert.deepEqual((await invoke(f,b3)).body,{ok:false,code:'provider_rejected',stage:'exchange_user'});assert.equal(f.writes.length,0)});

test('optional settings unknown method 3 preserves mandatory earlier checks and persists capability, all auth/permission failures remain blocking',async()=>{for(const bad of [3,5,7,15,27,28]){const f=fixture(),b=await begin(f),old=f.deps.fetcher;let settingsCalls=0;f.deps.fetcher=async(url,opt)=>url.endsWith('groups.getSettings')?(settingsCalls++,Response.json({error:{error_code:bad,error_msg:token}})):old(url,opt);const r=await invoke(f,b);assert.equal(settingsCalls,1);if(bad===3){assert.equal(r.status,200);assert.equal(r.body.connection.settingsRead,'unsupported');assert.equal(f.writes.length,1);assert.equal(f.writes[0].token.settingsRead,'unsupported');assert.equal((await invoke(f,{action:'status'})).body.connection.settingsRead,'unsupported')}else{assert.equal(r.status,422);assert.equal(r.body.providerCode,bad);assert.equal(f.writes.length,0)}assert.equal((await invoke(f,b)).body.code,'state_invalid')}
const f=fixture(),b=await begin(f),old=f.deps.fetcher;f.deps.fetcher=async(url,opt)=>url.endsWith('groups.getById')?Response.json({error:{error_code:3}}):old(url,opt);assert.equal((await invoke(f,b)).body.stage,'api_admin');assert.equal(f.writes.length,0)});

test('fixed one-shot read-only publishing probe, exact community and owner binding; no URL or token leaks, wrong owner blocked',async()=>{const f=fixture(),b=await begin(f);assert.equal((await invoke(f,b)).status,200);const old=f.deps.fetcher,seen=[];f.deps.fetcher=async(url,opt)=>{seen.push(url);assert.equal(opt.method,'POST');assert.equal(opt.body.get('access_token'),token);if(url.endsWith('wall.get')){assert.equal(opt.body.get('owner_id'),String(-GROUP_ID));return Response.json({response:{count:1,items:[{owner_id:-GROUP_ID,text:token}]}})}if(url.endsWith('photos.getWallUploadServer')){assert.equal(opt.body.get('group_id'),String(GROUP_ID));return Response.json({response:{upload_url:'https://pu.vk.ru/upload?secret='+refresh}})}throw Error('unexpected')};const r=await invoke(f,{action:'probe_publish'});assert.deepEqual(r.body,{ok:true,wallRead:{status:'supported'},wallPhotoUploadServer:{status:'supported'},publicationEnabled:false,postingVerified:false});assert.equal(seen.length,2);for(const x of [token,refresh,'upload_url','pu.vk.ru'])assert.ok(!JSON.stringify(r).includes(x));assert.equal(f.writes.length,1);f.actor({status:403});assert.equal((await invoke(f,{action:'probe_publish'})).status,403);assert.equal(seen.length,2);f.actor({status:200,owner,session});assert.equal((await invoke(f,{action:'probe_publish',method:'wall.post'})).status,400);assert.equal(seen.length,2)});
test('probe reports unsupported methods only, validates provider upload origin without opening it',async()=>{const calls=[];const r=await probePublishing(async(url,opt)=>{calls.push(url);if(url.endsWith('wall.get'))return Response.json({error:{error_code:3,error_msg:token}});if(url.endsWith('photos.getWallUploadServer'))return Response.json({response:{upload_url:'https://vk.ru.evil.invalid/'+token}});throw Error('unexpected')},{accessToken:token});assert.deepEqual(r,{wallRead:{status:'unavailable',providerCode:3},wallPhotoUploadServer:{status:'unconfirmed'},publicationEnabled:false,postingVerified:false});assert.equal(calls.length,2);assert.equal(validWallUploadUrl('https://pu.vk.ru/upload'),true);assert.equal(validWallUploadUrl('https://pu.vk.ru.evil.invalid/upload'),false);assert.equal(validWallUploadUrl('https://user@pu.vk.ru/upload'),false);assert.ok(!JSON.stringify(r).includes(token))});

const renewedAccess='vk1.a.'+'X'.repeat(50),renewedRefresh='refresh_'+'Y'.repeat(50),attemptId='66666666-6666-6666-6666-666666666666',replacementId='77777777-7777-7777-7777-777777777777';
function refreshFixture({expires=0,refreshState='available',providerError='',role=3}={}){
 const f=fixture(),calls=[],commits=[],failures=[],claims=[];
 let meta={id,group_id:GROUP_ID,app_id:APP_ID,vk_user_id:123,scopes:'wall photos groups',expires_at:new Date(now+expires).toISOString(),verified_at:new Date(now-3600000).toISOString(),settings_read:'supported',refresh_state:refreshState};
 let providerResponse={},pause;
 const bind=a=>{assert.equal(a.owner,owner);assert.equal(a.groupVersion,groupVersion);assert.equal(a.sessionHash,createHash('sha256').update(session).digest('hex'));assert.equal(a.keyId,id)};
 Object.assign(f.deps,{
  status:async()=>meta,
  refreshClaim:async a=>{bind(a);claims.push(a);if(meta.refresh_state==='pending')return {state:'pending'};if(meta.refresh_state==='reauth_required')return {state:'reauth_required'};meta={...meta,refresh_state:'pending'};return {state:'claimed',attemptId,refreshToken:refresh,deviceId:device,userId:123}},
  refreshStage:async a=>{bind(a);assert.equal(a.attemptId,attemptId);assert.equal(a.token.accessToken,renewedAccess);assert.equal(a.token.refreshToken,renewedRefresh);assert.equal(a.token.deviceId,device);assert.equal(a.token.userId,123);assert.equal(a.mask,270340);assert.equal(a.token.scope,'wall photos groups');commits.push(a);meta={...meta,id:replacementId,expires_at:a.token.expiresAt,refresh_state:'available',verified_at:new Date(now).toISOString(),settings_read:a.token.settingsRead};return meta},
  refreshFail:async a=>{bind(a);assert.equal(a.attemptId,attemptId);failures.push(a);meta={...meta,refresh_state:'reauth_required'}},
  resolve:async({keyId,groupVersion:g,owner:o})=>{assert.equal(g,groupVersion);assert.equal(o,owner);assert.equal(meta.id,keyId);return {accessToken:keyId===id?token:renewedAccess,userId:123}},
  fetcher:async(url,opt)=>{calls.push(url);const u=new URL(url);assert.equal(opt.method,'POST');assert.equal(opt.redirect,'error');
   if(u.pathname==='/oauth2/auth'){
    assert.equal(u.hostname,'id.vk.ru');assert.equal(u.searchParams.get('grant_type'),'refresh_token');assert.equal(u.searchParams.get('client_id'),String(APP_ID));assert.equal(u.searchParams.get('device_id'),device);assert.equal(u.searchParams.get('redirect_uri'),REDIRECT);assert.equal(u.searchParams.has('code_verifier'),false);assert.equal(u.searchParams.has('refresh_token'),false);assert.equal(opt.body.get('refresh_token'),refresh);assert.equal([...opt.body.keys()].length,1);assert.match(u.searchParams.get('state'),/^[A-Za-z0-9_-]{43}$/);
    if(pause)await pause;
    if(providerError==='network')throw Error(refresh);if(providerError==='invalid_grant')return Response.json({error:'invalid_grant',error_description:refresh},{status:400});
    return Response.json({state:u.searchParams.get('state'),access_token:renewedAccess,refresh_token:renewedRefresh,user_id:123,expires_in:3600,token_type:'Bearer',scope:'wall photos groups',...providerResponse});
   }
   assert.equal(opt.body.get('access_token'),meta.id===id&&calls.some(x=>x.includes('/oauth2/auth'))?renewedAccess:meta.id===replacementId?renewedAccess:token);
   assert.equal(opt.body.get('v'),'5.199');
   if(url.endsWith('account.getAppPermissions'))return Response.json({response:270340});
   if(url.endsWith('users.get'))return Response.json({response:[{id:123}]});
   if(url.endsWith('groups.getById'))return Response.json({response:{groups:[{id:GROUP_ID,is_admin:1,admin_level:role}]}});
   if(url.endsWith('groups.getSettings'))return Response.json({error:{error_code:3,error_msg:refresh}});
   if(url.endsWith('wall.get'))return Response.json({response:{count:0,items:[]}});
   if(url.endsWith('photos.getWallUploadServer'))return Response.json({response:{upload_url:'https://pu.vk.ru/secret='+renewedRefresh}});
   throw Error('unexpected');
  }
 });
 return {...f,calls,commits,failures,claims,setProviderResponse:v=>providerResponse=v,setPause:v=>pause=v};
}
test('expired authorization refreshed only during operation; new verified pair committed before read-only probe',async()=>{
 const f=refreshFixture({expires:-1000});
 const status=await invoke(f,{action:'status'});assert.equal(status.body.connection.active,false);assert.equal(status.body.connection.needsRefresh,true);assert.equal(status.body.connection.refreshState,'available');assert.equal(f.calls.length,0);
 const r=await invoke(f,{action:'probe_publish'});assert.deepEqual(r.body,{ok:true,wallRead:{status:'supported'},wallPhotoUploadServer:{status:'supported'},publicationEnabled:false,postingVerified:false});assert.equal(f.commits.length,1);assert.equal(f.failures.length,0);assert.equal(f.claims.length,1);
 assert.deepEqual(f.calls.map(x=>new URL(x).pathname),['/oauth2/auth','/method/account.getAppPermissions','/method/users.get','/method/groups.getById','/method/groups.getSettings','/method/wall.get','/method/photos.getWallUploadServer']);
 assert.equal((await invoke(f,{action:'status'})).body.connection.active,true);assert.equal((await invoke(f,{action:'refresh'})).body.refreshed,false);assert.equal(f.claims.length,1);assert.equal(f.calls.length,7);
 for(const secret of [renewedAccess,renewedRefresh,refresh,token,device,attemptId])assert.ok(!JSON.stringify(r).includes(secret));
});
test('healthy connection refresh action does not touch VK or Vault; near expiry does exactly once',async()=>{
 const f=refreshFixture({expires:300000});const r=await invoke(f,{action:'refresh'});assert.equal(r.body.refreshed,false);assert.equal(f.claims.length,0);assert.equal(f.calls.length,0);
 const g=refreshFixture({expires:60000});const x=await invoke(g,{action:'refresh'});assert.equal(x.body.refreshed,true);assert.equal(g.calls.length,5);assert.equal(g.commits.length,1);assert.equal(x.body.publicationEnabled,false);
});
test('two requests compete: one exchange only; pending never calls VK; subsequent probe uses new token',async()=>{
 const f=refreshFixture({expires:-1000});let resume;f.setPause(new Promise(r=>resume=r));
 const first=invoke(f,{action:'refresh'});
 for(let i=0;i<30&&f.calls.length===0;i++)await new Promise(r=>setTimeout(r,1));
 assert.equal(f.calls.length,1);
 const second=await invoke(f,{action:'probe_publish'});assert.equal(second.body.code,'refresh_pending');assert.equal(second.status,409);assert.equal(f.calls.length,1);
 resume();assert.equal((await first).body.refreshed,true);
 const next=await invoke(f,{action:'probe_publish'});assert.equal(next.body.wallRead.status,'supported');assert.equal(f.claims.length,1);assert.equal(f.commits.length,1);
});
test('invalid grant, timeout, rotated token replay, scope/state/identity mismatch and role loss burn claim; no second exchange',async()=>{
 const cases=[{providerError:'network'},{providerError:'invalid_grant'},{override:{refresh_token:refresh}},{override:{scope:'groups'}},{override:{state:'bad'}},{override:{user_id:999}},{role:2}];
 for(const cfg of cases){const f=refreshFixture({expires:-1000,...cfg});if(cfg.override)f.setProviderResponse(cfg.override);const r=await invoke(f,{action:'probe_publish'});assert.equal(r.body.code,'reauth_required');assert.equal(f.failures.length,1);assert.equal(f.commits.length,0);assert.equal(f.calls.filter(x=>x.includes('/oauth2/auth')).length,1);assert.ok(!JSON.stringify(r).includes(refresh));assert.ok(!JSON.stringify(r).includes(renewedRefresh));const c=await invoke(f,{action:'refresh'});assert.equal(c.body.code,'reauth_required');assert.equal(f.calls.filter(x=>x.includes('/oauth2/auth')).length,1);assert.equal(f.claims.length,1)}
});
test('stale storage commit or lost failure write never retries rotating credential, no posting',async()=>{
 const f=refreshFixture({expires:-1000});f.deps.refreshStage=async()=>{throw Error(renewedRefresh)};f.deps.refreshFail=async()=>{throw Error('lost response')};
 const r=await invoke(f,{action:'probe_publish'});assert.equal(r.body.code,'reauth_required');assert.ok(!JSON.stringify(r).includes(renewedRefresh));assert.equal((await invoke(f,{action:'refresh'})).body.code,'refresh_pending');assert.equal(f.calls.filter(x=>x.includes('/oauth2/auth')).length,1);
});
test('refresh only owner admin, exact action, exact expected group; malformed action no provider call',async()=>{
 const f=refreshFixture({expires:-1000});f.actor({status:403});assert.equal((await invoke(f,{action:'refresh'})).status,403);f.actor({status:200,owner,session});assert.equal((await invoke(f,{action:'refresh',token:refresh})).status,400);f.group({id:groupVersion,group_id:999});assert.equal((await invoke(f,{action:'refresh'})).body.code,'group_changed');assert.equal(f.calls.length,0);assert.equal(f.claims.length,0);
});

const sampleText='Синтетическая запись для теста.\n\nНикакой реальной публикации.',pilotHash=await hash(sampleText);
function postFixture({pinned=true,enabled=true,http='ok',verify=true,role=3,expiry=3600000,failFinish=false}={}){
 const f=refreshFixture({expires:expiry,role}),rows=new Map(),calls=[],claims=[],finishes=[],verifies=[];
 let count=0;
 const b=a=>{assert.equal(a.owner,owner);assert.equal(a.groupVersion,groupVersion);assert.equal(a.sessionHash,createHash('sha256').update(session).digest('hex'))};
 const get=key=>Array.from(rows.values()).find(p=>p.intentId===key);
 const previous=f.deps.fetcher;
 Object.assign(f.deps,{
  postPilot:{enabled,ownerId:owner,messageHash:pinned?pilotHash:'',allowOwnerDrafts:!pinned},
  postStatus:async(o,key)=>{assert.equal(o,owner);return key?get(key):Array.from(rows.values()).at(-1)??null},
  postPrepare:async a=>{b(a);const existing=rows.get(a.messageHash);if(existing&&existing.state!=='draft')return existing;const r={intentId:'88888888-8888-8888-8888-'+String(++count).padStart(12,'0'),message:a.message,messageHash:a.messageHash,expiresAt:new Date(now+600000).toISOString(),state:'draft',postId:null,providerCode:null,verified:false};rows.set(a.messageHash,r);return r},
  postClaim:async a=>{b(a);assert.equal(a.keyId,id);const p=get(a.intentId);assert.equal(p.messageHash,a.messageHash);if(p.state!=='draft')return {claimed:false,post:p};if(Array.from(rows.values()).some(q=>q.intentId!==p.intentId&&['claimed','unknown'].includes(q.state)))throw Object.assign(Error('connection_changed'),{code:'connection_changed'});p.state='claimed';claims.push(a);return {claimed:true,post:p}},
  postFinish:async a=>{b(a);finishes.push(a);if(failFinish)throw Error('lost db write');const p=get(a.intentId);assert.equal(p.state,'claimed');Object.assign(p,{state:a.state,postId:a.postId,providerCode:a.providerCode});return p},
  postVerified:async a=>{b(a);verifies.push(a);const p=get(a.intentId);assert.equal(p.postId,a.postId);p.verified=true;return p},
  fetcher:async(url,opt)=>{calls.push(new URL(url).pathname);
   if(url.endsWith('/wall.post')){
    assert.equal(opt.method,'POST');assert.equal(opt.redirect,'error');assert.equal(opt.body.get('v'),'5.199');assert.equal(opt.body.get('owner_id'),String(-GROUP_ID));assert.equal(opt.body.get('from_group'),'1');assert.equal(opt.body.get('access_token'),token);assert.deepEqual([...opt.body.keys()].sort(),['access_token','from_group','guid','message','owner_id','v']);
    const p=get(opt.body.get('guid'));assert.equal(p.state,'claimed');assert.equal(p.message,opt.body.get('message'));
    if(http==='timeout')throw Error(token);if(http==='denied')return Response.json({error:{error_code:5,error_msg:token}});if(http==='bad')return Response.json({response:{post_id:'909'}});return Response.json({response:{post_id:909}});
   }
   if(url.endsWith('/wall.getById')){assert.equal(opt.body.get('posts'),'-235899081_909');return Response.json({response:{items:[{id:909,owner_id:-GROUP_ID,from_id:verify?-GROUP_ID:999,text:Array.from(rows.values()).find(p=>p.postId===909).message}]}})}
   return previous(url,opt);
  }
 });
 return {...f,calls,claims,finishes,verifies,rows};
}
async function preparePost(f,message=sampleText){const r=await invoke(f,{action:'post_prepare',message});assert.equal(r.status,200);return r.body.post}
const confirmPost=(f,p)=>invoke(f,{action:'post_confirm',confirm:true,intentId:p.intentId,messageHash:p.messageHash});
test('text pilot exact owner, exact approved hash only, draft never touches VK',async()=>{
 const f=postFixture({enabled:false});assert.equal((await invoke(f,{action:'post_prepare',message:sampleText})).status,403);assert.equal(f.calls.length,0);
 const g=postFixture();g.actor({status:200,owner:'99999999-9999-9999-9999-999999999999',session});assert.equal((await invoke(g,{action:'post_prepare',message:sampleText})).status,403);
 const h=postFixture();assert.equal((await invoke(h,{action:'post_prepare',message:sampleText+'!'})).body.code,'post_text_not_approved');assert.equal((await invoke(h,{action:'post_prepare',message:sampleText,owner_id:5})).status,400);
 const p=await preparePost(h);assert.equal(p.state,'draft');assert.equal(h.calls.length,0);assert.equal((await invoke(h,{action:'post_confirm',confirm:false,intentId:p.intentId,messageHash:p.messageHash})).status,400);
 const changed=await preparePost(h);assert.notEqual(changed.intentId,p.intentId);assert.equal((await confirmPost(h,p)).status,409);assert.equal(h.claims.length,0);
});
test('explicit confirmed text posted only once, durable claim before provider, exact group/from_group and readback verified',async()=>{
 const f=postFixture(),p=await preparePost(f);const r=await confirmPost(f,p);assert.equal(r.body.post.state,'accepted');assert.equal(r.body.post.verified,true);assert.equal(r.body.post.postId,909);assert.equal(r.body.post.url,'https://vk.ru/wall-235899081_909');
 assert.deepEqual(f.calls,['/method/account.getAppPermissions','/method/users.get','/method/groups.getById','/method/wall.post','/method/wall.getById']);
 assert.equal(f.claims.length,1);assert.equal((await confirmPost(f,p)).body.post.verified,true);assert.equal((await preparePost(f)).state,'accepted');assert.equal(f.calls.filter(x=>x==='/method/wall.post').length,1);assert.ok(!JSON.stringify(r).includes(token));
});
test('ordinary owner-draft mode accepts a differently approved draft without new build, exact text never duplicates',async()=>{
 const f=postFixture({pinned:false}),p=await preparePost(f);assert.equal((await confirmPost(f,p)).body.post.state,'accepted');
 const next=await preparePost(f,'Другой отдельный черновик');assert.notEqual(next.messageHash,p.messageHash);assert.equal(next.state,'draft');
 assert.equal((await confirmPost(f,next)).body.post.state,'accepted');assert.equal(f.claims.length,2);
 assert.equal((await preparePost(f)).state,'accepted');assert.equal(f.calls.filter(x=>x==='/method/wall.post').length,2);
});
test('ambiguous provider response or persistence failure never repeats; unresolved blocks unrelated writes',async()=>{
 for(const opts of [{http:'timeout'},{http:'bad'},{failFinish:true}]){const f=postFixture({pinned:false,...opts}),p=await preparePost(f);const r=await confirmPost(f,p);
  if(opts.failFinish)assert.equal(r.body.code,'post_result_unknown');else assert.equal(r.body.post.state,'unknown');
  await confirmPost(f,p);const next=await preparePost(f,'Другой текст');assert.notEqual((await confirmPost(f,next)).body.post?.state,'accepted');assert.equal(f.calls.filter(x=>x==='/method/wall.post').length,1);assert.ok(!JSON.stringify(r).includes(token));
 }
});
test('explicit provider denial and readback mismatch are distinct terminal states, no repeat',async()=>{
 for(const opts of [{http:'denied'},{verify:false}]){const f=postFixture(opts),p=await preparePost(f),r=await confirmPost(f,p);assert.equal(r.body.post.state,opts.http?'rejected':'accepted');assert.equal(r.body.post.verified,false);if(opts.http)assert.equal(r.body.post.providerCode,5);await confirmPost(f,p);assert.equal(f.calls.filter(x=>x==='/method/wall.post').length,1)}
});
test('admin revalidation, near-expiry and two concurrent confirms; one claim and one external write',async()=>{
 const f=postFixture({role:2}),p=await preparePost(f);assert.equal((await confirmPost(f,p)).body.code,'not_group_admin');assert.equal(f.claims.length,0);
 const g=postFixture({expiry:180000}),q=await preparePost(g);assert.equal((await confirmPost(g,q)).body.code,'post_key_near_expiry');assert.equal(g.calls.length,0);
 const h=postFixture(),z=await preparePost(h);const a=await Promise.all([confirmPost(h,z),confirmPost(h,z)]);assert.ok(a.some(x=>x.body.post?.state==='accepted'));assert.equal(h.calls.filter(x=>x==='/method/wall.post').length,1);assert.equal(h.claims.length,1);
});

test('dedicated live publication preflight is read-only, no token refresh, no settings method, no draft or claim',async()=>{
 const f=postFixture(),r=await invoke(f,{action:'post_preflight'});
 assert.equal(r.body.publicationPreflight.status,'supported');
 assert.deepEqual(f.calls,['/method/account.getAppPermissions','/method/users.get','/method/groups.getById']);
 assert.equal(f.rows.size,0);assert.equal(f.claims.length,0);assert.equal(f.finishes.length,0);
 const old=postFixture({expiry:0}),expired=await invoke(old,{action:'post_preflight'});
 assert.equal(expired.body.code,'authorization_expired');assert.equal(old.calls.length,0);
});
test('dedicated preflight and confirm preserve only known diagnostics, never send on failed required checks',async()=>{
 for(const [method,stage] of [['account.getAppPermissions','api_permissions'],['users.get','api_identity'],['groups.getById','api_admin']]){
  const f=postFixture(),previous=f.deps.fetcher;f.deps.fetcher=async(url,opt)=>url.endsWith(method)?Response.json({error:{error_code:5,error_msg:token,request_params:[{key:'access_token',value:refresh}]}}):previous(url,opt);
  const r=await invoke(f,{action:'post_preflight'});assert.deepEqual(r.body,{ok:false,code:'provider_rejected',stage,providerCode:5});assert.ok(!JSON.stringify(r).includes(token));assert.ok(!JSON.stringify(r).includes(refresh));
  const p=await preparePost(f),c=await confirmPost(f,p);assert.deepEqual(c.body,r.body);assert.equal(f.claims.length,0);assert.equal(f.calls.filter(x=>x==='/method/wall.post').length,0);
 }
});
test('publication preflight excludes unrelated groups.getSettings entirely even if it would reject code 5',async()=>{
 const f=postFixture(),previous=f.deps.fetcher;let settingsCalls=0;f.deps.fetcher=(u,o)=>u.endsWith('groups.getSettings')?(settingsCalls++,Response.json({error:{error_code:5}})):previous(u,o);
 const p=await preparePost(f),r=await confirmPost(f,p);assert.equal(r.body.post.verified,true);assert.equal(settingsCalls,0);assert.equal(f.claims.length,1);
});
test('existing read-only wall/photo probe includes redacted exact preflight result for gated owner only',async()=>{
 const f=postFixture(),previous=f.deps.fetcher;f.deps.fetcher=async(u,o)=>u.endsWith('account.getAppPermissions')?Response.json({error:{error_code:5,error_msg:token}}):previous(u,o);
 const x=await invoke(f,{action:'probe_publish'});assert.deepEqual(x.body.publicationPreflight,{status:'unavailable',code:'provider_rejected',stage:'api_permissions',providerCode:5});
 assert.equal(x.body.wallRead.status,'supported');assert.equal(x.body.wallPhotoUploadServer.status,'supported');assert.equal(x.body.postingVerified,false);assert.equal(f.claims.length,0);assert.ok(!JSON.stringify(x).includes(token));
});
function earlyDenied({providerError='',deniedMethods=['wall.get','photos.getWallUploadServer','account.getAppPermissions']}={}){
 const f=refreshFixture({expires:900000,providerError}),rejections=[];
 f.deps.postPilot={enabled:true,ownerId:owner,messageHash:pilotHash};
 const previous=f.deps.fetcher;
 f.deps.fetcher=async(url,opt)=>{
  const name=new URL(url).pathname.split('/').at(-1);
  if(opt.body?.get('access_token')===token&&deniedMethods.includes(name)){rejections.push(name);return Response.json({error:{error_code:5,error_msg:token,request_params:[{key:'access_token',value:token}]}})}
  return previous(url,opt)
 };
 return {...f,rejections};
}
test('early provider invalidation on 3 exact fixed read methods renews once, verifies fresh token and never posts',async()=>{
 const f=earlyDenied();
 const r=await invoke(f,{action:'probe_publish'});
 assert.equal(r.status,200);assert.equal(r.body.publicationPreflight.status,'supported');assert.equal(r.body.publicationPreflight.authorizationRenewed,true);
 assert.deepEqual(f.rejections,['wall.get','photos.getWallUploadServer','account.getAppPermissions']);
 assert.equal(f.claims.length,1);assert.equal(f.commits.length,1);assert.equal(f.calls.filter(x=>x.includes('/oauth2/auth')).length,1);
 assert.equal(r.body.wallRead.status,'supported');assert.equal(r.body.wallPhotoUploadServer.status,'supported');assert.equal(f.calls.filter(x=>x.endsWith('/wall.post')).length,0);
 assert.equal((await invoke(f,{action:'probe_publish'})).body.publicationPreflight.status,'supported');assert.equal(f.claims.length,1);
});
test('one method denial or untrusted caller flag cannot trigger early renewal',async()=>{
 const f=earlyDenied({deniedMethods:['account.getAppPermissions']});
 const r=await invoke(f,{action:'probe_publish'});assert.equal(r.body.publicationPreflight.providerCode,5);assert.equal(f.claims.length,0);assert.equal(f.calls.filter(x=>x.includes('/oauth2/auth')).length,0);
 assert.equal((await invoke(f,{action:'refresh',force:true})).status,400);assert.equal((await invoke(f,{action:'probe_publish',force:true})).status,400);assert.equal(f.claims.length,0);
 assert.equal((await invoke(f,{action:'refresh'})).body.refreshed,false);assert.equal(f.claims.length,0);
});
test('early rotation provider rejection or timeout burns claim exactly once and exposes only machine status',async()=>{
 for(const e of ['invalid_grant','network']){
  const f=earlyDenied({providerError:e});const r=await invoke(f,{action:'probe_publish'});
  assert.equal(r.body.code,'reauth_required');assert.equal(r.body.stage,'refresh_exchange');
  if(e==='invalid_grant')assert.equal(r.body.providerCode,'invalid_grant');
  assert.equal(f.claims.length,1);assert.equal(f.failures.length,1);assert.equal(f.commits.length,0);assert.ok(!JSON.stringify(r).includes(refresh));
  assert.equal((await invoke(f,{action:'probe_publish'})).body.code,'reauth_required');assert.equal(f.calls.filter(x=>x.includes('/oauth2/auth')).length,1);
 }
});
test('simultaneous early denial probes can claim one key only',async()=>{
 const f=earlyDenied();let resume;f.setPause(new Promise(r=>resume=r));const a=invoke(f,{action:'probe_publish'});
 for(let i=0;i<50&&!f.calls.some(x=>x.includes('/oauth2/auth'));i++)await new Promise(r=>setTimeout(r,1));
 assert.equal(f.claims.length,1);
 const b=await invoke(f,{action:'probe_publish'});assert.equal(b.body.code,'refresh_pending');assert.equal(f.calls.filter(x=>x.includes('/oauth2/auth')).length,1);resume();
 assert.equal((await a).body.publicationPreflight.authorizationRenewed,true);assert.equal(f.commits.length,1);
});
