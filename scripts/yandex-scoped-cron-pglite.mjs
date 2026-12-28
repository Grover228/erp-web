import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const req=createRequire(import.meta.url);
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE||req.resolve('@electric-sql/pglite')).href);
const db=new PGlite();
const load=p=>fs.readFile(new URL(p,import.meta.url),'utf8');
const one=async q=>(await db.query(q)).rows[0];
try{
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create schema vault; create table vault.secrets(name text primary key,secret text); create view vault.decrypted_secrets as select name,secret as decrypted_secret from vault.secrets;
 create function vault.create_secret(p_secret text,p_name text,p_description text) returns uuid language plpgsql as $$begin insert into vault.secrets values(p_name,p_secret);return gen_random_uuid();end$$;
 create table public.yandex_badge_fbs_control(campaign_id bigint,exchange_mode text,enabled boolean,tax_regime text,tax_confirmed_at timestamptz,cutover_at timestamptz,warehouse_id bigint,publish_enabled boolean);
 insert into public.yandex_badge_fbs_control values(143647382,'exclusive_pool',false,null,null,null,1745795,false);
 create schema cron; create table cron.job(jobname text,active boolean,expression text,command text);
 create function cron.schedule(jobname text,expression text,command text) returns bigint language plpgsql as $$begin insert into cron.job values(jobname,true,expression,command);return 1;end$$;
 grant usage on schema vault to service_role;grant select on vault.decrypted_secrets,public.yandex_badge_fbs_control to service_role;`);
 await db.exec(await load('../supabase/migrations/20261228190000_yandex_scoped_cron_auth.sql'));
 assert.equal((await one("select count(*)::int n from vault.secrets where name='yandex_badge_fbs_cron_service_token' and length(secret)=64")).n,1);
 assert.equal((await one("select has_function_privilege('authenticated','public.yandex_badge_cron_authorized(text)','execute') ok")).ok,false);
 // Disposable synthetic test credential only.
 await db.exec("update vault.secrets set secret=repeat('a',64)");
 assert.equal((await one("select public.yandex_badge_cron_authorized(repeat('a',64)) ok")).ok,false);
 await db.exec("update public.yandex_badge_fbs_control set exchange_mode='shared_primary',enabled=true,tax_regime='USN',tax_confirmed_at=now(),cutover_at=now()");
 assert.equal((await one("select public.yandex_badge_cron_authorized(repeat('a',64)) ok")).ok,true);
 assert.equal((await one("select public.yandex_badge_cron_authorized(repeat('b',64)) ok")).ok,false);
 assert.equal((await one("select public.yandex_badge_cron_authorized('bad') ok")).ok,false);
 await db.exec(await load('../supabase/sql/yandex_shared_primary_schedule.candidate.sql'));
 const row=await one("select expression,command like '%X-Yandex-Cron-Token%' as token_header,command not like '%" + "a".repeat(64) + "%' as no_literal from cron.job");
 assert.equal(row.expression,'1-56/5 * * * *');assert.equal(row.token_header,true);assert.equal(row.no_literal,true);
 let blocked=false;try{await db.exec(await load('../supabase/sql/yandex_scoped_cron_auth.rollback.sql'))}catch{blocked=true;await db.exec('rollback')}
 assert.equal(blocked,true);
 await db.exec("update cron.job set active=false where jobname='yandex-badge-fbs-shared-5min'");
 await db.exec(await load('../supabase/sql/yandex_scoped_cron_auth.rollback.sql'));
 assert.equal((await one("select public.yandex_badge_cron_authorized(repeat('a',64)) ok")).ok,false);
 assert.equal((await one("select count(*)::int n from vault.secrets")).n,1);
 console.log('PASS dedicated Vault credential, role restrictions, disabled/wrong mode, exact 5-minute cron, no credential literal, rollback refuses active job, revokes paused token path');
}finally{await db.close()}
