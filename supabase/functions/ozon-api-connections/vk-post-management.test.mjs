import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {handleUserOAuth,hash} from './vk-user-oauth-logic.mjs';
const owner='11111111-1111-1111-1111-111111111111',session='22222222-2222-2222-2222-222222222222',groupVersion='33333333-3333-3333-3333-333333333333',keyId='44444444-4444-4444-4444-444444444444',G=235899081,A=55009197,now=Date.parse('2027-01-02T10:00:00Z'),token='vk1.a.'+'S'.repeat(50);
const png=Uint8Array.from([137,80,78,71,13,10,26,10,1,2,3]),photo={mime:'image/png',bytes:png.length,sha256:createHash('sha256').update(png).digest('hex')},b64=Buffer.from(png).toString('base64');
const photoObject=id=>({type:'photo',photo:{owner_id:-G,id,sizes:[{width:200,url:'https://sun9.userapi.com/p.jpg'}]}});
const old={owner_id:-G,from_id:-G,id:2,text:'Старая запись',attachments:[photoObject(5),{type:'link',link:{url:'https://streetstream.ru/'}}],date:1798884000,can_edit:1,likes:{count:0}};
function fixture({enabled=true,unknownType=false,ambiguous=false,readbackWrong=false,staleAfterUpload=false,uploadServerString=false,uploadRedirect=false,savedOwner=-G,savedId=9,savedShape='array',readbackAccessKey=null,readbackStringOwner=false,groupCopy=false,copyBytesMatch=true,metadataForeign=false}={}){
 let actor={status:200,owner,session},wall=[structuredClone(old)],rows=[],calls=[],writes=[],claimCount=0,photoReceiptCount=0,seq=0,uploadSaved=false;
 if(unknownType)wall[0].attachments.push({type:'poll',poll:{id:20}});
 const current=()=>({id:keyId,group_id:G,app_id:A,vk_user_id:123,scopes:'wall photos groups',expires_at:new Date(now+3600000).toISOString(),verified_at:new Date(now-1000).toISOString(),refresh_state:'available',settings_read:'unsupported'});
 const assertBind=a=>{assert.equal(a.owner,owner);assert.equal(a.groupVersion,groupVersion);assert.equal(a.sessionHash,createHash('sha256').update(session).digest('hex'))};
 const find=id=>rows.find(x=>x.intentId===id),params=a=>Object.fromEntries(a.entries());
 const deps={enabled:true,postPilot:{enabled:true,ownerId:owner,messageHash:'a'.repeat(64),managementEnabled:enabled,allowOwnerDrafts:false},authorize:async()=>actor,status:async()=>current(),group:async()=>({id:groupVersion,group_id:G}),now:()=>now,resolve:async a=>{assert.equal(a.keyId,keyId);return {accessToken:token,userId:123}},
  manageStatus:async(o,id)=>{assert.equal(o,owner);return id?find(id):rows.at(-1)??null},
  managePrepare:async a=>{assertBind(a);assert.equal(await hash(a.manifestText),a.manifestHash);const m=JSON.parse(a.manifestText),existing=rows.find(x=>x.manifestHash===a.manifestHash&&!x.superseded);if(existing&&existing.state!=='draft')return existing;const p={intentId:'88888888-8888-8888-8888-'+String(++seq).padStart(12,'0'),operationKind:m.kind,manifestText:a.manifestText,manifestHash:a.manifestHash,message:m.text,state:'draft',expiresAt:new Date(now+600000).toISOString(),postId:null,providerCode:null,verified:false,savedPhotoRefs:[],finished:false,superseded:false,retryOf:null};if(existing)rows=rows.filter(x=>x!==existing);rows.push(p);return p},
  manageRecover:async a=>{assertBind(a);assert.equal(a.keyId,keyId);const p=find(a.intentId);assert.equal(p.state,'unknown');assert.equal(p.finished,true);assert.equal(p.superseded,false);assert.equal(p.manifestHash,a.manifestHash);p.superseded=true;const next={...structuredClone(p),intentId:'88888888-8888-8888-8888-'+String(++seq).padStart(12,'0'),state:'draft',finished:false,superseded:false,retryOf:p.intentId};rows.push(next);return next},
  manageClaim:async a=>{assertBind(a);assert.equal(a.keyId,keyId);const p=find(a.intentId);assert.equal(p.manifestHash,a.manifestHash);if(p.state!=='draft')return {claimed:false,post:p};if(rows.some(x=>x!==p&&!x.superseded&&['claimed','unknown'].includes(x.state)))throw Object.assign(Error('connection_changed'),{code:'connection_changed'});claimCount++;p.state='claimed';return {claimed:true,post:p}},
  manageRecordPhoto:async a=>{assertBind(a);const p=find(a.intentId);assert.equal(p.state,'claimed');assert.equal(a.index,p.savedPhotoRefs.length);assert.equal(a.sha256,photo.sha256);p.savedPhotoRefs.push({index:a.index,sha256:a.sha256,ref:a.ref});photoReceiptCount++;return p},
  manageFinish:async a=>{assertBind(a);const p=find(a.intentId);assert.equal(p.state,'claimed');Object.assign(p,{state:a.state,postId:a.postId,providerCode:a.providerCode,finished:true});return p},
  manageVerified:async a=>{assertBind(a);const p=find(a.intentId);assert.equal(p.postId,a.postId);p.verified=true;return p},
  fetcher:async(url,opt)=>{
   calls.push(url);const u=new URL(url);if(opt.method==='GET'){assert.equal(u.hostname,'sun9.userapi.com');assert.equal(opt.redirect,'error');const a=new Uint8Array(256).fill(u.pathname==='/group.jpg'&&!copyBytesMatch?2:1);return new Response(a,{headers:{'content-type':'image/jpeg'}})}assert.equal(opt.redirect,u.hostname==='pu.vk.ru'?'manual':'error');assert.equal(opt.method,'POST');
   if(u.hostname==='pu.vk.ru'){
    assert.ok(rows.some(p=>p.state==='claimed'));assert.equal(opt.body instanceof FormData,true);const file=opt.body.get('photo');assert.deepEqual(new Uint8Array(await file.arrayBuffer()),png);assert.equal(file.type,'image/png');writes.push({method:'upload'});if(uploadRedirect)return new Response('',{status:302,headers:{location:'https://private.invalid'}});return Response.json({server:uploadServerString?'17':17,photo:'[{"photo":"abc"}]',hash:'fixturehash'});
   }
   const p=params(opt.body);assert.equal(p.access_token,token);assert.equal(p.v,'5.199');const method=u.pathname.split('/').at(-1);
   switch(method){
    case 'account.getAppPermissions': return Response.json({response:270340});
    case 'users.get':return Response.json({response:[{id:123}]});
    case 'groups.getById':return Response.json({response:{groups:[{id:G,is_admin:1,admin_level:3}]}});
    case 'wall.get':assert.equal(p.owner_id,String(-G));return Response.json({response:{count:wall.length,items:wall}});
    case 'wall.getById':{assert.match(p.posts,/^-235899081_[1-9][0-9]*$/);const n=Number(p.posts.split('_')[1]);let found=wall.find(x=>x.id===n);if(found&&uploadSaved&&(readbackAccessKey||readbackStringOwner)){found=structuredClone(found);for(const at of found.attachments??[]){if(at.type==='photo'){if(readbackAccessKey)at.photo.access_key=readbackAccessKey;if(readbackStringOwner){at.photo.owner_id=String(at.photo.owner_id);at.photo.id=String(at.photo.id)}}}}if(staleAfterUpload&&uploadSaved&&n===2)found.text='Изменено вручную';return Response.json({response:{items:found?[found]:[]}})}
    case 'photos.getById':{const [o,id]=p.photos.split('_').map(Number);assert.ok([123,-G].includes(o));assert.ok([9,19].includes(id));return Response.json({response:[{owner_id:metadataForeign?321:o,id,sizes:[{width:640,height:853,url:'https://sun9.userapi.com/'+(o===-G?'group':'owner')+'.jpg'}],thumb_hash:'same-non-cryptographic'}]})}
    case 'photos.get':{assert.ok([String(-G),'123'].includes(p.owner_id));assert.equal(p.album_id,'wall');assert.equal(p.count,'20');const owner=Number(p.owner_id);return Response.json({response:{count:3,items:[{id:51,owner_id:owner,date:now/1000,width:1200,height:800,access_key:'PRIVATE'},{id:52,owner_id:owner,date:now/1000-10000},{id:53,owner_id:321,date:now/1000}]}})}
    case 'photos.getWallUploadServer':assert.equal(p.group_id,String(G));return Response.json({response:{upload_url:'https://pu.vk.ru/upload?s=PRIVATE_UPLOAD'}});
    case 'photos.saveWallPhoto':assert.equal(p.group_id,String(G));assert.equal(p.server,'17');assert.equal(p.hash,'fixturehash');uploadSaved=true;writes.push({method});return Response.json({response:savedShape==='array'?[{owner_id:savedOwner,id:savedId}]:{items:[{owner_id:savedOwner,id:savedId}]}});
    case 'wall.post':
    case 'wall.edit':{
     assert.ok(rows.some(p=>p.state==='claimed'));assert.equal(p.owner_id,String(-G));writes.push({method,params:{...p,access_token:'REDACTED'}});
     if(ambiguous)throw Error(token);
     const id=method==='wall.post'?10:Number(p.post_id);if(method==='wall.post')assert.equal(p.from_group,'1');else assert.equal(p.from_group,undefined);
     const attachments=p.attachments?p.attachments.split(',').map(ref=>ref.startsWith('https://')?{type:'link',link:{url:ref}}:{...photoObject(Number(ref.split('_')[1])),photo:{...photoObject(Number(ref.split('_')[1])).photo,owner_id:Number(ref.slice(5).split('_')[0])}}):[];
     if(readbackWrong)attachments.pop();if(groupCopy)for(const a of attachments){if(a.type==='photo'){a.photo.owner_id=-G;a.photo.id=19;}}const next={...old,id,text:p.message,attachments};wall=wall.filter(x=>x.id!==id);wall.unshift(next);return Response.json({response:{post_id:id}});
    }
    default:assert.fail(method);
   }
  }
 };
 return {deps,calls,writes,get claims(){return claimCount},get photos(){return photoReceiptCount},get rows(){return rows},wall:()=>wall,actor:o=>actor=o};
}
const invoke=(f,b)=>handleUserOAuth(new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify(b)}),f.deps);
const prep=(f,{kind='create',targetPostId=null,baselineHash=null,text='Новая запись',photos=[]}={})=>invoke(f,{action:'manage_prepare',kind,targetPostId,baselineHash,text,photos});
const confirm=(f,q,photos=[])=>invoke(f,{action:'manage_confirm',confirm:true,intentId:q.intentId,manifestHash:q.manifestHash,photos});
async function list(f){const r=await invoke(f,{action:'manage_list',offset:0});assert.equal(r.status,200);return r.body.items}
test('management flag distinct from pinned pilot, exact owner, read-only post list and sanitized attachments',async()=>{
 const disabled=fixture({enabled:false});assert.equal((await invoke(disabled,{action:'manage_list',offset:0})).status,403);
 const f=fixture(),items=await list(f);assert.equal(items[0].editable,true);assert.equal(items[0].id,2);assert.equal(items[0].text,old.text);assert.equal(items[0].attachments[0].thumb,'https://sun9.userapi.com/p.jpg');assert.ok(!JSON.stringify(items).includes(token));assert.deepEqual(f.writes,[]);
 f.actor({status:200,owner:'99999999-9999-9999-9999-999999999999',session});assert.equal((await invoke(f,{action:'manage_list',offset:0})).status,403);
});
test('preview has no VK writes; exact photo hash, MIME, bytes; one managed post and verified photo receipt',async()=>{
 const f=fixture(),d=await prep(f,{photos:[photo]});assert.equal(d.status,200);assert.equal(d.body.post.state,'draft');assert.deepEqual(f.calls,[]);
 assert.equal((await confirm(f,d.body.post,[Buffer.from('bad').toString('base64')])).body.code,'photo_mismatch');assert.equal(f.claims,0);
 const r=await confirm(f,d.body.post,[b64]);assert.equal(r.body.post.state,'accepted');assert.equal(r.body.post.postId,10);assert.equal(r.body.post.verified,true);assert.equal(f.claims,1);assert.equal(f.photos,1);assert.deepEqual(f.writes.map(x=>x.method),['upload','photos.saveWallPhoto','wall.post']);
 assert.ok(!JSON.stringify(r).includes('PRIVATE_UPLOAD'));assert.ok(!JSON.stringify(r).includes(token));
 assert.equal((await confirm(f,d.body.post,[b64])).body.post.verified,true);assert.equal(f.writes.length,3);
});
test('edit text preserves exact original attachment refs, add photo preserves exact original text',async()=>{
 const f=fixture();let p=(await list(f))[0];let d=await prep(f,{kind:'edit',targetPostId:2,baselineHash:p.baseHash,text:'Новый текст'});
 let r=await confirm(f,d.body.post);assert.equal(r.body.post.verified,true);assert.equal(f.writes.at(-1).method,'wall.edit');assert.equal(f.writes.at(-1).params.attachments,'photo-235899081_5,https://streetstream.ru/');assert.equal(f.writes.at(-1).params.message,'Новый текст');
 p=(await list(f))[0];d=await prep(f,{kind:'edit',targetPostId:2,baselineHash:p.baseHash,text:null,photos:[photo]});
 r=await confirm(f,d.body.post,[b64]);assert.equal(r.body.post.verified,true);assert.equal(f.writes.at(-1).params.message,'Новый текст');assert.equal(f.writes.at(-1).params.attachments,'photo-235899081_5,https://streetstream.ru/,photo-235899081_9');
});
test('unsupported attachment and stale snapshot cannot silently drop media; no claim or write',async()=>{
 const f=fixture({unknownType:true});let p=(await list(f))[0];assert.equal(p.editable,false);assert.equal((await prep(f,{kind:'edit',targetPostId:2,baselineHash:p.baseHash,text:'новый'})).body.code,'post_changed');assert.equal(f.claims,0);
 const g=fixture();p=(await list(g))[0];const d=await prep(g,{kind:'edit',targetPostId:2,baselineHash:p.baseHash,text:'новый'});g.wall()[0].text='ручное изменение';assert.equal((await confirm(g,d.body.post)).body.code,'post_changed');assert.equal(g.claims,0);assert.deepEqual(g.writes,[]);
 const h=fixture({staleAfterUpload:true});p=(await list(h))[0];const x=await prep(h,{kind:'edit',targetPostId:2,baselineHash:p.baseHash,text:null,photos:[photo]});const r=await confirm(h,x.body.post,[b64]);assert.equal(r.body.post.state,'rejected');assert.equal(r.body.wallCalled,false);assert.equal(r.body.post.savedCount,1);assert.deepEqual(h.writes.map(w=>w.method),['upload','photos.saveWallPhoto']);
});
test('existing manual text duplicate, ambiguous write and unverified readback distinct; no repeats',async()=>{
 const f=fixture();const d=await prep(f,{text:old.text});assert.equal((await confirm(f,d.body.post)).body.code,'duplicate_post');assert.equal(f.claims,0);
 const g=fixture({ambiguous:true}),q=await prep(g);const r=await confirm(g,q.body.post);assert.equal(r.body.post.state,'unknown');assert.equal((await confirm(g,q.body.post)).body.post.state,'unknown');assert.equal(g.writes.filter(x=>x.method==='wall.post').length,1);
 const h=fixture({readbackWrong:true}),z=await prep(h,{photos:[photo]});assert.equal((await confirm(h,z.body.post,[b64])).body.post.verified,false);assert.equal(h.writes.filter(x=>x.method==='wall.post').length,1);
});

