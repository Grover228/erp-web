/*
 * Offline PostgreSQL WASM fixture for the proposed schema.
 * No connection string or network/database credentials are accepted.
 * Example: PGLITE_MODULE=/tmp/return-pickup-pglite-fixture/node_modules/@electric-sql/pglite/dist/index.js node scripts/test-return-pickup-pglite.mjs
 * PGlite 0.6.4, installed outside the repository; in-memory DB only.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
const {PGlite}=await import(process.env.PGLITE_MODULE||"@electric-sql/pglite");
const db=new PGlite();await db.waitReady;
const user=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const device=n=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
const q=async(sql,params=[])=>await db.query(sql,params);
const exec=sql=>db.exec(sql);
const reject=async(sql,params=[])=>assert.rejects(()=>q(sql,params),/permission denied|admin_required|42501/i);
try {
 await exec(`
 create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
 create table public.employees(auth_user_id uuid,app_role text not null,role text,is_active boolean);
 create table public.erp_push_subscriptions(id uuid primary key,user_id uuid not null,enabled boolean not null);
 create table public.ozon_returns_mirror(seller_client_id text not null,return_id bigint not null,scheme text not null,article text,product_name text,quantity integer not null,visual_status_code text,status_changed_at timestamptz,observed_at timestamptz not null,primary key(seller_client_id,return_id));
 create table public.ozon_stock_return_receipts(seller_client_id text not null,return_id text not null,scheme text not null);
 alter table public.ozon_returns_mirror enable row level security;
 alter table public.ozon_stock_return_receipts enable row level security;
 grant select on public.employees,public.erp_push_subscriptions,public.ozon_returns_mirror,public.ozon_stock_return_receipts to service_role;
 `);
 // Active admin, NULL active admin, inactive admin, manager, legacy role-only admin, duplicate auth identity.
 for(const [n,appRole,role,active] of [[1,"admin","admin",true],[2,"admin","admin",null],[3,"admin","admin",false],[4,"manager","manager",true],[5,"","admin",true],[6,"admin","admin",true],[6,"admin","admin",true]])await q("insert into employees values($1,$2,$3,$4)",[user(n),appRole,role,active]);
 for(const [n,u,enabled] of [[1,1,true],[2,1,true],[3,2,true],[4,3,true],[5,4,true],[6,5,true],[7,6,true],[8,1,false]])await q("insert into erp_push_subscriptions values($1,$2,$3)",[device(n),user(u),enabled]);
 async function add(id,scheme="FBS",code="ArrivedAtReturnPlace",age="5 minutes",observed="1 minute",qty=1){
  await q("insert into ozon_returns_mirror values('synthetic',$1::bigint,$2,'fixture','Fixture', $6,$3,now()-$4::interval,now()-$5::interval)",[id,scheme,code,age,observed,qty]);
 }
 await add("9007199254740993"); // > JS max safe integer; RPC must return text exactly.
 await add("102","FBO");await add("103","FBS","ReturnedToOzon");await add("104","FBS","ReceivedBySeller");
 await add("105");await q("insert into ozon_stock_return_receipts values('synthetic','105','FBS')");
 await add("106","FBS","ArrivedAtReturnPlace","1 day","3 hours");
 await add("107");await q("update ozon_returns_mirror set status_changed_at=null where return_id=107");
 const migration=fs.readFileSync(new URL("../docs/return-pickup-push/01-reviewed-schema.sql",import.meta.url),"utf8");
 await exec(migration);
 await exec(fs.readFileSync(new URL("../supabase/migrations/20261231181000_ozon_pickup_ready_all_schemes.sql",import.meta.url),"utf8"));
 const info=(await q("select current_setting('server_version') as version")).rows[0];
 const baseline=(await q("select distinct subscription_id::text as id from erp_return_pickup_push_claims order by id")).rows.map(r=>r.id);
 assert.deepEqual(baseline,[device(1),device(2)]);
 const baselineStates=(await q("select distinct state from erp_return_pickup_push_claims")).rows.map(r=>r.state);
 assert.deepEqual(baselineStates,["skipped"]);
 // Real role enforcement, including NULL active.
 await exec("set role authenticated");
 await q("select set_config('request.jwt.claim.sub',$1,false)",[user(1)]);
 const ready=(await q("select erp_fbs_pickup_ready() as data")).rows[0].data;
 assert.equal(ready.total,3);
 assert.deepEqual(new Set(ready.rows.map(r=>r.return_id)),new Set(["9007199254740993","106","107"]));
 assert.equal(typeof ready.rows[0].return_id,"string");
 const combined=(await q("select erp_ozon_pickup_ready() as data")).rows[0].data;
 assert.equal(combined.total,4);
 assert.deepEqual(new Set(combined.rows.map(r=>r.return_id)),new Set(["9007199254740993","102","106","107"]));
 assert.equal(combined.rows.find(r=>r.return_id==="102").scheme,"FBO");
 assert(combined.latest_seen);
 // Presence of FBO does not change the legacy FBS scope.
 await reject("select * from erp_return_pickup_push_claims");
 await reject("select * from ozon_stock_return_receipts");
 await reject("select * from erp_claim_fbs_pickup_push($1,100)",[device(1)]);
 for(const n of [2,3,4,5,6]){await q("select set_config('request.jwt.claim.sub',$1,false)",[user(n)]);await reject("select erp_fbs_pickup_ready()");await reject("select erp_ozon_pickup_ready()");}
 await exec("reset role; set role anon");
 await reject("select erp_fbs_pickup_ready()");
 await reject("select erp_ozon_pickup_ready()");
 await reject("select * from erp_return_pickup_push_claims");
 await exec("reset role");
 // A receipt in the same FBO scheme suppresses pickup; other-scheme receipt does not.
 await add("108","FBO");await q("insert into ozon_stock_return_receipts values('synthetic','108','FBS')");
 await q("insert into ozon_stock_return_receipts values('synthetic','102','FBO')");
 await exec("set role authenticated");await q("select set_config('request.jwt.claim.sub',$1,false)",[user(1)]);
 const afterReceipt=(await q("select erp_ozon_pickup_ready() as data")).rows[0].data;
 assert(!afterReceipt.rows.some(r=>r.return_id==="102"));assert(afterReceipt.rows.some(r=>r.return_id==="108"));
 await exec("reset role");
 // Truly new current event; a single PGlite engine executes two competing calls,
 // testing actual PostgreSQL unique/ON CONFLICT semantics, not mocked JS claims.
 await add("200");
 await exec("set role service_role");
 const claim=id=>q("select * from erp_claim_fbs_pickup_push($1,100)",[id]);
 const concurrent=await Promise.all([claim(device(1)),claim(device(1))]);
 assert.equal(concurrent.reduce((n,r)=>n+r.rows.length,0),1);
 const first=concurrent.flatMap(r=>r.rows)[0];assert.equal(first.return_id,"200");
 assert.equal((await claim(device(2))).rows.length,1);
 for(const n of [3,4,5,6,7,8])assert.equal((await claim(device(n))).rows.length,0);
 assert.equal((await claim(device(1))).rows.length,0);
 await exec("reset role");
 // Exact status change identity: a distinct return-to-pickup transition is new.
 await q("update ozon_returns_mirror set visual_status_code='ReceivedBySeller' where return_id=200");
 await exec("set role service_role");assert.equal((await claim(device(1))).rows.length,0);await exec("reset role");
 await q("update ozon_returns_mirror set visual_status_code='ArrivedAtReturnPlace',status_changed_at=now()-interval '1 minute' where return_id=200");
 await exec("set role service_role");
 const resumed=await claim(device(1));assert.equal(resumed.rows.length,1);assert.notEqual(resumed.rows[0].claim_key,first.claim_key);
 await exec("reset role");
 await add("201");await q("insert into ozon_stock_return_receipts values('synthetic','201','FBS')");
 await add("202","FBS","ArrivedAtReturnPlace","1 day","3 hours");
 await q("update employees set is_active=null where auth_user_id=$1",[user(1)]);
 await exec("set role service_role");assert.equal((await claim(device(1))).rows.length,0);await exec("reset role");
 // After disabled/NULL admin restore, receipt/stale still excluded.
 await q("update employees set is_active=true where auth_user_id=$1",[user(1)]);
 await exec("set role service_role");assert.equal((await claim(device(1))).rows.length,0);await exec("reset role");
 console.log("PASS PostgreSQL "+info.version+" (PGlite 0.6.4): real migration, strict SQL privileges, nullable active denial, bigint exact, receipt/stale exclusion, baseline, competing same-device claims, separate devices, new status transition, disabled/duplicate/non-admin denial.");
} finally {await db.close();}
