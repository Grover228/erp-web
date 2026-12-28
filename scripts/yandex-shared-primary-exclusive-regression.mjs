import fs from "node:fs/promises";
import {createRequire} from "node:module";
import {pathToFileURL} from "node:url";
const req=createRequire(import.meta.url), {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE||req.resolve("@electric-sql/pglite")).href);
const read=path=>fs.readFile(new URL(path,import.meta.url),"utf8");
const [setup,tests]=(await read("./tests/yandex_badge_fbs_fixture.sql")).replace(/^\\set[^\n]*\n/gm,"").split(/^\\ir[^\n]*\n/m);
const db=new PGlite();
try{
 await db.exec(setup);await db.exec(await read("../supabase/migrations/20261225_yandex_badge_fbs_dormant.sql"));
 await db.exec(await read("../supabase/migrations/20261225_yandex_badge_operator_toggle.sql"));
 await db.exec(`alter table items add column name text default 'Шильдик';
 create table shared_fbs_catalog(seller text,article text,item_id uuid,sku text,kind text,enabled boolean,last_agreed_free integer);
 create table ozon_sku_mappings(sku text,article text);
 create table ozon_order_sync_state(seller_client_id text,scheme text,status text,refreshed_at timestamptz,lease_until timestamptz);
 create table ozon_stock_worker_runs(seller_client_id text,mode text,status text,summary jsonb,started_at timestamptz,finished_at timestamptz);`);
 await db.exec(await read("../supabase/migrations/20261228183000_yandex_shared_primary.sql"));
 await db.exec(tests);console.log("Existing exclusive pool SQL fixture still PASS with new migration");
}finally{await db.close()}

const clean=new PGlite();
try{
 await clean.exec(setup);await clean.exec(await read("../supabase/migrations/20261225_yandex_badge_fbs_dormant.sql"));
 await clean.exec(await read("../supabase/migrations/20261225_yandex_badge_operator_toggle.sql"));
 await clean.exec(`alter table items add column name text default 'Шильдик';create table shared_fbs_catalog(seller text,article text,item_id uuid,sku text,kind text,enabled boolean,last_agreed_free integer);create table ozon_sku_mappings(sku text,article text);create table ozon_order_sync_state(seller_client_id text,scheme text,status text,refreshed_at timestamptz,lease_until timestamptz);create table ozon_stock_worker_runs(seller_client_id text,mode text,status text,summary jsonb,started_at timestamptz,finished_at timestamptz);`);
 await clean.exec(await read("../supabase/migrations/20261228183000_yandex_shared_primary.sql"));
 await clean.exec(await read("../supabase/sql/yandex_shared_primary_pre_activation.rollback.sql"));
 await clean.exec(tests);console.log("Pre-activation rollback restored previous exclusive SQL fixture PASS");
}finally{await clean.close()}
