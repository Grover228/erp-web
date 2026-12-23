import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import {createClient} from "npm:@supabase/supabase-js@2.104.0";
import {collectLocality,period30,cronToken} from "./logic.mjs";
import {moscowDay} from "./catalog.mjs";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"};
const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers});
export async function handle(req:Request,scheduled=false){
 if(!scheduled&&req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
 let recordFailure:((code:string)=>Promise<void>)|null=null;
 try{
  const ozonCredentials=await resolveSellerCredentials();
  const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),anon=Deno.env.get("SUPABASE_ANON_KEY"),seller=ozonCredentials.clientId,key=ozonCredentials.apiKey;
  if(!url||!service||!anon||!seller||!key)return reply({error:"configuration_missing"},503);
  const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(12000)})}});
  const body=await req.json().catch(()=>null);
  if(!body||Object.keys(body).length!==1||!["status","sync"].includes(body.action))return reply({error:"invalid_action"},400);
  if(scheduled){
   const candidate=cronToken(req.headers.get("Authorization"));
   if(!candidate)return reply({error:"authentication_required"},401);
   const {data,error}=await db.rpc("ozon_locality_cron_authorized",{candidate});
   if(error||data!==true)return reply({error:"authentication_required"},401);
   if(body.action!=="sync")return reply({error:"invalid_action"},400);
  }else{
   const token=req.headers.get("Authorization")||"";
   if(!/^Bearer\s+\S+$/i.test(token))return reply({error:"authentication_required"},401);
   const user=createClient(url,anon,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
   const {data:a,error:ae}=await user.auth.getUser();
   if(ae||!a.user)return reply({error:"authentication_required"},401);
   const {data:e,error:ee}=await user.from("employees").select("app_role,role").eq("auth_user_id",a.user.id).maybeSingle();
   if(ee||(e?.app_role||e?.role)!=="admin")return reply({error:"admin_required"},403);
  }
  if(body.action==="status"){
   const {data,error}=await db.rpc("ozon_locality_status",{p_seller:seller});
   if(error)throw Error("locality_status_failed");
   return reply(data);
  }
  const day=moscowDay();
  const {data:existing,error:lookupError}=await db.from("ozon_locality_snapshots").select("snapshot_day").eq("seller_client_id",seller).eq("snapshot_day",day).maybeSingle();
  if(lookupError)throw Error("locality_lookup_failed");
  if(existing)return reply({outcome:"already_completed"});
  const state=()=>db.from("ozon_locality_state");
  const token=crypto.randomUUID(),now=new Date();
  const {error:se}=await state().upsert({seller_client_id:seller},{onConflict:"seller_client_id",ignoreDuplicates:true});
  if(se)throw Error("state_init_failed");
  const {data:claim,error:ce}=await state().update({lease_token:token,lease_until:new Date(now.getTime()+240000).toISOString(),attempt_at:now.toISOString(),status:"running",error_summary:null}).eq("seller_client_id",seller).or("lease_until.is.null,lease_until.lt."+now.toISOString()).select("lease_token").maybeSingle();
  if(ce)throw Error("locality_lease_failed");
  if(!claim)return reply({outcome:"in_progress"});
  recordFailure=async(code)=>{const {error}=await state().update({status:"failed",error_summary:code,lease_token:null,lease_until:null}).eq("seller_client_id",seller).eq("lease_token",token);if(error)throw Error("locality_failure_record_failed");};
  const deadline=Date.now()+85000;
  async function request(path:string,payload:unknown){
   for(let attempt=0;attempt<2;attempt++){
    if(Date.now()+1000>=deadline)throw Error("locality_deadline");
    let response:Response;
    try{response=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":seller!,"Api-Key":key!,"Content-Type":"application/json"},body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(Math.min(12000,deadline-Date.now()))});}
    catch{if(attempt===0&&Date.now()+6000<deadline){await new Promise(r=>setTimeout(r,5000));continue;}throw Error("ozon_transport_failed");}
    if(response.ok){try{return await response.json();}catch{throw Error("ozon_invalid_json");}}
    const retry=[429,500,502,503,504].includes(response.status);
    const h=response.headers.get("Retry-After"),seconds=h&&/^\d+$/.test(h)?Number(h)*1000:0,date=h?Date.parse(h):NaN,delay=Math.max(5000,seconds,Number.isFinite(date)?date-Date.now():0);
    if(!retry||attempt===1||Date.now()+delay+1000>=deadline)throw Error("ozon_http_"+response.status);
    await response.body?.cancel().catch(()=>{});await new Promise(r=>setTimeout(r,delay));
   }
   throw Error("ozon_request_failed");
  }
  const snapshot=await collectLocality(request,now);
  if(Date.now()+1000>=deadline)throw Error("locality_deadline");
  const {data,error}=await db.rpc("ozon_locality_publish",{p_seller:seller,p_lease:token,p_day:day,p_payload:snapshot});
  if(error||data!==1)throw Error("locality_publish_failed");
  recordFailure=null;
  return reply({outcome:"completed",rows:snapshot.rows.length});
 }catch(e){
  const raw=e instanceof Error?e.message:"locality_sync_failed",code=/^[a-z0-9_]{1,80}$/.test(raw)?raw:"locality_sync_failed";
  let recorded=true;if(recordFailure)try{await recordFailure(code)}catch{recorded=false;}
  return reply({error:code,recorded},502);
 }
}
