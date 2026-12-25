import {createClient} from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"private, no-store, max-age=0","X-Content-Type-Options":"nosniff"};
const response=(status:number,error:string)=>new Response(JSON.stringify({error}),{status,headers:{...cors,"Content-Type":"application/json"}});
const BUCKET="garment-constructor-private",PATH="v1/streetstream-constructor.json",MAX=4*1024*1024;
Deno.serve(async req=>{
  if(req.method==="OPTIONS")return new Response(null,{headers:cors});
  if(req.method!=="POST")return response(405,"method");
  try{
    const bearer=req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if(!bearer)return response(401,"auth");
    const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:{user},error:authError}=await db.auth.getUser(bearer);
    if(authError||!user)return response(401,"auth");
    const {data:employees,error:employeeError}=await db.from("employees").select("app_role,is_active").eq("auth_user_id",user.id).limit(2);
    if(employeeError)return response(503,"rights_unavailable");
    if(employees?.length!==1||employees[0].app_role!=="admin"||employees[0].is_active!==true)return response(403,"forbidden");
    const body=await req.json();
    if(body?.action!=="read_v1")return response(400,"action");
    // Fixed object path only, never arbitrary paths or public/signed URLs.
    const {data:bucket,error:bucketError}=await db.storage.getBucket(BUCKET);
    if(bucketError||!bucket||bucket.public!==false)return response(503,"private_store_unavailable");
    const {data:file,error:fileError}=await db.storage.from(BUCKET).download(PATH);
    if(fileError||!file||file.size>MAX||file.size<2)return response(503,"file_unavailable");
    const bytes=await file.arrayBuffer();
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
    if(digest!=="a887a60ea6f50fac7f050de0a45151d1fadf58061db1414b808f2ec74f2f9be7")return response(503,"unverified_file");
    return new Response(bytes,{headers:{...cors,"Content-Type":"application/json; charset=utf-8"}});
  }catch{return response(503,"unavailable");}
});
