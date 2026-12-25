// Disposable in-memory PostgreSQL WASM runner; deliberately has no database URL.
import fs from "node:fs/promises";
import {createRequire} from "node:module";
import {pathToFileURL} from "node:url";
const load=createRequire(import.meta.url);
const path=process.env.PGLITE_MODULE||load.resolve("@electric-sql/pglite");
const {PGlite}=await import(pathToFileURL(path).href);
const fixture=await fs.readFile(new URL("./tests/yandex_badge_fbs_fixture.sql",import.meta.url),"utf8");
const migration=await fs.readFile(new URL("../supabase/migrations/20261225_yandex_badge_fbs_dormant.sql",import.meta.url),"utf8");
const [setup,tests]=fixture.replace(/^\\set[^\n]*\n/gm,"").split(/^\\ir[^\n]*\n/m);
const db=new PGlite();
try{for(const [name,sql] of [["setup",setup],["migration",migration],["assertions",tests]]){try{const result=await db.exec(sql);console.log(name,"PASS",result.length)}catch(e){console.error(name,"FAIL",e.message,"position",e.position,"where",e.where);process.exitCode=1;break}}if(!process.exitCode)console.log("PGlite full PostgreSQL fixture PASS");}
finally{await db.close();}
