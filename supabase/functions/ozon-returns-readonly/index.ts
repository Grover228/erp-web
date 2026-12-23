import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
const reply=(b:unknown,status=200)=>Response.json(b,{status,headers:{"Cache-Control":"no-store"}});
Deno.serve(async req=>{
 if(req.method!=="POST")return reply({error:"method"},405);
 const token=(req.headers.get("Authorization")||"").match(/^Bearer ([a-f0-9]{64})$/)?.[1];if(!token)return reply({error:"unauthorized"},401);
 const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
 const auth=await db.rpc("ozon_stock_cron_authorized",{candidate:token});if(auth.error||auth.data!==true)return reply({error:"unauthorized"},401);
 const body=await req.json().catch(()=>null);if(!["read_returns","sync_returns"].includes(body?.action))return reply({error:"invalid_action"},400);
 const ozonCredentials=await resolveSellerCredentials();
 const seller=ozonCredentials.clientId,key=ozonCredentials.apiKey;if(seller!=="2755428"||!key)return reply({error:"seller_configuration"},503);
 const from=body.from,to=body.to;if(typeof from!=="string"||typeof to!=="string"||!Number.isFinite(Date.parse(from))||!Number.isFinite(Date.parse(to))||Date.parse(to)<Date.parse(from)||Date.parse(to)-Date.parse(from)>100*86400000||Date.parse(to)>Date.now()+86400000)return reply({error:"invalid_range"},400);
 const limit=100;let last_id=0;const rows=[];const seen=new Set();
 const safe=(v:any,keys:string[])=>v&&typeof v==="object"?Object.fromEntries(keys.filter(k=>Object.hasOwn(v,k)).map(k=>[k,v[k]])):null;
 try{
 for(let page=0;page<20;page++){
 const filter={visual_status_change_moment:{time_from:from,time_to:to}};
 const r=await fetch("https://api-seller.ozon.ru/v1/returns/list",{method:"POST",headers:{"Client-Id":seller,"Api-Key":key,"Content-Type":"application/json"},body:JSON.stringify({filter,limit,last_id}),redirect:"error",signal:AbortSignal.timeout(10000)});
 if(!r.ok)return reply({error:"ozon_http_"+r.status,details:(await r.json().catch(()=>({})))?.message?.slice(0,300)},502);
 const data=await r.json();if(!Array.isArray(data.returns))return reply({error:"unexpected_shape",keys:Object.keys(data)},502);
 for(const row of data.returns){
  const id=String(row.id??row.return_id??"");if(!id||seen.has(id))return reply({error:"duplicate_or_missing_id"},502);seen.add(id);
  rows.push({...safe(row,["id","return_id","schema","type","posting_number","order_id","return_reason_name","return_reason","created_at","status","return_date"]),product:safe(row.product,["sku","offer_id","name","quantity","price","price_without_commission","commission"]),visual:safe(row.visual,["status","change_moment"]),logistic:safe(row.logistic,["return_date","final_moment","cancelled_with_compensation_moment","technical_return_moment"]),place:safe(row.place,["return_place_type","return_warehouse_id"]),keys:Object.keys(row)});
 }
 if(data.has_next!==true){
 if(body.action==="sync_returns"){
  const observedAt=new Date().toISOString();
  const normalized=rows.map((row:any)=>({seller_client_id:seller,return_id:row.id??row.return_id,scheme:String(row.schema).toUpperCase(),return_type:row.type,posting_number:row.posting_number,sku:String(row.product?.sku??"")||null,article:String(row.product?.offer_id??"").toLowerCase()||null,product_name:row.product?.name??null,quantity:row.product?.quantity,reason:row.return_reason_name??null,visual_status:row.visual?.status?.display_name??null,visual_status_code:row.visual?.status?.sys_name??null,status_changed_at:row.visual?.change_moment??null,logistic_return_at:row.logistic?.return_date??null,final_at:row.logistic?.final_moment??null,observed_at:observedAt}));
  if(normalized.some(x=>!["FBO","FBS"].includes(x.scheme)||!x.return_type||!x.posting_number||!Number.isSafeInteger(x.return_id)||!Number.isInteger(x.quantity)||x.quantity<1))return reply({error:"invalid_return_shape"},502);
  if(normalized.length){const saved=await db.from("ozon_returns_mirror").upsert(normalized,{onConflict:"seller_client_id,return_id"});if(saved.error)return reply({error:"mirror_write_failed"},502);}
  return reply({complete:true,count:normalized.length,observedAt});
 }
 return reply({complete:true,count:rows.length,rows});
 }
 const next=Number(data.returns.at(-1)?.id??data.returns.at(-1)?.return_id);if(!Number.isSafeInteger(next)||next<=0||next===last_id)return reply({error:"pagination_invalid"},502);last_id=next;
 }
 return reply({error:"page_limit",count:rows.length},502);
 }catch{return reply({error:"read_failed"},502);}
});