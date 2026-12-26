import assert from 'node:assert/strict';import fs from 'node:fs';
const base=process.env.PGLITE_MODULE;
const {PGlite}=await import(base||'@electric-sql/pglite');
const {pgcrypto}=await import(base?new URL('./contrib/pgcrypto.js','file://'+base).href:'@electric-sql/pglite/contrib/pgcrypto');
const sql=f=>fs.readFileSync(new URL('../docs/website-support-dialog/'+f,import.meta.url),'utf8');
const make=async()=>{const db=new PGlite({extensions:{pgcrypto}});await db.waitReady;await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema extensions;create extension pgcrypto schema extensions;create schema vault;create table vault.decrypted_secrets(name text,decrypted_secret text);
 insert into vault.decrypted_secrets values('streetstream_website_test_feed_hmac',repeat('ab',32));revoke all on schema vault from public,anon,authenticated,service_role;`);return db;};
const source=await make(),erp=await make(),uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const q=(db,s,p=[])=>db.query(s,p),event='9007199254740993',other='9007199254741999';
try{
 await source.exec("create table public.support_messages(id bigint primary key,session_id uuid not null,sender text not null,body text not null,created_at timestamptz not null);alter table public.support_messages enable row level security;revoke all on public.support_messages from public,anon,authenticated;");
 await source.exec(sql('01-tatnet.DRAFT.sql'));
 for(let i=-25;i<=25;i++){await q(source,"insert into public.support_messages values($1::bigint,$2,$3,$4,now())",[(BigInt(event)+BigInt(i*2)).toString(),uid(11),i%2===0?'visitor':'staff','message '+i]);if(i!==0)await q(source,"insert into public.support_messages values($1::bigint,$2,'visitor','FOREIGN SESSION',now())",[(BigInt(event)+BigInt(i*2+1)).toString(),uid(12)]);}
 await q(source,"insert into public.support_messages values($1::bigint,$2,'visitor','FOREIGN SESSION',now())",[other,uid(12)]);
 await erp.exec(`create table public.employees(auth_user_id uuid,app_role text,is_active boolean);create table public.user_profiles(id uuid primary key,role_code text,is_active boolean);create table public.erp_support_events(id text primary key);`);
 for(let i=1;i<=3;i++){await q(erp,"insert into public.employees values($1,'admin',true)",[uid(i)]);await q(erp,"insert into public.user_profiles values($1,'admin',true)",[uid(i)])}
 await q(erp,'insert into public.erp_support_events values($1),($2),($3)',[event,other,(BigInt(event)+2n).toString()]);
 await erp.exec(sql('02-erp.DRAFT.sql'));
 const sign=async(actor=uid(1),id=event)=>(await q(erp,'select public.erp_support_dialog_sign($1,$2) as r',[actor,id])).rows[0].r;
 const get=body=>q(source,'select public.read_website_support_dialog($1,$2,$3,$4) as r',[body.p_event,body.p_timestamp,body.p_nonce,body.p_signature]);
 await erp.exec('set role service_role');await assert.rejects(sign,/dialog_forbidden/);
 await erp.exec('reset role');await q(erp,'insert into public.erp_support_dialog_owner values(true,$1,true)',[uid(1)]);await erp.exec('set role service_role');
 await assert.rejects(()=>sign(uid(2)),/dialog_forbidden/);await assert.rejects(()=>sign(uid(3)),/dialog_forbidden/);await assert.rejects(()=>sign(uid(1),'42'),/dialog_forbidden/);
 const signed=await sign();assert.deepEqual(Object.keys(signed).sort(),['p_event','p_nonce','p_signature','p_timestamp']);
 await source.exec('set role anon');await assert.rejects(()=>get(signed),/dialog_forbidden/);
 await source.exec('reset role;update public.erp_support_dialog_gate set enabled=true;set role anon');
 await assert.rejects(()=>get({...signed,p_event:other}),/dialog_forbidden/);
 await assert.rejects(()=>get({...signed,p_signature:'00'.repeat(32)}),/dialog_forbidden/);
 await assert.rejects(()=>get({...signed,p_timestamp:signed.p_timestamp-120}),/dialog_forbidden/);
 await assert.rejects(()=>get({...signed,p_nonce:uid(99)}),/dialog_forbidden/);
 await assert.rejects(()=>q(source,'select * from public.support_messages'),/permission denied/);
 await assert.rejects(()=>q(source,'select * from vault.decrypted_secrets'),/permission denied/);
 const r=(await get(signed)).rows[0].r;
 assert.equal(r.eventId,event);assert.equal(r.messages.length,41);assert.ok(r.hasEarlier&&r.hasLater);
 assert.equal(r.messages[20].id,event);assert.equal(r.messages[20].body,'message 0');assert.ok(!JSON.stringify(r).includes('FOREIGN SESSION'));assert.ok(!JSON.stringify(r).includes('session_id'));
 await assert.rejects(()=>get(signed),/dialog_forbidden/);
 // A staff row is not a valid deep-link even if wrongly represented in metadata.
 await erp.exec('reset role');await q(erp,'insert into public.erp_support_events values($1)',[(BigInt(event)+2n).toString()]).catch(()=>{});await erp.exec('set role service_role');
 const staff=(await get(await sign(uid(1),(BigInt(event)+2n).toString()))).rows[0].r;assert.deepEqual(staff,{ok:false,code:'event_not_found'});
 await erp.exec('reset role;set role authenticated');await assert.rejects(sign,/permission denied/);
 await erp.exec('reset role;set role anon');await assert.rejects(sign,/permission denied/);
 await erp.exec('reset role');await q(erp,"update public.user_profiles set is_active=false where id=$1",[uid(1)]);await erp.exec('set role service_role');await assert.rejects(sign,/dialog_forbidden/);
 await erp.exec('reset role');await q(erp,"update public.user_profiles set is_active=true where id=$1",[uid(1)]);await erp.exec('set role service_role');
 const revoke=await sign();await source.exec('reset role;update public.erp_support_dialog_gate set enabled=false;set role anon');await assert.rejects(()=>get(revoke),/dialog_forbidden/);
 console.log('PASS PostgreSQL pgcrypto fixtures: owner only; cross-event, bad signature, stale, wrong nonce, replay denied; 20+selected+20 same conversation, exact BIGINT, foreign session excluded; gate and owner revocation');
}finally{await source.close();await erp.close()}
