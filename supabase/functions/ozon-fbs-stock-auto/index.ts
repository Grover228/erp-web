import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {readWarehouseStock} from "./logic.mjs";
import {autoPublish} from "./auto.mjs";
import {inspectImportLink} from "./import-link.mjs";
const seller="2755428",warehouse="1020005000144499";
const json=(data:object,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
Deno.serve(async (req:Request)=>{
 if(req.method!=="POST")return json({error:"method"},405);
 const token=(req.headers.get("Authorization")||"").match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 if(!token)return json({error:"unauthorized"},401);
 const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
 const auth=await db.rpc("ozon_stock_cron_authorized",{candidate:token});
 if(auth.error||auth.data!==true)return json({error:"unauthorized"},401);
 if((await req.json().catch(()=>null))?.action!=="sync_verified_transfers")return json({error:"invalid_action"},400);
 if(Deno.env.get("OZON_CLIENT_ID")!==seller||!Deno.env.get("OZON_API_KEY"))return json({error:"seller_configuration"},503);
 const call=async (path:string,body:unknown)=>{const r=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":seller,"Api-Key":Deno.env.get("OZON_API_KEY")!,"Content-Type":"application/json"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(9000)});if(!r.ok)throw Error("ozon_http_"+r.status);return await r.json();};
 const read=(wh:string)=>readWarehouseStock((path:string,body:unknown)=>{
  if(wh!==warehouse||!["/v2/warehouse/list","/v1/product/info/warehouse/stocks"].includes(path))throw Error("read_scope");
  return call(path,body);
 },wh);
 try {
 const result=await autoPublish({seller,warehouse,read,send:call,db:{
  control:async()=>{const r=await db.from("ozon_fbs_publish_control").select("enabled,enabled_at").eq("seller_client_id",seller).maybeSingle();if(r.error)throw Error("control_read");return r.data;},
  preview:async(remote:unknown)=>{const r=await db.rpc("ozon_fbs_publish_preview",{p_seller:seller,p_remote:remote});if(r.error)throw Error(r.error.message);return r.data;},
  candidates:async(runId:string)=>{const r=await db.from("ozon_fbs_publish_rows").select("id,article,sku,reason,remote_free,local_free").eq("run_id",runId).eq("reason","candidate").order("article").limit(500);if(r.error)throw Error("candidate_read");return r.data;},
  blocked:async()=>{const r=await db.from("ozon_fbs_publish_attempts").select("article").eq("seller_client_id",seller).eq("warehouse_id",warehouse).in("state",["sending","uncertain"]).limit(6000);if(r.error||r.data.length>=6000)throw Error("blocked_read");return r.data.map(x=>x.article);},
  isNewTransfer:async(id:string)=>{const r=await db.rpc("ozon_fbs_auto_transfer_eligible",{p_seller:seller,p_row:id});if(r.error)throw Error("transfer_check");return r.data===true;},
  claim:async(id:string,fresh:unknown)=>{const r=await db.rpc("ozon_fbs_auto_claim",{p_seller:seller,p_row:id,p_fresh:fresh});if(r.error){if(["publication_disabled","plan_stale_or_blocked","remote_changed","publication_needs_review","sync_not_fresh","local_changed","transfer_not_eligible","run_busy"].includes(r.error.message))return {status:"blocked",reason:r.error.message};throw Error("claim_failed");}return r.data;},
  finish:async(id:string,state:string,detail:string)=>{const r=await db.rpc("ozon_fbs_publish_finish",{p_seller:seller,p_attempt:id,p_state:state,p_detail:detail});if(r.error||r.data!==true)throw Error("finish_failed");}
 }});
 try {
  // Linking never submits Ozon changes. Its failures cannot interrupt warehouse publication.
  const queued=await db.from("ozon_import_links").select("task_id,offer_id,barcode").eq("seller",seller).eq("state","pending")
   .lte("next_check_at",new Date().toISOString()).order("next_check_at").limit(5);
  if(queued.error)throw Error("import_queue_unavailable");
  await Promise.all((queued.data||[]).map(async job=>{
   const update=async(state:string,detail:string)=>db.from("ozon_import_links").update({state,detail,next_check_at:new Date(Date.now()+10*60000).toISOString()})
    .eq("seller",seller).eq("state","pending").eq("task_id",job.task_id).eq("offer_id",job.offer_id);
   try {
    const out=await inspectImportLink(job,call);
    if(out.state!=="ready"){await update(out.state,out.detail);return;}
    const r=await db.rpc("ozon_finish_import_link",{p_seller:seller,p_task:job.task_id,p_offer:job.offer_id,p_ozon:out.product,p_skus:out.skus});
    if(r.error?.message==="ozon_import_mapping_conflict")await update("review","mapping_conflict");
    else if(r.error||r.data!==true)await update("pending","mapping_write_failed");
   } catch { await update("pending","lookup_failed"); }
  }));
 } catch(e) { console.warn("ozon_import_link",e instanceof Error?e.message:"queue_unavailable"); }
 return json(result);
 }catch(e){const code=e instanceof Error&&/^[a-z0-9_]{1,80}$/.test(e.message)?e.message:"worker_error";console.error("ozon_fbs_auto",code);return json({error:code},502);}
});
