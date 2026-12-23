// Prevent new Seller functions from coupling their code to a static key.
import fs from "node:fs";
import path from "node:path";
const root="supabase/functions";
const allowed=new Set(["_shared/ozonSellerCredentials.ts","ozon-api-connections/index.ts"]);
const violations=[];
function scan(dir){
 for(const e of fs.readdirSync(dir,{withFileTypes:true})){
  const abs=path.join(dir,e.name);if(e.isDirectory()){scan(abs);continue;}
  if(!/\.(ts|mjs|js)$/.test(e.name)||e.name.includes(".test."))continue;
  const rel=path.relative(root,abs);const content=fs.readFileSync(abs,"utf8");
  if(!allowed.has(rel)&&/Deno\.env\.get\(\s*["']OZON_API_KEY["']\s*\)/.test(content))violations.push(rel);
 }
}
scan(root);if(violations.length){console.error("Direct Seller key reads:",violations.join(", "));process.exit(1)}
console.log("Seller credential access guard passed.");
