// Offline PostgreSQL fixture; no live credentials or databases.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const sql=f=>fs.readFileSync(new URL('../supabase/migrations/'+f,import.meta.url),'utf8');
const db=new PGlite();await db.waitReady;
const exec=s=>db.exec(s),q=(s,p=[])=>db.query(s,p),row=async(s,p=[])=> (await q(s,p)).rows[0]?.result;
const oid='11111111-1111-1111-1111-111111111111',other='22222222-2222-2222-2222-222222222222',session='a'.repeat(64),wrongSession='b'.repeat(64);
const oldAccess='vk1.a.'+'A'.repeat(50),oldRefresh='refresh_'+'B'.repeat(50),newAccess='vk1.a.'+'C'.repeat(50),newRefresh='refresh_'+'D'.repeat(50),device='device-1';
const token=(over={})=>({accessToken:oldAccess,refreshToken:oldRefresh,deviceId:device,userId:123,scope:'wall photos groups',expiresAt:new Date(Date.now()+3600000).toISOString(),settingsRead:'supported',...over});
const next=(over={})=>token({accessToken:newAccess,refreshToken:newRefresh,...over});
const status=owner=>row('select public.vk_user_oauth_status($1) result',[owner]);
const claim=(owner,ss,g,key)=>row('select public.vk_user_oauth_refresh_claim($1,$2,$3,$4) result',[owner,ss,g,key]);
const stage=(owner,ss,g,key,attempt,t)=>row('select public.vk_user_oauth_refresh_stage($1,$2,$3,$4,$5,$6::jsonb,270340) result',[owner,ss,g,key,attempt,JSON.stringify(t)]);
const fail=(owner,ss,g,key,a)=>row('select public.vk_user_oauth_refresh_fail($1,$2,$3,$4,$5) result',[owner,ss,g,key,a]);
const access=(owner,g,key)=>row('select public.vk_user_oauth_access_for_probe($1,$2,$3) result',[owner,g,key]);
let n=0;
async function login(owner,g,t=token()){
 const state=(++n).toString(16).padStart(64,'0');
 await q('select public.vk_user_oauth_begin($1,$2,$3,$4,$5)',[owner,session,g,state,'A'.repeat(43)]);
 await q('select public.vk_user_oauth_claim($1,$2,$3,$4)',[owner,session,g,state]);
 return row('select public.vk_user_oauth_stage($1,$2,$3,$4,$5::jsonb,270340) result',[owner,session,g,state,JSON.stringify(t)]);
}
async function nearExpiry(key){await exec('reset role');await q("update public.vk_user_oauth_key_versions set expires_at=now()+interval '60 seconds' where id=$1",[key]);await exec('set role service_role')}
async function oldClaim(key){await exec('reset role');await q("update public.vk_user_oauth_refresh_claims set claimed_at=now()-interval '3 minutes' where key_id=$1",[key]);await exec('set role service_role')}
try{
 await exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema vault;create table vault.secrets(id uuid primary key default gen_random_uuid(),secret text not null,name text,description text);
 create view vault.decrypted_secrets as select id,secret decrypted_secret from vault.secrets;
 create function vault.create_secret(secret text,name text,description text) returns uuid language sql as $$insert into vault.secrets(secret,name,description) values($1,$2,$3) returning id$$;
 create table public.employees(auth_user_id uuid,app_role text,is_active boolean);
 insert into public.employees values('${oid}','admin',true),('${other}','admin',true);`);
 for(const f of ['20261230152000_vk_community_vault.sql','20261230174500_vk_user_oauth_candidate.sql','20261230182000_vk_user_oauth_settings_capability.sql','20261230183000_vk_user_oauth_publishing_probe.sql','20270102100000_vk_user_oauth_refresh.sql'])await exec(sql(f));
 await exec('set role service_role');
 let g=(await row("select public.vk_community_stage($1,235899081,'streetstream13','СТРИТСТРИМ',134623237,null) result",['G'.repeat(40)])).id;
 const first=await login(oid,g);let key=first.id;
 assert.equal((await status(oid)).refresh_state,'available');
 assert.equal((await claim(oid,session,g,key)).state,'not_due');
 const early=process.env.VK_EARLY_REFRESH_MIGRATION==='1';
 if(early){await exec('reset role');await exec(sql('20270102120000_vk_user_oauth_early_refresh.sql'));await exec('set role service_role')}
 assert.deepEqual(await access(oid,g,key),{accessToken:oldAccess,userId:123});
 await assert.rejects(()=>claim(other,session,g,key),/connection changed/);
 if(!early)await nearExpiry(key);
 const pair=await Promise.all([claim(oid,session,g,key),claim(oid,wrongSession,g,key)]);
 assert.equal(pair.filter(x=>x.state==='claimed').length,1);assert.equal(pair.filter(x=>x.state==='pending').length,1);
 const ss=pair[0].state==='claimed'?session:wrongSession,c=pair.find(x=>x.state==='claimed');
 assert.equal(c.refreshToken,oldRefresh);assert.equal(c.deviceId,device);
 assert.equal((await status(oid)).refresh_state,'pending');assert.equal(await access(oid,g,key),null);
 assert.ok(!JSON.stringify(await status(oid)).includes(oldRefresh));
 await assert.rejects(()=>q('select public.vk_user_oauth_begin($1,$2,$3,$4,$5)',[oid,session,g,'f'.repeat(64),'B'.repeat(43)]),/connection changed/);
 await assert.rejects(()=>stage(oid,ss===session?wrongSession:session,g,key,c.attemptId,next()),/connection changed/);
 await assert.rejects(()=>stage(other,ss,g,key,c.attemptId,next()),/connection changed/);
 await assert.rejects(()=>stage(oid,ss,g,key,c.attemptId,next({userId:999})),/connection changed/);
 await assert.rejects(()=>stage(oid,ss,g,key,c.attemptId,next({refreshToken:oldRefresh})),/invalid credential/);
 const saved=await stage(oid,ss,g,key,c.attemptId,next());
 assert.notEqual(saved.id,key);assert.equal(saved.refresh_state,'available');assert.equal(await access(oid,g,key),null);
 assert.deepEqual(await access(oid,g,saved.id),{accessToken:newAccess,userId:123});
 assert.ok(!JSON.stringify(saved).includes(newRefresh));
 await assert.rejects(()=>stage(oid,ss,g,key,c.attemptId,next()),/connection changed/);
 await assert.rejects(()=>claim(oid,ss,g,key),/connection changed/);
 await exec('reset role');
 assert.equal((await q("select count(*)::int n from public.vk_user_oauth_key_versions where owner_id=$1 and state='verified'",[oid])).rows[0].n,1);
 assert.equal((await q("select state from public.vk_user_oauth_refresh_claims where key_id=$1",[key])).rows[0].state,'completed');
 await exec('set role service_role');key=saved.id;await nearExpiry(key);
 const c2=await claim(oid,session,g,key);assert.equal(c2.state,'claimed');await fail(oid,session,g,key,c2.attemptId);
 assert.equal((await claim(oid,session,g,key)).state,'reauth_required');assert.equal((await status(oid)).refresh_state,'reauth_required');assert.equal(await access(oid,g,key),null);
 await assert.rejects(()=>stage(oid,session,g,key,c2.attemptId,token()),/connection changed/);
 const fresh=await login(oid,g);assert.equal((await status(oid)).refresh_state,'available');key=fresh.id;
 await nearExpiry(key);const c3=await claim(oid,session,g,key);await oldClaim(key);
 assert.equal((await claim(oid,session,g,key)).state,'reauth_required');assert.equal((await status(oid)).refresh_state,'reauth_required');
 await assert.rejects(()=>stage(oid,session,g,key,c3.attemptId,next()),/connection changed/);
 const last=await login(oid,g);key=last.id;await nearExpiry(key);
 // Manual OAuth and a claim cannot run simultaneously.
 await q('select public.vk_user_oauth_begin($1,$2,$3,$4,$5)',[oid,session,g,'e'.repeat(64),'C'.repeat(43)]);
 assert.equal((await claim(oid,session,g,key)).state,'pending');
 await q('select public.vk_user_oauth_cancel($1,$2,$3,$4)',[oid,session,g,'e'.repeat(64)]);
 const c4=await claim(oid,session,g,key);assert.equal(c4.state,'claimed');
 const group2=await row("select public.vk_community_stage($1,235899081,'streetstream13','СТРИТСТРИМ',134623237,$2) result",['H'.repeat(40),g]);
 await assert.rejects(()=>stage(oid,session,g,key,c4.attemptId,next()),/connection changed/);
 assert.equal(await status(oid),null);assert.equal(await access(oid,g,key),null);
 g=group2.id;const groupCurrent=await login(oid,g);key=groupCurrent.id;await nearExpiry(key);
 await exec('reset role');await q('update public.employees set is_active=false where auth_user_id=$1',[oid]);await exec('set role service_role');
 await assert.rejects(()=>claim(oid,session,g,key),/not authorized/);
 await exec('reset role');
 for(const role of ['anon','authenticated','service_role']){
   await exec('set role '+role);
   await assert.rejects(()=>q('select * from public.vk_user_oauth_refresh_claims'),/permission denied/);
   if(role!=='service_role'){
    await assert.rejects(()=>claim(oid,session,g,key),/permission denied/);
    await assert.rejects(()=>stage(oid,session,g,key,c4.attemptId,next()),/permission denied/);
    await assert.rejects(()=>status(oid),/permission denied/);
   }
   await exec('reset role');
 }
 console.log('PASS: PostgreSQL isolated fixture; one claim, no replays, atomic rotation, owner/session/admin/group checks, manual login interlock, stale timeout, failed-claim recovery, no status secrets, role ACL.');
}finally{await db.close()}
