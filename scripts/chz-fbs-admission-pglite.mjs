// Explicit local-only PGlite path supplied by caller; no production connections.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const mod=process.env.PGLITE_MODULE;
if(!mod)throw Error('Supply local PGLITE_MODULE path');
const {PGlite}=await import(mod);
const db=new PGlite();
const uid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const actor=uid(1),prod=uid(2),ord=uid(3),batch=uid(4),b2=uid(5),doc=uid(6),doc2=uid(7),gtin='04600000000001',cis=n=>'01'+gtin+'21'+String(n).padStart(13,'A');
await db.exec(`create role anon;create role authenticated;create role service_role;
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
for(const p of ['supabase/migrations/20261222064000_chz_fbo_introduction.sql','supabase/migrations/20261224200000_chz_intro_queue.sql','supabase/migrations/20261226001000_chz_fbs_physical_admission.sql'])await db.exec(fs.readFileSync(p,'utf8'));
const ready=async()=> (await db.query('select public.chz_intro_fbs_admission_ready() as r')).rows[0].r;
const entry=(n,b=batch,override={})=>({code_id:uid(n),cis:cis(n),batch_id:b,article:'hat',gtin,source:'fbs_scan',...override});
async function admit(n,posting,b=batch,override={}){return (await db.query('select public.chz_intro_fbs_admit($1,$2,$3,$4,1,$5::jsonb) as r',[actor,'99',posting,'123',JSON.stringify(entry(n,b,override))])).rows[0].r}
async function claim(d,b,code){await db.query("insert into chz_fbo_intro_documents(id,created_by,route,boxes,summary,document_text) values ($1,$2,'warehouse','[]','{}',$3)",[d,actor,JSON.stringify({production_type:'OWN_PRODUCTION',products:[{uit_code:code}]})]);await db.query("insert into chz_fbo_intro_batch_claims(batch_id,document_id) values ($1,$2)",[b,d]);}
assert.equal(await ready(),false);await assert.rejects(admit(11,'1-2-1'),/Защита очереди/);
await claim(doc,batch,cis(11));
await db.exec(fs.readFileSync('supabase/sql/chz_intro_queue_guard_activate.sql','utf8'));
assert.equal(await ready(),true);
await assert.rejects(admit(11,'1-2-1'),/документ FBO/);
assert.deepEqual(await admit(12,'1-2-1'),{inserted:1,existing:0}); // different CIS same batch can coexist
assert.deepEqual(await admit(12,'1-2-1'),{inserted:0,existing:1});
await assert.rejects(admit(12,'1-2-2'),/другому отправлению/);
await assert.rejects(admit(13,'1-2-1'),/другой КИЗ/);
await assert.rejects(admit(13,'1-2-2',batch,{article:'wrong'}),/связь КИЗ/);
await assert.rejects(admit(13,'1-2-2',batch,{cis:cis(11)}),/состав маркированной|документ FBO/);
assert.deepEqual(await admit(14,'1-2-3',b2),{inserted:1,existing:0});
await assert.rejects(claim(doc2,b2,cis(14)),/очереди На подпись/); // reverse collision
await db.query("update chz_fbo_intro_documents set document_text=$1 where id=$2",[JSON.stringify({production_type:'OWN_PRODUCTION',products:[{uit_code:cis(15)}]}),doc2]);
await db.query("insert into chz_fbo_intro_batch_claims(batch_id,document_id) values ($1,$2)",[b2,doc2]); // reverse disjoint
assert.equal((await db.query('select count(*)::int n from chz_intro_queue')).rows[0].n,2);
assert.equal((await db.query('select count(*)::int n from chz_intro_fbs_admissions')).rows[0].n,2);
assert.equal((await db.query("select has_function_privilege('authenticated','public.chz_intro_fbs_admit(uuid,text,text,text,bigint,jsonb)','execute') r")).rows[0].r,false);
await db.close();
console.log('PASS SQL: guard off/on, exact FBO collisions both directions/disjoint, idempotence, wrong SKU/CIS, posting uniqueness, RLS grants.');
