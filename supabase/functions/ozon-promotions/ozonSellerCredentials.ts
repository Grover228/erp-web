import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import { resolveSeller } from "./ozonSellerCredentialsLogic.mjs";
export async function resolveSellerCredentials(){
 return resolveSeller(async()=>{
  const server=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await server.rpc("ozon_api_resolve_seller");
  if(error)throw Error("credential resolver unavailable");
  return data;
 },()=>({clientId:Deno.env.get("OZON_CLIENT_ID"),apiKey:Deno.env.get("OZON_API_KEY")}));
}
