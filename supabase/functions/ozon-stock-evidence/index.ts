import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {readReturns,reviewReturns,readActs} from "./logic.mjs";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
 try{
  const token=req.headers.get("Authorization")||"";
  if(!/^Bearer\s+\S+$/i.test(token))return reply({error:"authentication_required"},401);
  const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!;
  const user=createClient(url,anon,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data:a,error:ae}=await user.auth.getUser();if(ae||!a.user)return reply({error:"authentication_required"},401);
  const {data:e,error:ee}=await user.from("employees").select("app_role,role").eq("auth_user_id",a.user.id).maybeSingle();
  if(ee||(e?.app_role||e?.role)!=="admin")return reply({error:"admin_required"},403);
  const b=await req.json().catch(()=>null);
  if(!b||!["returns","supplies","acts","confirm_return"].includes(b.action))return reply({error:"invalid_action"},400);
  const ozonCredentials=await resolveSellerCredentials();
  const client=ozonCredentials.clientId,key=ozonCredentials.apiKey,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!client||!key||!service)return reply({error:"credentials_missing"},503);
  const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const deadline=Date.now()+45000;
  async function call(path:string,payload:unknown){
   if(!["/v1/returns/list","/v1/supply-order/act/summary/get","/v1/supply-order/act/product/get"].includes(path))throw Error("read_only");
   if(Date.now()>deadline)throw Error("timeout");
   const r=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":client!,"Api-Key":key!,"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000),redirect:"error"});
   if(!r.ok)throw Error("ozon_http_"+r.status);return await r.json();
  }
  const select="draft_id,order_id,supply_id,kanban_stage,ozon_state,archived,status";
  if(b.action==="supplies"){
   const r=await db.from("ozon_fbo_drafts").select(select,{count:"exact"}).not("order_id","is",null).not("supply_id","is",null).order("created_at",{ascending:false}).limit(1000);
   if(r.error||r.count!==r.data?.length)throw Error("supplies_incomplete");return reply({supplies:r.data,testOnly:true});
  }
  if(b.action==="acts"){
   if(typeof b.draftId!=="string"||!/^[1-9][0-9]{0,15}$/.test(b.draftId))return reply({error:"invalid_draft"},400);
   const r=await db.from("ozon_fbo_drafts").select(select).eq("draft_id",b.draftId).maybeSingle();
   if(r.error||!r.data?.order_id||!r.data?.supply_id)return reply({error:"supply_not_found"},404);
   return reply({data:await readActs(call,r.data.order_id,r.data.supply_id),supply:r.data,testOnly:true});
  }
  if(typeof b.from!=="string"||typeof b.to!=="string")return reply({error:"invalid_period"},400);
  const rows=await readReturns(call,b.from,b.to);
  if(b.action==="confirm_return"){
   // Fresh API data, no client-controlled quantities or status. Human confirms usable receipt.
   if(b.confirmedUsable!==true||typeof b.returnId!=="string"||typeof b.expected!=="object"||!b.expected)return reply({error:"physical_confirmation_required"},400);
   const row=rows.find(r=>r.id===b.returnId);
   if(!row||["sku","article","scheme","posting","quantity","status","changedAt"].some(k=>(row as any)[k]!==b.expected[k]))return reply({error:"return_evidence_changed"},409);
   const destination=row.scheme==="FBS"?"PRIMARY":"OZON_FBO";
   const {data,error}=await db.rpc("ozon_credit_confirmed_return",{p_seller:client,p_evidence:{...row,fetchedAt:new Date().toISOString(),confirmedUsable:true,destination},p_confirmed_by:a.user.id});
   if(error){const code=/^[a-z0-9_]{1,80}$/.test(error.message||"")?error.message:"return_posting_failed";return reply({error:code},409);}
   return reply({receipt:data});
  }
  const posted=[];
  for(let i=0;i<rows.length;i+=50){
   const ids=[...new Set(rows.slice(i,i+50).map(x=>x.posting))];
   const r=await db.from("ozon_stock_posted_operations").select("scheme,posting_number,action,products",{count:"exact"}).eq("seller_client_id",client).eq("action","debit").in("posting_number",ids);
   if(r.error||r.count!==r.data?.length)throw Error("posted_read_incomplete");for(const x of r.data||[])if(!posted.some(p=>p.scheme===x.scheme&&p.posting_number===x.posting_number))posted.push(x);
  }
  const {data:control,error:ce}=await db.from("ozon_stock_posting_control").select("enabled").eq("seller_client_id",client).maybeSingle();
  if(ce)throw Error("posting_control_read_failed");
  const receipts=[];
  for(let i=0;i<rows.length;i+=50){const ids=rows.slice(i,i+50).map(x=>x.id);const r=await db.from("ozon_stock_return_receipts").select("return_id,quantity,confirmed_at",{count:"exact"}).eq("seller_client_id",client).in("return_id",ids);if(r.error||r.count!==r.data?.length)throw Error("return_receipt_read_failed");receipts.push(...r.data);}
  return reply({rows:reviewReturns(rows,posted).map(r=>({...r,receipt:receipts.find(x=>x.return_id===r.id)||null})),postingEnabled:control?.enabled===true,testOnly:true,fetchedAt:new Date().toISOString()});
 }catch(e){const code=e instanceof Error&&/^[a-z0-9_]{1,80}$/.test(e.message)?e.message:"evidence_read_failed";return reply({error:code},502);}
});
