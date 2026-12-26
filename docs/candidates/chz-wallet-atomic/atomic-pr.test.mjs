import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';import assert from 'node:assert/strict';import {test} from 'node:test';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),u=n=>"'"+id(n)+"'";
async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
 create table auth.actor(id uuid);insert into auth.actor values(${u(999)});
 create function auth.uid() returns uuid language sql as $$select id from auth.actor limit 1$$;
 create function public.erp_is_admin() returns boolean language sql as $$select true$$;
 create table products(id uuid primary key,is_active boolean,article text,name text);
 create table tech_cards(id uuid primary key,product_id uuid,is_active boolean);
 create table consumables(id uuid primary key,default_price numeric,is_active boolean);
 create table materials(id uuid primary key,article text,default_price numeric,production_units_per_purchase_unit numeric,is_active boolean);
 create table tech_card_materials(id uuid primary key default gen_random_uuid(),tech_card_id uuid,material_id uuid,quantity numeric,comment text);
 create table tech_card_consumables(id uuid primary key default gen_random_uuid(),tech_card_id uuid,consumable_id uuid,quantity numeric,comment text);
 create table tech_card_operations(id uuid primary key default gen_random_uuid(),tech_card_id uuid,operation_name text,sort_order int,planned_time_min numeric,price numeric,comment text);
 create table chz_product_mappings(product_id uuid,gtin text,good_mark_flag boolean,good_status text);
 create table production_plan_items(id uuid primary key,product_id uuid);
 create table production_orders(id uuid primary key default gen_random_uuid(),product_id uuid,tech_card_id uuid,production_plan_item_id uuid,order_number text,quantity numeric(12,3),status text,comment text,planned_materials_cost numeric(12,2),planned_consumables_cost numeric(12,2),planned_operations_cost numeric(12,2),planned_total_cost numeric(12,2),planned_time_min numeric(12,2),materials_reserved_at timestamptz,materials_written_off_at timestamptz,finished_goods_received_at timestamptz,created_at timestamptz default now());
 create table production_order_materials(id uuid primary key default gen_random_uuid(),production_order_id uuid references production_orders(id),material_id uuid references materials(id),quantity_per_unit numeric(12,3),total_quantity numeric(12,3),planned_price numeric(12,2),planned_total numeric(12,2),comment text,conversion_baseline_metres numeric not null default 0,conversion_baseline_kg numeric not null default 0);
 create table production_order_consumables(id uuid primary key default gen_random_uuid(),production_order_id uuid references production_orders(id),consumable_id uuid references consumables(id),quantity_per_unit numeric(12,3),total_quantity numeric(12,3),planned_price numeric(12,2),planned_total numeric(12,2),comment text);
 create table production_order_operations(id uuid primary key default gen_random_uuid(),production_order_id uuid references production_orders(id),operation_name text,sort_order int,planned_time_min_per_unit numeric(12,4),planned_total_time_min numeric(12,2),price_per_unit numeric(12,2),planned_total_price numeric(12,2),status text,completed_quantity numeric,comment text);
 create table stock_movements(id uuid primary key default gen_random_uuid(),item_type text,product_id uuid,material_id uuid,consumable_id uuid,item_id uuid,quantity numeric,source_document_id uuid);
 create table stock_reservations(id uuid primary key default gen_random_uuid(),source_document_type text,source_document_id uuid,production_order_id uuid references production_orders(id),item_type text,material_id uuid,consumable_id uuid,product_id uuid,item_id uuid,quantity numeric,status text);
 create view stock_available as with stock_ledger as(select item_type,product_id,material_id,consumable_id,item_id,quantity as quantity_on_hand,0::numeric as quantity_reserved from stock_movements union all select item_type,product_id,material_id,consumable_id,item_id,0::numeric,quantity from stock_reservations where status='active') select item_type,product_id,material_id,consumable_id,sum(quantity_on_hand) quantity_on_hand,sum(quantity_reserved) quantity_reserved,sum(quantity_on_hand)-sum(quantity_reserved) quantity_available,item_id from stock_ledger group by item_type,product_id,material_id,consumable_id,item_id;
 create table finance_transactions(id uuid primary key);create table chz_code_orders(id uuid primary key);create table chz_marking_codes(id uuid primary key);
 -- Actual production cost trigger body reproduced from read-only live schema, with original column scales.
 create function calculate_production_material_cost() returns trigger language plpgsql security definer set search_path='public' as $$declare v_factor numeric;begin select coalesce(nullif(m.production_units_per_purchase_unit,0),1) into v_factor from public.materials m where m.id=new.material_id;new.planned_total:=(new.conversion_baseline_kg+(coalesce(new.total_quantity,0)-new.conversion_baseline_metres)/coalesce(v_factor,1))*coalesce(new.planned_price,0);return new;end$$;
 create trigger trg_calculate_production_material_cost before insert or update of material_id,total_quantity,planned_price on production_order_materials for each row execute function calculate_production_material_cost();
 create function recalculate_production_order_cost(p_order_id uuid) returns void language plpgsql security definer set search_path='public' as $$declare v_materials numeric;v_consumables numeric;v_operations numeric;v_time numeric;begin select coalesce(sum(planned_total),0) into v_materials from production_order_materials where production_order_id=p_order_id;select coalesce(sum(planned_total),0) into v_consumables from production_order_consumables where production_order_id=p_order_id;select coalesce(sum(planned_total_price),0),coalesce(sum(planned_total_time_min),0) into v_operations,v_time from production_order_operations where production_order_id=p_order_id;update production_orders set planned_materials_cost=v_materials,planned_consumables_cost=v_consumables,planned_operations_cost=v_operations,planned_total_cost=v_materials+v_consumables+v_operations,planned_time_min=v_time where id=p_order_id;end$$;
 create function recalculate_production_order_cost_trigger() returns trigger language plpgsql security definer set search_path='public' as $$begin perform recalculate_production_order_cost(coalesce(new.production_order_id,old.production_order_id));return coalesce(new,old);end$$;
 create trigger trg_recalculate_production_order_cost_materials after insert or delete or update on production_order_materials for each row execute function recalculate_production_order_cost_trigger();
 create trigger trg_recalculate_production_order_cost_consumables after insert or delete or update on production_order_consumables for each row execute function recalculate_production_order_cost_trigger();
 create trigger trg_recalculate_production_order_cost_operations after insert or delete or update on production_order_operations for each row execute function recalculate_production_order_cost_trigger();`);
 for(const f of ['001_wallet_draft.sql','002_quote_pr_candidate.sql','003_aggregate_report_candidate.sql','004_atomic_pr_pilot.sql'])await db.exec(readFileSync(new URL(f,import.meta.url),'utf8'));
 await db.exec(`insert into products values(${u(1)},true,'bini-black-fixture','Synthetic hat'),(${u(11)},true,'shorts','Synthetic shorts');insert into tech_cards values(${u(2)},${u(1)},true),(${u(12)},${u(11)},true);
 insert into consumables values(${u(3)},.61,true),(${u(4)},.14,true);
 insert into materials values(${u(5)},'кулирка-черный',60,4,true),(${u(6)},'кулирка-черный-рулон-185-190',80,8,true);
 insert into tech_card_materials(tech_card_id,material_id,quantity) values(${u(2)},${u(5)},.25),(${u(2)},${u(5)},.25);
 insert into tech_card_consumables(tech_card_id,consumable_id,quantity) values(${u(2)},${u(3)},1),(${u(2)},${u(4)},1),(${u(12)},${u(4)},1);
 insert into tech_card_operations(tech_card_id,operation_name,sort_order,planned_time_min,price) values(${u(2)},'cut',1,1.1234,1.03),(${u(2)},'pack',2,.2345,2.11);
 insert into chz_product_mappings values(${u(1)},'09999999999990',true,'published'),(${u(11)},'09999999999991',true,'published');
 insert into stock_movements(item_type,material_id,quantity) values('material',${u(5)},1),('material',${u(6)},1);
 insert into stock_movements(item_type,consumable_id,quantity) values('consumable',${u(3)},6),('consumable',${u(4)},6);
 insert into production_orders(id,product_id,tech_card_id,order_number,quantity,status,planned_total_cost,created_at) values(${u(90)},${u(1)},${u(2)},'PR-090000',1,'completed',123.45,now()-interval '2 years');
 insert into chz_wallet_settings values(1,true,now()-interval '1 day',123456,now()-interval '1 day','synthetic');
 insert into chz_wallet_pilot_owner values(1,${u(999)},true);
 insert into chz_marking_rate_evidence(id,group_id,source_kind,source_ref,effective_at,verified_at,unit_kopecks,source_digest) values(${u(8)},1,'official_tariff','synthetic',now()-interval '1 day',now(),62,repeat('a',64));
 insert into chz_marking_product_policy(id,product_id,tech_card_id,revision,product_group_id,marked,consumable_id,verified_gtin_lines,evidence_ref,effective_at,verified_at) values(${u(9)},${u(1)},${u(2)},1,1,true,${u(3)},'[{"gtin":"09999999999990","codesPerUnit":1,"kind":"UNIT","evidenceRef":"synthetic"}]','test',now()-interval '1 day',now()),(${u(19)},${u(11)},${u(12)},1,1,true,null,'[{"gtin":"09999999999991","codesPerUnit":1,"kind":"UNIT","evidenceRef":"synthetic"}]','test',now()-interval '1 day',now());`);
 return db;
}
const quote=async(db,p=1,c=2,n=3)=>(await db.query('select chz_wallet_quote_v1($1::uuid,$2::uuid,$3::numeric) q',[id(p),id(c),n])).rows[0].q;
const row=(num,n=3)=>({product_id:id(1),tech_card_id:id(2),production_plan_item_id:null,order_number:'PR-'+String(num).padStart(6,'0'),quantity:n,status:'draft',comment:'fixture',planned_materials_cost:7.5*n,planned_consumables_cost:.76*n,planned_operations_cost:3.14*n,planned_total_cost:11.4*n,planned_time_min:1.3579*n});
const create=async(db,p,q,r,f='sleeve')=>(await db.query('select chz_wallet_create_order_atomic_v2($1::jsonb,$2::jsonb,$3::uuid,$4::text) result',[JSON.stringify(p),JSON.stringify(q),id(r),f])).rows[0].result;
const counts=async db=>(await db.query("select (select count(*) from production_orders) pr,(select count(*) from production_order_materials) mat,(select count(*) from production_order_consumables) con,(select count(*) from production_order_operations) op,(select count(*) from stock_reservations) res,(select count(*) from stock_movements) mov,(select count(*) from chz_pr_cost_snapshot) snap,(select count(*) from chz_pr_creation_requests) req")).rows[0];
test('atomic full create + live trigger parity, exact idempotency and stock shortage guards',async()=>{
 const db=await setup();try{
 const q=await quote(db),before=await counts(db);
 await assert.rejects(create(db,{...row(1),planned_total_cost:0},q,100),/production_cost_changed/);
 assert.deepEqual(await counts(db),before);
 const result=await create(db,row(1),q,101);assert.equal(result.replayed,false);
 const again=await create(db,row(1),q,101);assert.equal(again.id,result.id);assert.equal(again.replayed,true);
 await assert.rejects(create(db,{...row(1),comment:'changed'},q,101),/request_conflict/);
 assert.deepEqual(await counts(db),{pr:2,mat:2,con:2,op:2,res:4,mov:4,snap:1,req:1});
 const saved=(await db.query('select planned_total_cost,planned_materials_cost,planned_consumables_cost,planned_operations_cost,planned_time_min,materials_reserved_at is not null reserved from production_orders where id=$1',[result.id])).rows[0];
 assert.equal(Number(saved.planned_total_cost),34.2);assert.equal(Number(saved.planned_consumables_cost),2.28);assert.equal(Number(saved.planned_time_min),4.07);assert.equal(saved.reserved,true);
 const old=(await db.query('select planned_total_cost from production_orders where id=$1',[id(90)])).rows[0];assert.equal(Number(old.planned_total_cost),123.45);
 const q4=await quote(db,1,2,4);await assert.rejects(create(db,row(2,4),q4,102),/stock_shortage/);assert.deepEqual(await counts(db),{pr:2,mat:2,con:2,op:2,res:4,mov:4,snap:1,req:1});
 const acl=(await db.query("select has_function_privilege('authenticated','chz_wallet_create_order_atomic_v2(jsonb,jsonb,uuid,text)','execute') b")).rows[0];assert.equal(acl.b,false);
 }finally{await db.close()}
});
test('injected child failure, owner gate, roll ambiguity and virtual cost all fail with zero partial writes',async()=>{
 const db=await setup();try{
 const q=await quote(db),before=await counts(db);
 await db.exec("create function fixture_fail() returns trigger language plpgsql as $$begin raise exception 'injected_child_failure';end$$;create trigger fixture_failure before insert on production_order_operations for each row execute function fixture_fail()");
 await assert.rejects(create(db,row(3),q,103),/injected_child_failure/);assert.deepEqual(await counts(db),before);
 await db.exec('drop trigger fixture_failure on production_order_operations');await assert.rejects(create(db,row(3),q,103,'roll'),/roll_mapping_ambiguous/);assert.deepEqual(await counts(db),before);
 const v=await quote(db,11,12,3);await assert.rejects(create(db,{...row(4),product_id:id(11),tech_card_id:id(12)},v,104),/virtual_marking_requires_separate_cost_route/);
 await db.exec(`update auth.actor set id=${u(998)}`);await assert.rejects(create(db,row(5),q,105),/owner_atomic_pilot_required/);assert.deepEqual(await counts(db),before);
 }finally{await db.close()}
});
test('approved roll source reserves converted roll only, sleeve stock unchanged',async()=>{
 const db=await setup();try{
 await db.exec(`delete from tech_card_materials where id=(select id from tech_card_materials where tech_card_id=${u(2)} limit 1)`);
 const q=await quote(db),p={...row(7),planned_materials_cost:7.5,planned_total_cost:7.5+2.28+9.42};
 const result=await create(db,p,q,107,'roll');
 const reserved=(await db.query("select material_id,quantity from stock_reservations where production_order_id=$1 and item_type='material'",[result.id])).rows;
 assert.equal(reserved.length,1);assert.equal(reserved[0].material_id,id(6));assert.equal(Number(reserved[0].quantity),.09375);
 const stock=(await db.query("select quantity_available from stock_available where material_id=$1",[id(5)])).rows[0];assert.equal(Number(stock.quantity_available),1);
 const saved=(await db.query('select planned_materials_cost from production_orders where id=$1',[result.id])).rows[0];assert.equal(Number(saved.planned_materials_cost),7.5);
 }finally{await db.close()}
});
