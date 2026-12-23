import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {readWarehouses,readWarehouseStock,collectOpeningStock} from "./logic.mjs";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
 let stage="authentication";
 try{
  const token=req.headers.get("Authorization")||"";
  if(!/^Bearer\s+\S+$/i.test(token))return reply({error:"authentication_required"},401);
  const user=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data:a,error:ae}=await user.auth.getUser();if(ae||!a.user)return reply({error:"authentication_required"},401);
  const {data:e,error:ee}=await user.from("employees").select("app_role,role").eq("auth_user_id",a.user.id).maybeSingle();
  if(ee||(e?.app_role||e?.role)!=="admin")return reply({error:"admin_required"},403);
  const b=await req.json().catch(()=>null);
  if(!b||typeof b!=="object"||!["warehouses","stocks","capture_opening","opening_status","publication_preview","publication_status"].includes(b.action)||Object.keys(b).some(k=>!["action","warehouseId"].includes(k)))return reply({error:"invalid_action"},400);
  if(["stocks","capture_opening"].includes(b.action)&&(typeof b.warehouseId!=="string"||!/^[1-9][0-9]{0,19}$/.test(b.warehouseId)))return reply({error:"invalid_warehouse_id"},400);
  const ozonCredentials=await resolveSellerCredentials();
  const client=ozonCredentials.clientId,key=ozonCredentials.apiKey;if(!client||!key)return reply({error:"credentials_missing"},503);
  const deadline=Date.now()+45000;
  if(b.action==="publication_preview"||b.action==="publication_status"||b.action==="opening_status"||b.action==="capture_opening"){
   const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
   if(!service)return reply({error:"configuration_missing"},503);
   const admin=createClient(Deno.env.get("SUPABASE_URL")!,service,{auth:{persistSession:false,autoRefreshToken:false}});
   if(b.action==="publication_status"||b.action==="publication_preview"){
    stage="publication";
    if(b.action==="publication_preview"){
     const {data:base,error:be}=await admin.from("ozon_stock_cutover_baselines").select("snapshot_id").eq("seller_client_id",client).maybeSingle();
     if(be||!base)throw Error("opening_baseline_missing");
     const {data:s,error:se}=await admin.from("ozon_opening_stock_snapshots").select("warehouse_id").eq("id",base.snapshot_id).maybeSingle();
     if(se||!s)throw Error("opening_snapshot_missing");
     const remote=await readWarehouseStock(call,s.warehouse_id);
     const {error}=await admin.rpc("ozon_fbs_publish_preview",{p_seller:client,p_remote:remote});
     if(error)throw Error(/^[a-z0-9_]{1,80}$/.test(error.message)?error.message:"publication_preview_failed");
    }
    const {data,error}=await admin.rpc("ozon_fbs_publish_status",{p_seller:client});
    if(error)throw Error("publication_status_failed");return reply(data);
   }
   if(b.action==="opening_status"){
    const {data,error}=await admin.from("ozon_opening_stock_snapshots").select("id,created_at,warehouse_id,legacy_end,summary,issues").eq("seller_client_id",client).order("created_at",{ascending:false}).limit(1).maybeSingle();
    if(error)throw Error("opening_snapshot_read_failed");
    return reply({latest:data});
   }
   stage="capture";
   const capture=await collectOpeningStock(call,b.warehouseId);
   stage="report";
   const {data:report,error:re}=await admin.rpc("ozon_cutover_preview",{p_seller:client,p_to:new Date(Date.now()-86400000).toISOString().slice(0,10)});
   if(re||report?.testOnly!==true)throw Error("opening_cutover_unavailable");
   stage="save";
   const {data,error}=await admin.from("ozon_opening_stock_snapshots").insert({seller_client_id:client,warehouse_id:capture.warehouse.id,created_by:a.user.id,source_started_at:capture.startedAt,source_fetched_at:capture.fetchedAt,legacy_end:report.legacyEnd,report_to:report.to,summary:capture.summary,issues:capture.issues,remote_snapshot:capture,cutover_snapshot:report}).select("id,created_at,warehouse_id,legacy_end,summary,issues").single();
   if(error){console.error("opening_snapshot_db",error.code||"unknown");throw Error("opening_snapshot_save_failed");}
   return reply({latest:data});
  }
  async function call(path:string,payload:unknown){
   if(!["/v2/warehouse/list","/v1/product/info/warehouse/stocks","/v4/product/info/stocks"].includes(path))throw Error("read_only");
   if(Date.now()>deadline)throw Error("timeout");
   const r=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":client!,"Api-Key":key!,"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000),redirect:"error"});
   if(!r.ok){console.warn("ozon_stock_http",path,r.status);throw Error("ozon_http_"+r.status); }
   return await r.json();
  }
  if(b.action==="warehouses")return reply({warehouses:await readWarehouses(call),complete:true});
  return reply(await readWarehouseStock(call,b.warehouseId));
 }catch(e){const code=e instanceof Error&&/^[a-z0-9_]{1,80}$/.test(e.message)?e.message:"warehouse_read_failed";console.warn("ozon_opening_error",stage,code);return reply({error:code,stage},502);}
});
