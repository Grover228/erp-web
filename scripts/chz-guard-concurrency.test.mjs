// Optional standalone test: npm install --no-save embedded-postgres@17.12.0-beta.19
// Creates an isolated PostgreSQL cluster on localhost. No external connection variables are read.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import EmbeddedPostgres from "embedded-postgres";
const root=process.env.CHZ_GUARD_FIXTURE_ROOT||process.cwd();
const source=p=>fs.readFileSync(path.join(root,p),"utf8");
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"), actor=id(88), gtin="04600000000000";
const codes=[1,2,3,4,5,6,7,8].map(n=>({id:id(n),batch:id(n===6?21:n===7?22:n+20),cis:"01"+gtin+"21"+String(n).repeat(13)}));
const input=c=>({code_id:c.id,cis:c.cis,batch_id:c.batch,article:"synthetic-hat",gtin,source:"single_scan"});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const port=()=>new Promise((resolve,reject)=>{const socket=net.createServer();socket.once("error",reject);socket.listen(0,"127.0.0.1",()=>{const p=socket.address().port;socket.close(()=>resolve(p));});});
async function waitAdvisory(observer,pid){
 for(let i=0;i<30;i++){
  const {rows}=await observer.query("select wait_event_type,wait_event from pg_stat_activity where pid=$1",[pid]);
  if(rows[0]?.wait_event_type==="Lock"&&rows[0]?.wait_event==="advisory")return;
  await delay(65);
 }
 throw Error("Second database connection did not wait on advisory lock");
}
test("PostgreSQL concurrent FBS/FBO claims serialize, unaffected batches proceed; rollback refuses live queue",async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"erp-chz-pg-")),pg=new EmbeddedPostgres({databaseDir:dir,user:"postgres",password:"synthetic-local-only",port:await port(),persistent:false,autoRehydrateSymlinks:true,postgresFlags:["-c","listen_addresses=127.0.0.1","-c","unix_socket_directories="],onLog:()=>{},onError:m=>console.error(String(m))});
 const clients=[];
 const newClient=async()=>{const c=pg.getPgClient();await c.connect();clients.push(c);await c.query("set statement_timeout='9s'");return c;};
 let started=false;
 try{
  await pg.initialise();await pg.start();started=true;
  const admin=await newClient(),a=await newClient(),b=await newClient(),c=await newClient();
  await admin.query(`create role anon;create role authenticated;create role service_role;
  create table public.production_batches(id uuid primary key,status text);
  create table public.chz_marking_codes(id uuid primary key,production_batch_id uuid references public.production_batches(id),code text,status text,printed_at timestamptz);
  create table public.chz_fbo_intro_documents(id uuid primary key,document_text text not null);
  create table public.chz_fbo_intro_batch_claims(batch_id uuid primary key references public.production_batches(id),document_id uuid references public.chz_fbo_intro_documents(id));
  insert into public.chz_fbo_intro_documents values('${id(99)}','${JSON.stringify({production_type:"OWN_PRODUCTION",products:codes.slice(0,5).map(c=>({uit_code:c.cis}))})}');`);
  await admin.query(source("supabase/migrations/20261224131500_chz_intro_queue.sql"));
  for(const x of codes){await admin.query("insert into public.production_batches values($1,'done') on conflict do nothing",[x.batch]);await admin.query("insert into public.chz_marking_codes values($1,$2,$3,'printed',now())",[x.id,x.batch,x.cis+"\x1d91ABCD\x1d92test"]);}
  const enqueue=(conn,x)=>conn.query("select public.chz_intro_queue_enqueue($1,$2::jsonb)",[actor,JSON.stringify([input(x)])]);
  const fbo=(conn,x,doc=id(99))=>conn.query("insert into public.chz_fbo_intro_batch_claims values($1,$2)",[x.batch,doc]);
  const active=async()=>Number((await admin.query("select count(*)::int n from public.chz_intro_queue where status in ('queued','prepared','submitting','submitted','rejected','uncertain')")).rows[0].n);
  const ready=async()=>Boolean((await admin.query("select public.chz_intro_queue_guard_ready() r")).rows[0].r);
  assert.equal(await ready(),false);await assert.rejects(()=>enqueue(admin,codes[4]),/не включена/);
  // Additive migration alone has no FBO trigger and starts with no queued rows.
  await fbo(admin,codes[3]);assert.equal(await active(),0);
  await admin.query(source("supabase/sql/chz_intro_queue_guard_activate.sql"));assert.equal(await ready(),true);
  const aPid=(await a.query("select pg_backend_pid() pid")).rows[0].pid,bPid=(await b.query("select pg_backend_pid() pid")).rows[0].pid;
  // Queue transaction first: FBO waits; a disjoint FBO batch succeeds while it waits.
  await a.query("begin");await enqueue(a,codes[0]);
  await b.query("begin");const fPending=fbo(b,codes[0]).then(()=>({ok:true}),error=>({ok:false,error}));
  await waitAdvisory(admin,bPid);await fbo(c,codes[2]);
  await a.query("commit");const fOutcome=await fPending;assert.equal(fOutcome.ok,false);assert.match(fOutcome.error.message,/очереди На подпись/);await b.query("rollback");
  // FBO transaction first: queue waits then rejects after FBO commits.
  await b.query("begin");await fbo(b,codes[1]);
  await a.query("begin");const qPending=enqueue(a,codes[1]).then(()=>({ok:true}),error=>({ok:false,error}));
  await waitAdvisory(admin,aPid);await b.query("commit");const qOutcome=await qPending;assert.equal(qOutcome.ok,false);assert.match(qOutcome.error.message,/документ FBO/);await a.query("rollback");
  assert.equal(await active(),1);
  // Same batch but a DISTINCT CIS is allowed: queue holds code 1, FBO document includes only code 6.
  await admin.query("insert into public.chz_fbo_intro_documents values($1,$2)",[id(98),JSON.stringify({production_type:"OWN_PRODUCTION",products:[{uit_code:codes[5].cis}]})]);
  await fbo(admin,codes[0],id(98));
  assert.equal(await active(),1);
  // Reverse direction: FBO claim for code 6 must not block existing/repeated queue code 1.
  await enqueue(admin,codes[0]);assert.equal(await active(),1);
  await enqueue(admin,codes[6]);assert.equal(await active(),2);
  const payload=JSON.stringify({production_type:"OWN_PRODUCTION",products:[{uit_code:codes[6].cis}]});
  const prepared=(await admin.query("select public.chz_intro_queue_prepare($1,array[$2::uuid],$3) d",[actor,codes[6].id,payload])).rows[0].d;
  await admin.query("select public.chz_intro_queue_cancel_prepared($1)",[prepared]);
  // Unknown historical composition does not affect ordinary FBO, but queue cannot assume the code is disjoint.
  await admin.query("insert into public.chz_fbo_intro_documents values($1,$2)",[id(97),""]);
  await fbo(admin,codes[7],id(97));await assert.rejects(()=>enqueue(admin,codes[7]),/Состав пересекающегося документа FBO/);
  // A stale snapshot is never allowed to bypass the advisory-locked fresh reads.
  await a.query("begin isolation level repeatable read");await assert.rejects(()=>enqueue(a,codes[4]),/READ COMMITTED/);await a.query("rollback");
  await b.query("begin isolation level repeatable read");await assert.rejects(()=>fbo(b,codes[4]),/READ COMMITTED/);await b.query("rollback");
  // Rollback waits for an in-flight enqueue, then refuses because queue remains active.
  await a.query("begin");await enqueue(a,codes[4]);
  const rollbackPending=b.query(source("supabase/sql/chz_intro_queue_guard_rollback.sql")).then(()=>({ok:true}),error=>({ok:false,error}));
  await waitAdvisory(admin,bPid);await a.query("commit");
  const rollbackOutcome=await rollbackPending;assert.equal(rollbackOutcome.ok,false);assert.match(rollbackOutcome.error.message,/Active queue exists/);await b.query("rollback");
  assert.equal(await ready(),true);assert.equal(await active(),3);
  await admin.query("select public.chz_intro_queue_already(array[$1::uuid,$2::uuid,$3::uuid])",[codes[0].id,codes[4].id,codes[6].id]);
  await admin.query(source("supabase/sql/chz_intro_queue_guard_rollback.sql"));assert.equal(await ready(),false);assert.equal(await active(),0);
  assert.equal(Number((await admin.query("select count(*)::int n from public.chz_intro_queue")).rows[0].n),3);
  await assert.rejects(()=>enqueue(admin,codes[4]),/не включена/);await fbo(admin,codes[4]);await assert.rejects(()=>enqueue(admin,codes[4]),/не включена/);
 }finally{
  for(const c of clients)try{await c.query("rollback");await c.end();}catch{}
  if(started)await pg.stop();
 }
});
