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
for(const p of ['supabase/migrations/20261222064000_chz_fbo_introduction.sql','supabase/migrations/20261224200000_chz_intro_queue.sql','supabase/migrations/20261226001000_chz_fbs_physical_admission.sql','supabase/migrations/20261226002000_chz_intro_queue_prepare_checked.sql'])await db.exec(fs.readFileSync(p,'utf8'));
const ready=async()=> (await db.query('select public.chz_intro_fbs_admission_ready() as r')).rows[0].r;
const entry=(n,b=batch,override={})=>({code_id:uid(n),cis:cis(n),batch_id:b,article:'hat',gtin,source:'fbs_scan',...override});
async function admit(n,posting,b=batch,override={}){return (await db.query('select public.chz_intro_fbs_admit($1,$2,$3,$4,1,$5::jsonb) as r',[actor,'99',posting,'123',JSON.stringify(entry(n,b,override))])).rows[0].r}
async function claim(d,b,code){await db.query("insert into chz_fbo_intro_documents(id,created_by,route,boxes,summary,document_text) values ($1,$2,'warehouse','[]','{}',$3)",[d,actor,JSON.stringify({production_type:'OWN_PRODUCTION',products:[{uit_code:code}]})]);await db.query("insert into chz_fbo_intro_batch_claims(batch_id,document_id) values ($1,$2)",[b,d]);}

const prepReady=async()=> (await db.query('select public.chz_intro_queue_prepare_checked_ready() r')).rows[0].r;
const payload=(n)=>JSON.stringify({production_type:'OWN_PRODUCTION',products:[{uit_code:cis(n)}]});
const prepare=async(needs,already,p)=> (await db.query('select public.chz_intro_queue_prepare_checked($1,$2::uuid[],$3::uuid[],$4) r',[actor,needs.map(uid),already.map(uid),p])).rows[0].r;
const status=async(n)=> (await db.query('select status from chz_intro_queue where code_id=$1',[uid(n)])).rows[0].status;
assert.equal(await prepReady(),false);await assert.rejects(prepare([11],[],payload(11)),/Защита очереди/);
await db.exec(fs.readFileSync('supabase/sql/chz_intro_queue_guard_activate.sql','utf8'));assert.equal(await prepReady(),true);
await admit(11,'1-2-1');await admit(12,'1-2-2');
await assert.rejects(prepare([11],[12],payload(13)),/другой КИЗ/);assert.equal(await status(11),'queued');assert.equal(await status(12),'queued');
let r=await prepare([11],[12],payload(11));assert.equal(r.prepared,1);assert.equal(r.alreadyIntroduced,1);assert.ok(r.documentId);
assert.equal(await status(11),'prepared');assert.equal(await status(12),'already_introduced');
assert.equal((await db.query('select status,code_count from chz_intro_queue_documents where id=$1',[r.documentId])).rows[0].status,'prepared');
await assert.rejects(prepare([11],[],payload(11)),/Очередь изменилась/);
assert.equal((await db.query('select count(*)::int n from chz_intro_queue_documents')).rows[0].n,1);
await db.query('select public.chz_intro_queue_cancel_prepared($1)',[r.documentId]);assert.equal(await status(11),'queued');assert.equal(await status(12),'already_introduced');
r=await prepare([],[11],null);assert.deepEqual(r,{documentId:null,prepared:0,alreadyIntroduced:1});assert.equal(await status(11),'already_introduced');
await admit(13,'1-2-3');await db.query('update ozon_sku_mappings set article=$1 where sku=$2',['changed','123']);await assert.rejects(prepare([13],[],payload(13)),/состав готовых/);assert.equal(await status(13),'queued');
assert.equal((await db.query("select has_function_privilege('authenticated','public.chz_intro_queue_prepare_checked(uuid,uuid[],uuid[],text)','execute') r")).rows[0].r,false);
await db.close();console.log('PASS prepare SQL: gates, mixed APPLIED/INTRODUCED, failed document atomic rollback, exact draft, duplicate denied, cancel returns only draft codes, all introduced no new draft, SKU change blocked, RLS.');
