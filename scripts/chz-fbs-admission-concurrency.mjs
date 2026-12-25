// Independent sessions on a disposable localhost-only PostgreSQL cluster. Never use external DSN.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
const dep=process.env.EMBEDDED_PG_REQUIRE;
if(!dep)throw Error('Supply local EMBEDDED_PG_REQUIRE path');
const require=createRequire(dep);
const {default:EmbeddedPostgres}=await import(require.resolve('embedded-postgres'));
const directory=await mkdtemp(join(tmpdir(),'chz-fbs-synthetic-'));
const pg=new EmbeddedPostgres({databaseDir:join(directory,'db'),user:'erp_test',password:randomBytes(20).toString('hex'),port:45479,persistent:false,initdbFlags:['--encoding=UTF8','--locale=C'],postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories=','-c','statement_timeout=8000'],onLog:m=>console.log(String(m)),onError:e=>console.error(String(e))});
let db,a,b;
const watchdog=setTimeout(()=>{console.error('Local Postgres test timeout');process.exit(1)},30000);
try{
 await pg.initialise();await pg.start();
 db=pg.getPgClient('postgres','127.0.0.1');a=pg.getPgClient('postgres','127.0.0.1');b=pg.getPgClient('postgres','127.0.0.1');
 await Promise.all([db.connect(),a.connect(),b.connect()]);
 const uid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const actor=uid(1),prod=uid(2),ord=uid(3),batch=uid(4),b2=uid(5),doc=uid(6),doc2=uid(7),gtin='04600000000001',cis=n=>'01'+gtin+'21'+String(n).padStart(13,'A');
await db.query(`create role anon;create role authenticated;create role service_role;
 create table products(id uuid primary key,article text);
 create table production_orders(id uuid primary key,product_id uuid references products);
 create table production_order_operations(production_order_id uuid,sort_order integer);
 create table production_batches(id uuid primary key,production_order_id uuid references production_orders,status text,completed_quantity integer,current_operation_order integer,chz_gtin text);
 create table chz_marking_codes(id uuid primary key,production_batch_id uuid references production_batches,status text,printed_at timestamptz,code text);
 create table chz_product_mappings(product_id uuid,gtin text);
 create table ozon_sku_mappings(sku text,article text);
 insert into products values ('${prod}','hat');
 insert into production_orders values ('${ord}','${prod}');
 insert into production_order_operations values ('${ord}',1);
 insert into production_batches values ('${batch}','${ord}','done',4,1,'${gtin}'),('${b2}','${ord}','done',4,1,'${gtin}');
 insert into chz_product_mappings values ('${prod}','${gtin}');
 insert into ozon_sku_mappings values ('123','hat');`);
for(const [n,b] of [[11,batch],[12,batch],[13,batch],[14,b2],[15,b2]])await db.query('insert into chz_marking_codes values ($1,$2,$3,now(),$4)',[uid(n),b,'printed',cis(n)+'\x1d91AB']);
for(const p of ['supabase/migrations/20261222064000_chz_fbo_introduction.sql','supabase/migrations/20261224200000_chz_intro_queue.sql','supabase/migrations/20261226001000_chz_fbs_physical_admission.sql'])await db.query(fs.readFileSync(p,'utf8'));
const ready=async()=> (await db.query('select public.chz_intro_fbs_admission_ready() as r')).rows[0].r;
const entry=(n,b=batch,override={})=>({code_id:uid(n),cis:cis(n),batch_id:b,article:'hat',gtin,source:'fbs_scan',...override});
async function admit(n,posting,b=batch,override={}){return (await db.query('select public.chz_intro_fbs_admit($1,$2,$3,$4,1,$5::jsonb) as r',[actor,'99',posting,'123',JSON.stringify(entry(n,b,override))])).rows[0].r}
async function claim(d,b,code){await db.query("insert into chz_fbo_intro_documents(id,created_by,route,boxes,summary,document_text) values ($1,$2,'warehouse','[]','{}',$3)",[d,actor,JSON.stringify({production_type:'OWN_PRODUCTION',products:[{uit_code:code}]})]);await db.query("insert into chz_fbo_intro_batch_claims(batch_id,document_id) values ($1,$2)",[b,d]);}

 await db.query(fs.readFileSync('supabase/sql/chz_intro_queue_guard_activate.sql','utf8'));
 assert.equal(await ready(),true);
 const runAdmit=(conn,n,posting,batchId)=>conn.query('select public.chz_intro_fbs_admit($1,$2,$3,$4,1,$5::jsonb) as r',[actor,'99',posting,'123',JSON.stringify(entry(n,batchId))]);
 async function prepareDoc(d,code){await db.query("insert into chz_fbo_intro_documents(id,created_by,route,boxes,summary,document_text) values ($1,$2,'warehouse','[]','{}',$3)",[d,actor,JSON.stringify({production_type:'OWN_PRODUCTION',products:[{uit_code:code}]})]);}
 const raceClaim=(conn,batchId,d)=>conn.query('insert into chz_fbo_intro_batch_claims(batch_id,document_id) values ($1,$2)',[batchId,d]);
 async function locked(conn){for(let i=0;i<40;i++){const result=await db.query('select wait_event_type from pg_stat_activity where pid=$1',[conn.processID]);if(result.rows[0]?.wait_event_type==='Lock')return;await new Promise(r=>setTimeout(r,50))}throw Error('Expected independent session to wait on actual database lock')}
 const outcome=promise=>promise.then(v=>({ok:true,v}),e=>({ok:false,e}));
 await prepareDoc(doc,cis(12));
 await a.query('begin');await runAdmit(a,12,'1-2-1',batch);
 const first=outcome(raceClaim(b,batch,doc));await locked(b);await a.query('commit');
 const conflict=await first;assert.equal(conflict.ok,false);assert.match(conflict.e.message,/очереди На подпись/);
 // Same direction, non-overlapping CIS in the existing FBS batch may claim.
 await prepareDoc(uid(8),cis(11));await raceClaim(b,batch,uid(8));
 // Reverse race: FBO claims code 14 while FBS waits.
 await prepareDoc(doc2,cis(14));await b.query('begin');await raceClaim(b,b2,doc2);
 const reverse=outcome(runAdmit(a,14,'1-2-2',b2));await locked(a);await b.query('commit');
 const reverseConflict=await reverse;assert.equal(reverseConflict.ok,false);assert.match(reverseConflict.e.message,/документ FBO/);
 // Distinct batches, same mono posting, different codes. Unique posting constraint rolls back losing queue admission.
 await a.query('begin');await runAdmit(a,13,'1-2-3',batch);
 const duplicate=outcome(runAdmit(b,15,'1-2-3',b2));await locked(b);await a.query('commit');
 const duplicateResult=await duplicate;assert.equal(duplicateResult.ok,false);
 assert.equal((await db.query('select count(*)::int n from chz_intro_queue')).rows[0].n,2);
 assert.equal((await db.query('select count(*)::int n from chz_intro_fbs_admissions')).rows[0].n,2);
 assert.equal((await db.query('select count(*)::int n from chz_intro_queue where code_id=$1',[uid(15)])).rows[0].n,0);
 // Retry same exact posting/code after winning transaction: no additional queue row.
 assert.deepEqual((await runAdmit(b,13,'1-2-3',batch)).rows[0].r,{inserted:0,existing:1});
 assert.equal((await db.query("select current_setting('server_version') version")).rows[0].version.split('.')[0],'17');
 console.log('PASS actual PostgreSQL 17: independent session blocks, FBO→FBS/FBS→FBO conflict, disjoint CIS allowed, same posting race atomic rollback, exact retry no duplicate.');
}finally{clearTimeout(watchdog);for(const conn of [a,b,db])if(conn)await conn.end().catch(()=>{});await pg.stop().catch(()=>{});await rm(directory,{recursive:true,force:true});}