test('VK SDK string server is accepted; redirect is refused, precise diagnostic and read-only reconciliation',async()=>{
 const f=fixture({uploadServerString:true});let d=await prep(f,{photos:[photo]});let r=await confirm(f,d.body.post,[b64]);assert.equal(r.body.post.verified,true);
 const g=fixture({uploadRedirect:true});let p=(await list(g))[0];d=await prep(g,{kind:'edit',targetPostId:2,baselineHash:p.baseHash,text:null,photos:[photo]});r=await confirm(g,d.body.post,[b64]);assert.equal(r.body.wallCalled,false);assert.equal(r.body.diagnostic.reason,'redirect_refused');assert.equal(r.body.diagnostic.stage,'photo_upload');assert.equal(r.body.post.state,'unknown');assert.equal(r.body.post.savedCount,0);let k=await invoke(g,{action:'manage_diagnose'});assert.equal(k.body.diagnose.wallCallExcluded,true);assert.equal(k.body.diagnose.baselineUnchanged,true);assert.equal(k.body.diagnose.uploadReady,true);assert.equal(k.body.diagnose.hostClass,'vk.ru');assert.deepEqual(k.body.diagnose.savedPhotoCandidates.map(x=>[x.kind,x.candidates.map(y=>y.id)]),[['group',[51]],['oauth_owner',[51]]]);assert.ok(!JSON.stringify(k).includes('PRIVATE'));assert.equal(g.writes.length,1);assert.ok(!JSON.stringify(k).includes('PRIVATE_UPLOAD'));
});

