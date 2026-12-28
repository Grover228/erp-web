import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';
const req=createRequire(import.meta.url),{PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE||req.resolve('@electric-sql/pglite')).href),db=new PGlite();
const one=async q=>(await db.query(q)).rows[0],load=p=>fs.readFile(new URL(p,import.meta.url),'utf8');
try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table public.yandex_badge_fbs_control(campaign_id bigint,enabled boolean,publish_enabled boolean,exchange_mode text,sync_lease_id uuid,tax_regime text,tax_confirmed_at timestamptz,cutover_at timestamptz,warehouse_id bigint);
 insert into public.yandex_badge_fbs_control values(143647382,false,false,'exclusive_pool',null,null,null,null,null);
 create function public.yandex_badge_fbs_lock() returns void language sql as $$select pg_advisory_xact_lock(9876)$$;
 create function public.yandex_badge_shared_prepare(p_rows jsonb,p_observed_at timestamptz) returns boolean language plpgsql as $$begin if (p_rows->0->>'fail')='yes' then raise exception 'fixture failure';end if; if not exists(select from public.yandex_badge_fbs_control where tax_regime='USN' and not enabled and not publish_enabled and warehouse_id=1745795) then return false;end if;update public.yandex_badge_fbs_control set exchange_mode='shared_primary';return true;end$$;`);
 await db.exec(await load('../supabase/migrations/20261228190100_yandex_shared_prepare_confirmed.sql'));
 assert.equal((await one("select has_function_privilege('authenticated','public.yandex_badge_shared_prepare_confirmed(jsonb,timestamptz)','execute') ok")).ok,false);
 let fail=false;try{await db.query("select yandex_badge_shared_prepare_confirmed((select jsonb_agg(jsonb_build_object('fail','yes')) from generate_series(1,38)),now())")}catch{fail=true}assert.equal(fail,true);
 assert.equal((await one("select tax_regime is null and cutover_at is null ok from yandex_badge_fbs_control")).ok,true);
 const r=await one("select yandex_badge_shared_prepare_confirmed((select jsonb_agg(jsonb_build_object('x',i)) from generate_series(1,38) i),now()) ok");assert.equal(r.ok,true);
 const c=await one("select tax_regime='USN' and not enabled and not publish_enabled and exchange_mode='shared_primary' ok from yandex_badge_fbs_control");assert.equal(c.ok,true);
 fail=false;try{await db.query("select yandex_badge_shared_prepare_confirmed((select jsonb_agg(jsonb_build_object('x',i)) from generate_series(1,38) i),now())")}catch{fail=true}assert.equal(fail,true);
 console.log('PASS real SQL wrapper: owner-confirmed regime record atomic with adoption, failed prepare rolls back, one-time only, execution/publish flags untouched, public denied');
}finally{await db.close()}
