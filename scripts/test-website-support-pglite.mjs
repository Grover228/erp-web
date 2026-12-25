// Separate in-memory PostgreSQL fixtures; never connect to live database.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const sql=f=>fs.readFileSync(new URL('../docs/website-support-push/'+f,import.meta.url),'utf8');
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const did=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const db=new PGlite();await db.waitReady;
const q=(statement,params=[])=>db.query(statement,params);
const exec=s=>db.exec(s);
const deny=(s,p=[])=>assert.rejects(()=>q(s,p),/permission denied|admin_required/);
try {
 // Disjoint fixture with schema matching actual TatNet; all body/token strings synthetic.
 await exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table public.support_messages(id bigint primary key,session_id uuid not null,sender text check(sender in ('visitor','staff')),body text,created_at timestamptz);
 alter table public.support_messages enable row level security;
 revoke all on public.support_messages from public,anon,authenticated;
 grant select,insert on public.support_messages to service_role;`);
 await exec(sql('tatnet-schema.DRAFT.sql'));
 const snap=async()=> (await q('select public.erp_support_event_snapshot() as result')).rows[0].result;
 await exec('set role service_role');
 assert.deepEqual((await snap()).events,[]);
 await q("insert into public.support_messages values(9007199254740993,$1,'visitor','PRIVATE SYNTHETIC',now()-interval '10 seconds'),(9007199254740994,$1,'visitor','PRIVATE SYNTHETIC',now()-interval '5 seconds'),(9007199254740995,$2,'visitor','PRIVATE SYNTHETIC',now()-interval '3 seconds')",[uid(10),uid(11)]);
 const first=await snap();
 assert.equal(first.events.length,3);assert.equal(first.events.filter(e=>e.waiting).length,2);assert.equal(first.events[0].id,'9007199254740993');assert.ok(!JSON.stringify(first).includes('PRIVATE'));
 await q("insert into public.support_messages values(9007199254740996,$1,'staff','PRIVATE STAFF',now()-interval '1 second')",[uid(10)]);
 const answered=await snap();assert.equal(answered.events.length,3);assert.equal(answered.events.filter(e=>e.waiting).length,1);assert.ok(!JSON.stringify(answered).includes('STAFF'));
 await exec('reset role;set role anon');await deny('select public.erp_support_event_snapshot()');await deny('select body from public.support_messages');
 await exec('reset role;set role authenticated');await deny('select public.erp_support_event_snapshot()');await deny('select body from public.support_messages');await exec('reset role');
 // ERP role skeleton faithful to active admin and subscriptions.
 await exec(`create schema auth;create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
 create table public.employees(auth_user_id uuid,app_role text,is_active boolean);create table public.user_profiles(id uuid primary key,role_code text,is_active boolean);
 create table public.erp_push_subscriptions(id uuid primary key,user_id uuid,endpoint text,p256dh text,auth text,enabled boolean);
 create function public.erp_is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from public.user_profiles p where p.id=auth.uid() and role_code='admin' and is_active)$$;
 grant select on public.employees,public.user_profiles,public.erp_push_subscriptions to service_role;`);
 for(const [n,er,ea,pr,pa] of [[1,'admin',true,'admin',true],[2,'admin',false,'admin',true],[3,'manager',true,'admin',true],[4,'admin',true,'manager',true],[5,'admin',true,'admin',true],[6,'admin',true,'admin',true]]){
  await q('insert into public.user_profiles values($1,$2,$3)',[uid(n),pr,pa]);
  await q('insert into public.employees values($1,$2,$3)',[uid(n),er,ea]);
 }
 await q("insert into public.employees values($1,'admin',true)",[uid(6)]);
 for(const [n,u,enabled] of [[1,1,true],[2,1,true],[3,2,true],[4,3,true],[5,4,true],[6,5,false],[7,6,true]]){
  await q("insert into public.erp_push_subscriptions values($1,$2,'https://fake.invalid','fixture','fixture',$3)",[did(n),uid(u),enabled]);
 }
 await exec(sql('erp-schema.DRAFT.sql'));
 const ingest=s=>q('select public.erp_support_ingest_snapshot($1::jsonb) as result',[JSON.stringify(s)]);
 const clock=Date.now();const obs=n=>new Date(clock+n*100).toISOString();
 const e=(id,waiting=true)=>({id,at:new Date(clock-60000).toISOString(),waiting});
 await exec('set role service_role');
 assert.equal((await ingest({observedAt:obs(0),events:[e('9007199254740993')]})).rows[0].result.baseline,true);
 assert.equal((await q('select count(*)::int n from public.erp_support_push_outbox')).rows[0].n,0);
 // Late lower ID, exactly one claim per enabled and independently verified admin device.
 const newer={observedAt:obs(1),events:[e('9007199254740993',false),e('44')]};
 await ingest(newer);await ingest(newer);
 assert.equal((await q('select count(*)::int n from public.erp_support_push_outbox')).rows[0].n,2);
 assert.deepEqual((await q('select subscription_id::text as id from public.erp_support_push_outbox order by id')).rows.map(r=>r.id),[did(1),did(2)]);
 // Stale and incomplete feeds cannot clear badge, duplicate malformed event rejected.
 await assert.rejects(()=>ingest({observedAt:obs(2),events:[e('44')]}),/incomplete_feed/);
 await assert.rejects(()=>ingest({observedAt:obs(2),events:[e('44'),e('44'),e('9007199254740993',false)]}),/invalid_event/);
 await ingest({observedAt:obs(0),events:[e('9007199254740993')]});
 // Same event cannot be reclaimed after ambiguity; sequential competing SQL claims, actual DB unique enforced.
 const claims=await Promise.all([q('select * from public.erp_support_claim_next(100)'),q('select * from public.erp_support_claim_next(100)')]);
 assert.equal(claims.flatMap(r=>r.rows).length,2);assert.equal((await q('select * from public.erp_support_claim_next(100)')).rows.length,0);
 assert.equal((await q('select * from public.erp_support_authorized_device($1,$2)',[did(1),uid(1)])).rows.length,1);
 await exec('reset role');
 await q('update public.erp_push_subscriptions set enabled=false where id=$1',[did(1)]);
 await exec('set role service_role');
 assert.equal((await q('select * from public.erp_support_authorized_device($1,$2)',[did(1),uid(1)])).rows.length,0);
 await exec('reset role;set role authenticated');
 await q("select set_config('request.jwt.claim.sub',$1,false)",[uid(1)]);
 const summary=(await q('select public.erp_support_read_summary() as s')).rows[0].s;
 assert.equal(summary.waitingDialogs,1);assert.equal(summary.events.find(e=>e.id==='44').waiting,true);
 await deny('select * from public.erp_support_push_outbox');await deny('select * from public.erp_support_events');await deny('select public.erp_support_claim_next(100)');
 for(const n of [2,3,4,6]){await q("select set_config('request.jwt.claim.sub',$1,false)",[uid(n)]);await deny('select public.erp_support_read_summary()');}
 await exec('reset role;set role anon');await deny('select public.erp_support_read_summary()');
 await exec('reset role');await q("update public.erp_support_feed_state set observed_at=now()-interval '6 minutes'");
 await exec('set role authenticated');await q("select set_config('request.jwt.claim.sub',$1,false)",[uid(1)]);
 assert.equal((await q('select public.erp_support_read_summary() as s')).rows[0].s.ok,false);
 console.log('PASS: PostgreSQL offline source SQL + ERP SQL, roles, exact IDs, no PII, baseline, late ID, stale/incomplete/duplicate rejection, unique claims, revocation, unknown stale state');
}finally {await db.close()}
