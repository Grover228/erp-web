import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {loadAds,loadPhrases} from "./logic.mjs";
import {isPilotOwner,pauseSal001Pilot} from "./pilot-pause.mjs";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,x-client-info,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Content-Type":"application/json"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return json({error:"method_not_allowed"},405);
 try{
  const url=Deno.env.get("SUPABASE_URL")!;
  const user=createClient(url,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:req.headers.get("Authorization")||""}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await user.auth.getUser();
  if(error||!data.user)return json({error:"authentication_required"},401);
  const {data:employee,error:roleError}=await user.from("employees").select("app_role,role,is_active").eq("auth_user_id",data.user.id).maybeSingle();
  if(roleError||(employee?.app_role||employee?.role)!=="admin")return json({error:"admin_required"},403);
  const body=await req.json();
  const pilot=["sal001_pause_preview","sal001_pause_confirm"].includes(body.action);
  if(!pilot&&!["report","phrases"].includes(body.action))return json({error:"unsupported_action"},400);
  if(pilot&&!(await isPilotOwner(data.user.id,employee)))return json({error:"owner_only"},403);
  const server=createClient(url,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:creds,error:resolveError}=await server.rpc("ozon_api_resolve",{p_provider:"performance"});
  if(resolveError)return json({error:"connection_unavailable"},503);
  return json(await (pilot?pauseSal001Pilot(body,creds):body.action==="phrases"?loadPhrases(body,creds):loadAds(body,creds)));
 }catch{return json({error:"advertising_report_unavailable"},502);}
});
