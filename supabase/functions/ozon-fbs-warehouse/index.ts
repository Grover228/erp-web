import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {readWarehouses,readWarehouseStock} from "./logic.mjs";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
 try{
  const token=req.headers.get("Authorization")||"";
  if(!/^Bearer\s+\S+$/i.test(token))return reply({error:"authentication_required"},401);
  const user=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data:a,error:ae}=await user.auth.getUser();if(ae||!a.user)return reply({error:"authentication_required"},401);
  const {data:e,error:ee}=await user.from("employees").select("app_role,role").eq("auth_user_id",a.user.id).maybeSingle();
  if(ee||(e?.app_role||e?.role)!=="admin")return reply({error:"admin_required"},403);
  const b=await req.json().catch(()=>null);
  if(!b||typeof b!=="object"||!["warehouses","stocks"].includes(b.action)||Object.keys(b).some(k=>!["action","warehouseId"].includes(k)))return reply({error:"invalid_action"},400);
  if(b.action==="stocks"&&(typeof b.warehouseId!=="string"||!/^[1-9][0-9]{0,19}$/.test(b.warehouseId)))return reply({error:"invalid_warehouse_id"},400);
  const client=Deno.env.get("OZON_CLIENT_ID"),key=Deno.env.get("OZON_API_KEY");if(!client||!key)return reply({error:"credentials_missing"},503);
  const deadline=Date.now()+45000;
  async function call(path:string,payload:unknown){
   if(!["/v2/warehouse/list","/v1/product/info/warehouse/stocks"].includes(path))throw Error("read_only");
   if(Date.now()>deadline)throw Error("timeout");
   const r=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":client!,"Api-Key":key!,"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000),redirect:"error"});
   if(!r.ok)throw Error("ozon_http_"+r.status);
   return await r.json();
  }
  if(b.action==="warehouses")return reply({warehouses:await readWarehouses(call),complete:true});
  return reply(await readWarehouseStock(call,b.warehouseId));
 }catch(e){const code=e instanceof Error&&/^[a-z0-9_]{1,80}$/.test(e.message)?e.message:"warehouse_read_failed";return reply({error:code},502);}
});
