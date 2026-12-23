import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { processCatalog } from "./logic.mjs";

const headers = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Content-Type":"application/json"};
const json = (body: unknown, status=200) => new Response(JSON.stringify(body),{status,headers});
Deno.serve(async (req: Request) => {
  if(req.method==="OPTIONS") return new Response(null,{headers});
  if(req.method!=="POST") return json({error:"Method not allowed"},405);
  try {
    const url=Deno.env.get("SUPABASE_URL");
    const anon=Deno.env.get("SUPABASE_ANON_KEY");
    const ozonCredentials=await resolveSellerCredentials();
    const clientId=ozonCredentials.clientId;
    const key=ozonCredentials.apiKey;
    if(!url||!anon||!clientId||!key) return json({error:"Не заданы серверные настройки Ozon"},503);
    const userDb=createClient(url,anon,{global:{headers:{Authorization:req.headers.get("Authorization")||""}}});
    const {data:auth,error:authError}=await userDb.auth.getUser();
    if(authError||!auth.user) return json({error:"Требуется вход в ERP"},401);
    const {data:employee,error:employeeError}=await userDb.from("employees").select("app_role,role").eq("auth_user_id",auth.user.id).maybeSingle();
    if(employeeError||(employee?.app_role||employee?.role)!=="admin") return json({error:"Только администратор ERP"},403);
    const body=await req.json().catch(()=>null);
    if(body?.action!=="status"&&body?.action!=="disable_all") return json({error:"Неизвестное действие"},400);
    if(body.action==="disable_all"&&body.confirm!=="DISABLE_AUTO_ADD_ONLY") return json({error:"Не подтверждено отключение автодобавления"},400);
    const api=async(path: string,payload: unknown)=>{
      const res=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":clientId,"Api-Key":key,"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
      if(!res.ok) throw Error("Ozon "+path+": HTTP "+res.status);
      return await res.json();
    };
    return json(await processCatalog(api,body.action));
  } catch(error) {
    console.error("Ozon auto-add opt-out failed",error instanceof Error?error.message:"unknown");
    return json({error:error instanceof Error?error.message:"Ошибка Ozon"},502);
  }
});
