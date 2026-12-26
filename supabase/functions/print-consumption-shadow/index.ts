import {createClient} from "npm:@supabase/supabase-js@2.104.0";
import {activeOwner,requestDays,reportSummary} from "./summary.mjs";
const origins=new Set(["https://streetstream.ru","https://www.streetstream.ru"]);
function reply(req:Request,value:unknown,status=200){const origin=req.headers.get("origin")||"";return new Response(JSON.stringify(value),{status,headers:{...(origins.has(origin)?{"Access-Control-Allow-Origin":origin}:{}),"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization,x-client-info,apikey,content-type","Content-Type":"application/json","Cache-Control":"no-store",Vary:"Origin"}});}
const MAX_ROWS=500;
async function bounded(q:any){const r=await q.limit(MAX_ROWS+1);if(r.error||!Array.isArray(r.data)||!Number.isInteger(r.count)||r.count!==r.data.length||r.count>MAX_ROWS)throw Error("incomplete_source");return r.data;}
async function safe<T>(factory:()=>Promise<T>){try{return await factory()}catch{return null}}
Deno.serve(async req=>{
 if(req.headers.get("origin")&&!origins.has(req.headers.get("origin")!))return reply(req,{error:"scope"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:reply(req,{}).headers});
 if(req.method!=="POST")return reply(req,{error:"method"},405);
 const token=req.headers.get("authorization")||"",url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),ownerId=Deno.env.get("ERP_PRINT_SHADOW_OWNER_ID");
 if(!url||!anon||!service||!ownerId||!/^Bearer \S+$/.test(token))return reply(req,{error:"unavailable"},401);
 try{
  const uc=createClient(url,anon,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
  const user=await uc.auth.getUser();if(user.error||!user.data.user||user.data.user.id!==ownerId)return reply(req,{error:"owner_only"},403);
  const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const employee=await db.from("employees").select("app_role,is_active").eq("auth_user_id",ownerId).limit(2);
  if(employee.error||employee.data?.length!==1||!activeOwner(user.data.user,employee.data[0],ownerId))return reply(req,{error:"owner_only"},403);
  let days:number;
  try{const raw=await req.text();if(raw.length>512)throw Error("too_large");const body=JSON.parse(raw);if(body&&typeof body==="object"&&!Array.isArray(body)&&Object.keys(body).length===1&&body.action==="capability")return reply(req,{readOnly:true,enabled:true});days=requestDays(body);}catch{return reply(req,{error:"invalid_request"},400);}
  const to=new Date(),from=new Date(to.getTime()-days*24*60*60*1000),start=from.toISOString(),end=to.toISOString();
  const [queueRows,confirmationRows,qrLogsCount]=await Promise.all([
   safe(()=>bounded(db.from("print_jobs").select("job_type,status,attempts",{count:"exact"}).gte("created_at",start).lt("created_at",end))),
   safe(()=>bounded(db.from("chz_batch_print_confirmations").select("confirmation_source,codes_count",{count:"exact"}).gte("confirmed_at",start).lt("confirmed_at",end))),
   safe(async()=>{const r=await db.from("production_qr_print_logs").select("id",{head:true,count:"exact"}).gte("printed_at",start).lt("printed_at",end);if(r.error||!Number.isInteger(r.count)||Number(r.count)<0)throw Error("count_missing");return r.count!;})
  ]);
  return reply(req,reportSummary({queueRows,confirmationRows,qrLogsCount,from:start,to:end,days}));
 }catch{return reply(req,{error:"source_not_confirmed"},503);}
});
