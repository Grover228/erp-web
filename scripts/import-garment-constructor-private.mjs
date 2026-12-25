// Default is offline verification. No network or credential use unless --inspect or --apply.
import {readFile} from "node:fs/promises";
import {createClient} from "@supabase/supabase-js";
import {importOne,verifyBytes,EXPECTED_BYTES,EXPECTED_SHA} from "../docs/garment-constructor/one-shot-import/importCore.mjs";
const args=process.argv.slice(2);
const path=args[0], mode=args[1]||"--offline";
const validMode=["--offline","--inspect","--apply"].includes(mode);
if(!path||!validMode||args.length>(mode==="--apply"?3:2))throw Error("Usage: node scripts/import-garment-constructor-private.mjs <asset.json> [--offline|--inspect|--apply CONFIRM-PRIVATE-BUCKET-V1]");
try{
  const bytes=await readFile(path);await verifyBytes(bytes);
  if(mode==="--offline"){console.log(JSON.stringify({status:"offline_verified",bytes:EXPECTED_BYTES,sha256:EXPECTED_SHA}));process.exit(0);}
  if(mode==="--apply"&&args[2]!=="CONFIRM-PRIVATE-BUCKET-V1")throw Error("explicit_confirmation_required");
  if(process.env.SUPABASE_URL!=="https://jjwmaibsqdaofilxuvaw.supabase.co"||!process.env.SUPABASE_SERVICE_ROLE_KEY)throw Error("exact_project_and_service_credentials_required");
  const client=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  console.log(JSON.stringify(await importOne(client.storage,bytes,{apply:mode==="--apply"})));
}catch(e){console.error("Import stopped:",e?.code||["explicit_confirmation_required","exact_project_and_service_credentials_required"].includes(e?.message)&&e.message||"verification_failed");process.exitCode=1;}
