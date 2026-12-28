import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE).href);const db=new PGlite();
const a='10000000-0000-0000-0000-000000000001',b='10000000-0000-0000-0000-000000000002',c='10000000-0000-0000-0000-000000000003',lease='20000000-0000-0000-0000-000000000001';
const read=path=>fs.readFile(new URL(path,import.meta.url),'utf8'),one=async(q,args=[])=> (await db.query(q,args)).rows[0];
try {
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table public.items(id uuid primary key,article text,is_active boolean,item_type text);
 create table public.yandex_badge_fbs_control(campaign_id bigint,enabled boolean,sync_lease_id uuid,sync_lease_until timestamptz);
 create table public.yandex_badge_fbs_evidence(item_id uuid primary key,article text,warehouse_id bigint,remote_free integer,remote_status text,observed_at timestamptz,eligible boolean);
 insert into public.items values ('${a}','led-a',true,'resale_product'),('${b}','led-b',true,'resale_product'),('${c}','led-c',true,'resale_product');
 insert into public.yandex_badge_fbs_control values(143647382,true,'${lease}',now()+interval '4 min');
 insert into public.yandex_badge_fbs_evidence values('${a}','led-a',1745795,1,'PUBLISHED',now(),true),('${b}','led-b',1745795,0,'NO_STOCKS',now(),true),('${c}','led-c',1745795,0,'NO_STOCKS',now(),false);`);
 await db.exec(await read('../supabase/sql/yandex_evidence_scoped_update.rollback.sql'));
 await db.exec('revoke all on function public.yandex_badge_fbs_store_evidence(uuid,jsonb) from public,anon,authenticated;grant execute on function public.yandex_badge_fbs_store_evidence(uuid,jsonb) to service_role;');
 const fix=await read('../supabase/migrations/20261228194500_yandex_evidence_scoped_update.sql');
 assert.ok(fix.includes('set eligible=false where eligible is true;'));assert.ok(!fix.includes('set eligible=false;'));
 await db.exec(fix);
 assert.equal((await one("select has_function_privilege('authenticated','public.yandex_badge_fbs_store_evidence(uuid,jsonb)','EXECUTE') public_execute,has_function_privilege('service_role','public.yandex_badge_fbs_store_evidence(uuid,jsonb)','EXECUTE') service_execute")).public_execute,false);
 const ev=[{item_id:b,article:'led-b',warehouse_id:1745795,remote_free:3,remote_status:'PUBLISHED',eligible:true,observed_at:new Date().toISOString()}];
 assert.equal((await one('select public.yandex_badge_fbs_store_evidence($1,$2::jsonb) ok',[lease,JSON.stringify(ev)])).ok,true);
 assert.deepEqual((await db.query('select article,eligible,remote_free from yandex_badge_fbs_evidence order by article')).rows,[{article:'led-a',eligible:false,remote_free:1},{article:'led-b',eligible:true,remote_free:3},{article:'led-c',eligible:false,remote_free:0}]);
 let rejected=false;try{await one('select public.yandex_badge_fbs_store_evidence($1,$2::jsonb) ok',['20000000-0000-0000-0000-000000000002',JSON.stringify(ev)])}catch{rejected=true}assert.equal(rejected,true);
 assert.equal((await one('select eligible from yandex_badge_fbs_evidence where article=$1',['led-b'])).eligible,true);
 await db.exec(await read('../supabase/sql/yandex_evidence_scoped_update.rollback.sql'));
 assert.ok((await one("select pg_get_functiondef('public.yandex_badge_fbs_store_evidence(uuid,jsonb)'::regprocedure) def")).def.includes('set eligible=false;'));
 console.log('PASS exact live RPC change; invalidates only previously eligible evidence, writes fresh row, preserves other evidence, wrong lease rejected, original definition restored; no unqualified UPDATE');
}finally{await db.close()}
