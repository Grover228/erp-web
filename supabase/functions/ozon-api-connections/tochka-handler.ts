import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {handleConnection,resolveVerifiedIdentity} from "./tochka-logic.mjs";
import {certs} from "./tochka-ca.ts";
import {createBankTransport} from "./tochka-bank-transport.mjs";
const origins=new Set(["https://streetstream.ru","https://www.streetstream.ru"]);
const env=(name:string)=>Deno.env.get(name)||"";
const fail=(code:string,status:number)=>Object.assign(new Error(code),{code,status});
export async function handleTochkaRequest(req:Request){
 const origin=req.headers.get("origin")||"";
 const headers={"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, private","Vary":"Origin",
 ...(origins.has(origin)?{"Access-Control-Allow-Origin":origin}:{}),"Access-Control-Allow-Methods":"POST,OPTIONS",
 "Access-Control-Allow-Headers":"authorization,apikey,x-client-info,content-type,x-erp-connection-provider"};
 const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers});
 if(!origins.has(origin))return reply(403,{ok:false,code:"invalid_origin"});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply(405,{ok:false,code:"invalid_request"});
 const bank=createBankTransport(certs,(options)=>Deno.createHttpClient(options),fetch);
 try{
 const auth=req.headers.get("authorization")||"";
 if(!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(auth))return reply(401,{ok:false,code:"auth_required"});
 const server=createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
 const user=createClient(env("SUPABASE_URL"),env("SUPABASE_ANON_KEY"),{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
 let expectedTaxCode="";
 const result=await handleConnection(req,{
  get expectedTaxCode(){return expectedTaxCode},fetcher:bank.fetch,
  // Explicit owner action only; no automatic call, no payment route.
  cashboxEnabled:true,
  getCashboxContext:async(id:string)=>{const {data,error}=await server.rpc("tochka_acquiring_cashbox_context",{p_expected_id:id});if(error||!data)throw fail("storage_unavailable",503);return data;},
  authorize:async()=>{
   const {data,error}=await user.auth.getUser();if(error||!data.user)return 401;
   const [admins,ownerEvidence,sellerEvidence]=await Promise.all([
    server.from("employees").select("auth_user_id,app_role,is_active",{count:"exact"}).eq("app_role","admin").eq("is_active",true).limit(2),
    server.from("chz_mod_registration_attempts").select("owner_id",{count:"exact"}).eq("product_group","lp").limit(100),
    server.from("edo_lite_supply_upd").select("seller_inn",{count:"exact"}).eq("status","sent").not("returned_hash","is",null).not("edo_id","is",null).not("signing_actor","is",null).limit(100),
   ]);
   if(admins.error||ownerEvidence.error||sellerEvidence.error)return 403;
   const identity=resolveVerifiedIdentity(data.user.id,admins,ownerEvidence,sellerEvidence);
   if(!identity)return 403;
   expectedTaxCode=identity.taxCode;return 200;
  },
  getStatus:async()=>{
   const {data,error}=await server.from("tochka_acquiring_key_versions").select("id,verified_at,merchant_count").eq("state","verified").maybeSingle();
   if(error)throw fail("storage_unavailable",503);return data;
  },
  save:async(secret:unknown,expectedId:string|null)=>{
   const {data,error}=await server.rpc("tochka_acquiring_stage",{p_secret:secret,p_expected_id:expectedId});
   if(error)throw fail(error.code==="40001"?"connection_changed":"storage_unavailable",error.code==="40001"?409:503);
   return data;
  }
 });
 return reply(result.status,result.body);
 }catch{return reply(503,{ok:false,code:"storage_unavailable"})}finally{bank.close()}
}
