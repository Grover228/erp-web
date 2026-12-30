import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import { handleConnection } from "./logic.mjs";
import vkUser from "./vk-user-oauth-route.ts";
import vk from "./vk-connection-route.ts";
import {handleTochkaRequest} from "./tochka-handler.ts";
import {isTochkaRequest} from "./tochka-dispatch.mjs";
import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,x-client-info,content-type,x-erp-connection-provider","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Content-Type":"application/json; charset=utf-8"};
Deno.serve(async (req: Request)=>{
 const routes=new URL(req.url).searchParams.getAll("route");if(routes.length===1&&routes[0]==="vk-user-oauth")return vkUser(req);if(routes.length===1&&routes[0]==="vk-connection")return vk(req);
 if(await isTochkaRequest(req))return handleTochkaRequest(req);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 const url=Deno.env.get("SUPABASE_URL")!;
 const userClient=createClient(url,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:req.headers.get("Authorization")||""}},auth:{persistSession:false,autoRefreshToken:false}});
 const server=createClient(url,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
 const result=await handleConnection(req,{
  expectedSellerId:Deno.env.get("OZON_CLIENT_ID"),
  authorize:async()=>{
   const {data,error}=await userClient.auth.getUser();
   if(error||!data.user)return 401;
   const {data:employee,error:roleError}=await userClient.from("employees").select("app_role,role").eq("auth_user_id",data.user.id).maybeSingle();
   return !roleError&&(employee?.app_role||employee?.role)==="admin"?200:403;
  },
  status:async()=>{
   const {data,error}=await server.from("ozon_api_connection_versions").select("id,provider,expiry,status,verified_at,created_at").order("created_at",{ascending:false}).limit(20);
   if(error)throw Error("status");
   return {versions:data,legacySellerConfigured:!!(Deno.env.get("OZON_CLIENT_ID")&&Deno.env.get("OZON_API_KEY")),legacySellerExpiry:"2027-01-10"};
  },
  stage:async(c:{provider:string,clientId:string,secret:string,expiry:string|null})=>{
   const {data,error}=await server.rpc("ozon_api_stage",{p_provider:c.provider,p_client_id:c.clientId,p_secret:c.secret,p_expiry:c.expiry});
   if(error||!data)throw Error("stage");return data;
  },
  activatePerformance:async(id:string)=>{const {error}=await server.rpc("ozon_api_activate_performance",{p_id:id});if(error)throw Error("activation");},
  currentSeller:async()=>{
   const {data,error}=await server.from("ozon_api_connection_versions").select("id").eq("provider","seller").eq("status","active").maybeSingle();
   if(error)throw Error("active seller");
   return {id:data?.id??null,credentials:await resolveSellerCredentials()};
  },
  readSellerCandidate:async(id:string)=>{
   const {data,error}=await server.rpc("ozon_api_read_seller_candidate",{p_id:id});
   if(error)throw Error("candidate lookup");return data;
  },
  activateSeller:async(id:string,previous:string|null,expiry:string)=>{const {error}=await server.rpc("ozon_api_activate_seller",{p_id:id,p_expected_active:previous,p_expiry:expiry});if(error)throw Error("activation");},
  rollbackSeller:async(id:string,previous:string|null)=>{const {error}=await server.rpc("ozon_api_rollback_seller",{p_failed:id,p_previous:previous});if(error)throw Error("rollback");},

 });
 return new Response(JSON.stringify(result.body),{status:result.status,headers});
});
