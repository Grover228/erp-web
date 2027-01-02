// Offline PostgreSQL fixture, synthetic credentials; zero actual VK or Supabase requests.
import assert from 'node:assert/strict';import fs from 'node:fs';import {createHash} from 'node:crypto';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();await db.waitReady;
const exec=s=>db.exec(s),q=(s,p=[])=>db.query(s,p),row=async(s,p=[])=> (await q(s,p)).rows[0]?.result;
const oid='11111111-1111-1111-1111-111111111111',other='22222222-2222-2222-2222-222222222222',session='a'.repeat(64),wrong='b'.repeat(64);
const digest=s=>createHash('sha256').update(s).digest('hex');
const text='Синтетический первый тест.',text2='Синтетический второй тест.',text3='Синтетический третий тест.';
const st=(owner,intent=null)=>row('select public.vk_text_post_status($1,$2) result',[owner,intent]);
const draft=(owner,sess,g,msg,h=digest(msg))=>row('select public.vk_text_post_prepare($1,$2,$3,$4,$5) result',[owner,sess,g,msg,h]);
const claim=(owner,sess,g,key,p)=>row('select public.vk_text_post_claim($1,$2,$3,$4,$5,$6) result',[owner,sess,g,key,p.intentId,p.messageHash]);
const finish=(owner,sess,g,key,p,state,id=null,code=null)=>row('select public.vk_text_post_finish($1,$2,$3,$4,$5,$6,$7,$8) result',[owner,sess,g,key,p.intentId,state,id,code]);
const verify=(owner,sess,g,key,p,id)=>row('select public.vk_text_post_verified($1,$2,$3,$4,$5,$6) result',[owner,sess,g,key,p.intentId,id]);
try{
 await exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema vault;create table vault.secrets(id uuid primary key default gen_random_uuid(),secret text not null,name text,description text);create view vault.decrypted_secrets as select id,secret decrypted_secret from vault.secrets;create function vault.create_secret(secret text,name text,description text) returns uuid language sql as $$insert into vault.secrets(secret,name,description) values($1,$2,$3) returning id$$;create table public.employees(auth_user_id uuid,app_role text,is_active boolean);insert into public.employees values('${oid}','admin',true),('${other}','admin',true);`);
 const sql=f=>fs.readFileSync(new URL('../supabase/migrations/'+f,import.meta.url),'utf8');
 for(const f of ['20261230152000_vk_community_vault.sql','20261230174500_vk_user_oauth_candidate.sql','20261230182000_vk_user_oauth_settings_capability.sql','20261230183000_vk_user_oauth_publishing_probe.sql','20270102100000_vk_user_oauth_refresh.sql','20270102110000_vk_text_post_pilot.sql'])await exec(sql(f));
 await exec('set role service_role');
 const g=(await row("select public.vk_community_stage($1,235899081,'streetstream13','СТРИТСТРИМ',134623237,null) result",['G'.repeat(40)])).id;
 const token={accessToken:'A'.repeat(50),refreshToken:'B'.repeat(50),deviceId:'fixture-device',userId:123,scope:'wall photos groups',expiresAt:new Date(Date.now()+3600000).toISOString(),settingsRead:'supported'};
 for(const [owner,s] of [[oid,'c'.repeat(64)],[other,'d'.repeat(64)]]){await q('select public.vk_user_oauth_begin($1,$2,$3,$4,$5)',[owner,session,g,s,'A'.repeat(43)]);await q('select public.vk_user_oauth_claim($1,$2,$3,$4)',[owner,session,g,s]);await q('select public.vk_user_oauth_stage($1,$2,$3,$4,$5::jsonb,270340)',[owner,session,g,s,JSON.stringify(token)])}
 // begin supersedes other attempts only per same owner. Current ids differ.
 const key=(await row('select public.vk_user_oauth_status($1) result',[oid])).id,otherKey=(await row('select public.vk_user_oauth_status($1) result',[other])).id;
 assert.equal(await st(oid),null);
 await assert.rejects(()=>draft(oid,session,g,text,'e'.repeat(64)),/invalid draft/);
 await assert.rejects(()=>draft(oid,session,g,'bad\rtext'),/invalid draft/);
 let p=await draft(oid,session,g,text);assert.equal(p.state,'draft');assert.equal(p.message,text);assert.equal(p.messageHash,digest(text));assert.equal(await st(other),null);
 await assert.rejects(()=>draft(other,session,g,text),/not authorized/);
 const p0=p;p=await draft(oid,session,g,text);assert.notEqual(p0.intentId,p.intentId);await assert.rejects(()=>claim(oid,session,g,key,p0),/connection changed/);
 await assert.rejects(()=>claim(oid,wrong,g,key,p),/connection changed/);await assert.rejects(()=>claim(oid,session,g,otherKey,p),/connection changed/);
 const both=await Promise.all([claim(oid,session,g,key,p),claim(oid,session,g,key,p)]);assert.equal(both.filter(r=>r.claimed).length,1);assert.equal(both.filter(r=>!r.claimed).length,1);
 const next=await draft(oid,session,g,text2);await assert.rejects(()=>claim(oid,session,g,key,next),/connection changed/);
 const done=await finish(oid,session,g,key,p,'accepted',909);assert.equal(done.state,'accepted');assert.equal(done.postId,909);assert.equal(done.verified,false);
 await assert.rejects(()=>finish(oid,session,g,key,p,'accepted',910),/connection changed/);await assert.rejects(()=>verify(oid,session,g,key,p,910),/connection changed/);
 assert.equal((await verify(oid,session,g,key,p,909)).verified,true);assert.equal((await draft(oid,session,g,text)).intentId,p.intentId);assert.equal((await claim(oid,session,g,key,p)).claimed,false);
 assert.equal((await claim(oid,session,g,key,next)).claimed,true);assert.equal((await finish(oid,session,g,key,next,'unknown')).state,'unknown');
 const n=await draft(oid,session,g,text3);await assert.rejects(()=>claim(oid,session,g,key,n),/connection changed/);assert.equal((await claim(oid,session,g,key,next)).claimed,false);
 await exec('reset role');assert.equal((await q("select count(*)::int n from public.vk_text_post_pilot")).rows[0].n,3);
 for(const r of ['anon','authenticated','service_role']){await exec('set role '+r);await assert.rejects(()=>q('select * from public.vk_text_post_pilot'),/permission denied/);if(r!=='service_role'){await assert.rejects(()=>draft(oid,session,g,'new'),/permission denied/);await assert.rejects(()=>st(oid),/permission denied/);await assert.rejects(()=>claim(oid,session,g,key,n),/permission denied/)}await exec('reset role')}
 await q('update public.employees set is_active=false where auth_user_id=$1',[oid]);
 await exec('set role service_role');await assert.rejects(()=>draft(oid,session,g,'another'),/not authorized/);
 console.log('PASS: additive PostgreSQL queue; exact SHA, owner/session/group/key, superseded preview, unique draft hash, one durable claim, distinct post, readback receipt, unknown blocks later writes, role ACL.');
}finally{await db.close()}
