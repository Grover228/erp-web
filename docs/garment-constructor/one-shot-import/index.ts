// TEMPORARY BOOTSTRAP ONLY. NOT included under supabase/functions; never deploy by CI.
// Deploy into the NEW garment-constructor-readonly slot only after owner approval,
// then replace this entrypoint with the final read-only source immediately after verified import.
import {createClient} from "npm:@supabase/supabase-js@2";
import {importOne,EXPECTED_BYTES} from "./importCore.mjs";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, x-garment-import","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Type":"application/json"};
const out=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:cors});
Deno.serve(async req=>{
  if(req.method==="OPTIONS")return new Response(null,{headers:cors});
  if(req.method!=="POST"||req.headers.get("x-garment-import")!=="CONFIRM-PRIVATE-BUCKET-V1")return out(405,{error:"temporary_bootstrap_only"});
  try{
    const bearer=req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if(!bearer)return out(401,{error:"auth"});
    const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:{user},error}=await db.auth.getUser(bearer);
    if(error||!user)return out(401,{error:"auth"});
    const employee=await db.from("employees").select("app_role,is_active").eq("auth_user_id",user.id).limit(2);
    if(employee.error)return out(503,{error:"rights_unavailable"});
    if(employee.data?.length!==1||employee.data[0].app_role!=="admin"||employee.data[0].is_active!==true)return out(403,{error:"forbidden"});
    // Read bounded raw bytes, not text or user-controlled object names.
    const reader=req.body?.getReader();if(!reader)return out(400,{error:"empty"});
    const bytes=new Uint8Array(EXPECTED_BYTES);let offset=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;if(offset+value.length>bytes.length){await reader.cancel();return out(400,{error:"unexpected_size"});}bytes.set(value,offset);offset+=value.length;}}finally{reader.releaseLock();}
    if(offset!==EXPECTED_BYTES)return out(400,{error:"unexpected_size"});
    return out(200,await importOne(db.storage,bytes,{apply:true}));
  }catch{return out(503,{error:"import_unconfirmed"});}
});
