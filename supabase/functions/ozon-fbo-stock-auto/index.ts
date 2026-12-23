import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {readFbo} from "./logic.mjs";
const reply=(b:object,status=200)=>Response.json(b,{status,headers:{"Cache-Control":"no-store"}});
Deno.serve(async req=>{
 if(req.method!=="POST")return reply({error:"method"},405);
 const token=(req.headers.get("Authorization")||"").match(/^Bearer ([a-f0-9]{64})$/)?.[1];if(!token)return reply({error:"unauthorized"},401);
 const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
 const r=await db.rpc("ozon_stock_cron_authorized",{candidate:token});if(r.error||r.data!==true)return reply({error:"unauthorized"},401);
 const action=(await req.json().catch(()=>null))?.action;if(!["read_fbo","reconcile_fbo"].includes(action))return reply({error:"invalid_action"},400);
 const ozonCredentials=await resolveSellerCredentials();
 const seller=ozonCredentials.clientId,key=ozonCredentials.apiKey;if(seller!=="2755428"||!key)return reply({error:"seller_configuration"},503);
 try{
 const result=await readFbo(async(path:string,body:unknown)=>{
 if(path!=="/v4/product/info/stocks")throw Error("read_scope");
 const r=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":seller,"Api-Key":key,"Content-Type":"application/json"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(9000)});
 if(!r.ok)throw Error("ozon_http_"+r.status);return r.json();
 });if(action==="read_fbo")return reply(result);
 const applied=await db.rpc("ozon_reconcile_fbo_snapshot",{p_seller:seller,p_snapshot:result,p_apply:true});if(applied.error)throw Error(applied.error.message);return reply(applied.data);
 }catch(e){return reply({error:e instanceof Error&&/^[a-z0-9_]{1,80}$/.test(e.message)?e.message:"read_failed"},502);}
});