test('recover preserves original unknown attempt, returns same manifest only, no write until fresh confirmation',async()=>{
 const f=fixture({uploadRedirect:true});const p=(await list(f))[0],d=await prep(f,{kind:'edit',targetPostId:2,baselineHash:p.baseHash,text:null,photos:[photo]});let r=await confirm(f,d.body.post,[b64]);const old=structuredClone(f.rows[0]);assert.equal(r.body.post.finished,true);
 let k=await invoke(f,{action:'manage_recover',confirm:false,intentId:old.intentId,manifestHash:old.manifestHash});assert.notEqual(k.status,200);
 f.wall()[0].text='Changed';k=await invoke(f,{action:'manage_recover',confirm:true,intentId:old.intentId,manifestHash:old.manifestHash});assert.equal(k.body.code,'post_changed');f.wall()[0].text=p.text;
 const b={action:'manage_recover',confirm:true,intentId:old.intentId,manifestHash:old.manifestHash};k=await invoke(f,b);assert.equal(k.body.post.state,'draft');assert.equal(k.body.post.retryOf,old.intentId);assert.equal(k.body.post.manifestHash,old.manifestHash);assert.deepEqual(f.rows[0],{...old,superseded:true});assert.equal(f.writes.length,1);assert.equal((await invoke(f,b)).status,409);
});

