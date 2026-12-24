// Runs ONLY in an isolated in-memory PostgreSQL/WASM database in preview CI.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {PGlite} from "@electric-sql/pglite";

const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const actor=id(88),gtin="04600000000000";
const codes=[1,2,3,4].map(n=>({id:id(n),batch:id(20+n),cis:"01"+gtin+"21"+String(n).repeat(13)}));
test("isolated SQL: queue idempotency, FBO overlap guard, prepared/submit claim/reconciliation, push claim",async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon; create role authenticated; create role service_role;
   create table public.production_batches(id uuid primary key,status text);
   create table public.chz_marking_codes(id uuid primary key,production_batch_id uuid references public.production_batches(id),code text,status text,printed_at timestamptz);
   create table public.chz_fbo_intro_documents(id uuid primary key,document_text text not null);
   create table public.chz_fbo_intro_batch_claims(batch_id uuid primary key references public.production_batches(id),document_id uuid not null references public.chz_fbo_intro_documents(id));
   insert into public.chz_fbo_intro_documents values('${id(99)}','${JSON.stringify({production_type:"OWN_PRODUCTION",products:codes.map(c=>({uit_code:c.cis}))})}');`);
  await db.exec(fs.readFileSync("supabase/migrations/20261224131500_chz_intro_queue.sql","utf8"));
  const count=async()=>Number((await db.query("select count(*)::int n from public.chz_intro_queue")).rows[0].n);
  assert.equal(await count(),0);
  for(const c of codes){
    await db.query("insert into public.production_batches values($1,'done')",[c.batch]);
    await db.query("insert into public.chz_marking_codes values($1,$2,$3,'printed',now())",[c.id,c.batch,c.cis+"\x1d91ABCD\x1d92test"]);
  }
  const entry=c=>({code_id:c.id,cis:c.cis,batch_id:c.batch,article:"test-hat",gtin,source:"single_scan"});
  const enqueue=async c=>(await db.query("select public.chz_intro_queue_enqueue($1,$2::jsonb) as r",[actor,JSON.stringify([entry(c)])])).rows[0].r;
  const fbo=async c=>db.query("insert into public.chz_fbo_intro_batch_claims values($1,$2)",[c.batch,id(99)]);
  const payload=c=>JSON.stringify({production_type:"OWN_PRODUCTION",products:[{uit_code:c.cis}]});
  const prepare=async c=>(await db.query("select public.chz_intro_queue_prepare($1,array[$2::uuid],$3) as id",[actor,c.id,payload(c)])).rows[0].id;
  const claim=async(d,c)=>db.query("select public.chz_intro_queue_claim_submit($1,$2,$3)",[d,actor,payload(c)]);
  const transition=async(d,from,to,ext=null)=>db.query("select public.chz_intro_queue_transition($1,$2,$3,$4)",[d,from,to,ext]);
  assert.equal((await db.query("select public.chz_intro_queue_guard_ready() ready")).rows[0].ready,false);
  await assert.rejects(()=>enqueue(codes[0]));
  await db.exec(fs.readFileSync("supabase/sql/chz_intro_queue_guard_activate.sql","utf8"));
  assert.equal((await db.query("select public.chz_intro_queue_guard_ready() ready")).rows[0].ready,true);
  await fbo(codes[0]);await assert.rejects(()=>enqueue(codes[0]));assert.equal(await count(),0);
  assert.deepEqual(await enqueue(codes[1]),{inserted:1,existing:0});assert.deepEqual(await enqueue(codes[1]),{inserted:0,existing:1});
  await assert.rejects(()=>fbo(codes[1]));assert.equal(await count(),1);
  await assert.rejects(()=>db.query("select public.chz_intro_queue_prepare($1,array[$2::uuid],$3)",[actor,codes[1].id,payload(codes[0])]));
  const doc=await prepare(codes[1]);await assert.rejects(()=>prepare(codes[1]));
  await claim(doc,codes[1]);await assert.rejects(()=>claim(doc,codes[1]));
  await transition(doc,"submitting","uncertain");await assert.rejects(()=>fbo(codes[1]));
  await assert.rejects(()=>db.query("select public.chz_intro_queue_cancel_prepared($1)",[doc]));
  await enqueue(codes[2]);const doc2=await prepare(codes[2]);
  await db.query("select public.chz_intro_queue_cancel_prepared($1)",[doc2]);
  const doc3=await prepare(codes[2]);assert.notEqual(doc2,doc3);
  await claim(doc3,codes[2]);await transition(doc3,"submitting","submitted",id(100));
  await transition(doc3,"submitted","confirmed");await fbo(codes[2]);
  await enqueue(codes[3]);await db.query("select public.chz_intro_queue_already(array[$1::uuid])",[codes[3].id]);await fbo(codes[3]);
  const statuses=(await db.query("select status,count(*)::int n from public.chz_intro_queue group by status order by status")).rows;
  assert.deepEqual(statuses,[{status:"already_introduced",n:1},{status:"confirmed",n:1},{status:"uncertain",n:1}]);
  await db.query("insert into public.chz_intro_reminder_claims(user_id,local_day,code_count) values($1,'2026-12-24',3)",[actor]);
  await assert.rejects(()=>db.query("insert into public.chz_intro_reminder_claims(user_id,local_day,code_count) values($1,'2026-12-24',3)",[actor]));
 }finally{await db.close();}
});
