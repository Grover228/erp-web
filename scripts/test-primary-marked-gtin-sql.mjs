const {PGlite}=await import(process.env.PGLITE_MODULE||"@electric-sql/pglite");import assert from "node:assert/strict";import {readFileSync} from "node:fs";
const db=new PGlite();await db.waitReady;
try{
 await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create table employees(auth_user_id uuid,app_role text,is_active boolean)");
 await db.exec(readFileSync(new URL("../supabase/migrations/20261228120000_primary_marked_ozon_gtin_reports.sql",import.meta.url),"utf8"));
 const actor="11111111-1111-4111-8111-111111111111",seller="2755428",sha="a".repeat(64);
 await db.query("insert into employees values($1,'admin',true)",[actor]);
 const rows=[{article:"test-a",sku:"1001",gtins:["01234567890123"],tnved:"6505009000",eligible:true},{article:"test-b",sku:"1002",gtins:[],tnved:null,eligible:false}];
 const imp=(x=rows,h=sha,who=actor)=>db.query("select primary_marked_ozon_gtin_report_import($1,$2,$3,$4) id",[seller,who,h,JSON.stringify(x)]);
 await assert.rejects(imp(rows,"x"));await assert.rejects(imp([rows[0],rows[0]]));await assert.rejects(imp(rows,sha,"11111111-1111-4111-8111-111111111112"));console.log("PASS malformed/duplicate/unapproved report blocked");
 const f=await imp(),g=await imp();assert.equal(f.rows[0].id,g.rows[0].id);assert.equal((await db.query("select count(*)::int n from primary_marked_ozon_gtin_reports")).rows[0].n,1);console.log("PASS report exact hash idempotence");
 const r=(await db.query("select has_table_privilege('authenticated','primary_marked_ozon_gtin_reports','SELECT') reader,has_function_privilege('authenticated','primary_marked_ozon_gtin_report_import(text,uuid,text,jsonb)','EXECUTE') writer,valid_until-observed_at=interval '7 days' ttl from primary_marked_ozon_gtin_reports")).rows[0];assert.deepEqual(r,{reader:false,writer:false,ttl:true});console.log("PASS RLS restricted and seven-day source expiry");
 assert.equal((await db.query("select jsonb_array_length(report_rows) n from primary_marked_ozon_gtin_reports")).rows[0].n,2);console.log("PASS full snapshot including unapproved rows preserved");
}catch(e){console.error(e.message);process.exitCode=1}finally{await db.close()}