test('photo ownership uses actual VK photo owner, accepts exact verified user or group, never foreign',async()=>{
 for(const [owner,id] of [[123,9],['123','9'],[String(-G),'9']]){const f=fixture({savedOwner:owner,savedId:id});const d=await prep(f,{photos:[photo]});const r=await confirm(f,d.body.post,[b64]);assert.equal(r.body.post.verified,true);assert.equal(f.writes.at(-1).params.attachments,`photo${owner}_${id}`);}
 for(const [owner,id,shape,reason] of [[321,9,'array','saved_photo_owner_foreign'],[-123,9,'array','saved_photo_owner_foreign'],['00123',9,'array','saved_photo_owner_missing'],[123,null,'array','saved_photo_id_missing'],[123,9,'object','saved_photo_shape']]){const f=fixture({savedOwner:owner,savedId:id,savedShape:shape});const d=await prep(f,{photos:[photo]});const r=await confirm(f,d.body.post,[b64]);assert.equal(r.body.wallCalled,false);assert.equal(r.body.diagnostic.reason,reason);assert.equal(r.body.post.savedCount,0);assert.deepEqual(f.writes.map(x=>x.method),['upload','photos.saveWallPhoto']);}
});

test('accepted readback validates exact media identities independent of provider access key encoding; status reconciles read-only',async()=>{
 const f=fixture({savedOwner:123,readbackStringOwner:true,readbackAccessKey:'unrecognized/key=but-not-identity'});let d=await prep(f,{photos:[photo]});let r=await confirm(f,d.body.post,[b64]);assert.equal(r.body.post.verified,true);
 const g=fixture({readbackWrong:true});d=await prep(g,{photos:[photo]});r=await confirm(g,d.body.post,[b64]);assert.equal(r.body.post.verified,false);const before=g.writes.length;g.wall()[0].attachments=[photoObject(9)];r=await invoke(g,{action:'manage_status'});assert.equal(r.body.post.verified,true);assert.equal(g.writes.length,before);
 const h=fixture({readbackWrong:true,savedOwner:123});d=await prep(h,{photos:[photo]});r=await confirm(h,d.body.post,[b64]);h.wall()[0].attachments=[{type:'photo',photo:{owner_id:-321,id:9}}];r=await invoke(h,{action:'manage_status'});assert.equal(r.body.post.verified,false);
});

test('VK personal photo copied to group: verify exact provider image bytes only, not changed owner/id or matching thumb hash alone',async()=>{
 for(const opts of [{groupCopy:true,savedOwner:123},{groupCopy:true,savedOwner:123,copyBytesMatch:false},{groupCopy:true,savedOwner:123,metadataForeign:true}]){const f=fixture(opts),d=await prep(f,{photos:[photo]});const r=await confirm(f,d.body.post,[b64]);assert.equal(r.body.post.verified,!opts.metadataForeign&&opts.copyBytesMatch!==false);assert.equal(f.writes.filter(x=>x.method==='wall.post').length,1);}
});
