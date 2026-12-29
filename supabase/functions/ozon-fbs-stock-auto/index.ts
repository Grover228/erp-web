import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {readWarehouseStock} from "./logic.mjs";
import {autoPublish} from "./auto.mjs";
import {reconcileDelayedReadback} from "./delayed-readback.mjs";
import {sharedAutoPublish} from "./shared-auto.mjs";
import {autoEnrollMarked} from "./primary-marked-auto.mjs";
import {autoEnrollCatalog,readInitialZeros} from "./primary-catalog-auto.mjs";
import {ensureProductOptOut} from "../ozon-auto-add-opt-out/logic.mjs";
import {inspectImportLink} from "./import-link.mjs";
import {catalogFbs,explicitStock} from "./explicit-stock.mjs";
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
 const credentials=await resolveSellerCredentials();
 if(credentials.clientId!==seller||!credentials.apiKey)return json({error:"seller_configuration"},503);
 const call=async (path:string,body:unknown)=>{const r=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":seller,"Api-Key":credentials.apiKey!,"Content-Type":"application/json"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(9000)});if(!r.ok)throw Error("ozon_http_"+r.status);return await r.json();};
 const promotionGate=async(x:{article:string;productId?:string|number|null;sku?:string|number|null})=>{
  const review=await db.from("ozon_import_links").select("state,detail").eq("seller",seller).eq("offer_id",x.article).eq("state","review").eq("detail","promotion_price_changed").limit(1);if(review.error||review.data?.length)return {ok:false,reason:"promotion_price_review"};
  let productId=x.productId;
  if(productId==null){const r=await db.from("ozon_products").select("ozon_product_id,offer_id").eq("offer_id",x.article).limit(2);if(r.error||r.data?.length!==1||r.data[0].offer_id!==x.article)return {ok:false,reason:"promotion_identity_unconfirmed"};productId=r.data[0].ozon_product_id;}
  return ensureProductOptOut((path:string,payload:unknown)=>{if(!["/v3/product/info/list","/v5/product/info/prices","/v1/product/import/prices"].includes(path))throw Error("promotion_scope");return call(path,payload);},{...x,productId});
 };
 const readBase=(wh:string)=>readWarehouseStock((path:string,body:unknown)=>{
  if(wh!==warehouse||!["/v2/warehouse/list","/v1/product/info/warehouse/stocks"].includes(path))throw Error("read_scope");
  return call(path,body);
 },wh);
 const aggregateCall=(path:string,body:unknown)=>{if(!["/v4/product/info/stocks","/v2/product/info/stocks-by-warehouse/fbs"].includes(path))throw Error("aggregate_read_scope");return call(path,body)};
 const read=async(wh:string)=>readInitialZeros({server:db,seller,warehouse:wh,call:aggregateCall,remote:await readBase(wh)});
 const processImportLinks=async()=>{try {
  // Verify imported cards and prohibit promotion before marking the link ready. Never publish stock here.
  const queued=await db.from("ozon_import_links").select("task_id,offer_id,barcode,next_check_at").eq("seller",seller).eq("state","pending")
   .lte("next_check_at",new Date().toISOString()).order("next_check_at").limit(5);
  if(queued.error)throw Error("import_queue_unavailable");
  await Promise.all((queued.data||[]).map(async job=>{
   // Reuse next_check_at as a short lease; one worker claims a due import without new state/table.
   const lease=await db.from("ozon_import_links").update({next_check_at:new Date(Date.now()+10*60000).toISOString()})
    .eq("seller",seller).eq("state","pending").eq("task_id",job.task_id).eq("offer_id",job.offer_id).eq("next_check_at",job.next_check_at).select("task_id").maybeSingle();
   if(lease.error||!lease.data)return;
   const update=async(state:string,detail:string)=>db.from("ozon_import_links").update({state,detail,next_check_at:new Date(Date.now()+10*60000).toISOString()})
    .eq("seller",seller).eq("state","pending").eq("task_id",job.task_id).eq("offer_id",job.offer_id);
   try {
    const out=await inspectImportLink(job,call);
    if(out.state!=="ready"){await update(out.state,out.detail);return;}
    const gate=await promotionGate({article:job.offer_id,productId:out.product});
    if(gate.ok!==true){await update(gate.reason==="promotion_price_changed"?"review":"pending",gate.reason??"promotion_check_failed");return;}
    const r=await db.rpc("ozon_finish_import_link",{p_seller:seller,p_task:job.task_id,p_offer:job.offer_id,p_ozon:out.product,p_skus:out.skus});
    if(r.error?.message==="ozon_import_mapping_conflict")await update("review","mapping_conflict");
    else if(r.error||r.data!==true)await update("pending","mapping_write_failed");
   } catch { await update("pending","lookup_failed"); }
  }));
 } catch(e) { console.warn("ozon_import_link",e instanceof Error?e.message:"queue_unavailable"); }};

 try {
 const mode=await db.from("shared_fbs_mode").select("mode,enabled").eq("seller",seller).maybeSingle();
 if(mode.error)throw Error("shared_mode_unavailable");
 if(mode.data?.mode==="paused"){await processImportLinks();return json({status:"paused"});}
 if(mode.data?.mode==="shared"){
  const result=await sharedAutoPublish({warehouse,read,send:call,promotionGate,db:{
   control:async()=>mode.data,
   refreshOrders:async()=>{
    const mirror=await db.from("ozon_order_sync_state").select("status,refreshed_at").eq("seller_client_id",seller).eq("scheme","FBS").maybeSingle();
    const age=Date.now()-Date.parse(mirror.data?.refreshed_at??"");
    if(mirror.error||mirror.data?.status!=="completed"||!Number.isFinite(age)||age<0||age>180000)return false;
    const posted=await db.rpc("ozon_run_new_fbs_auto",{p_seller:seller});
    if(posted.error||posted.data?.status!=="completed"||Number(posted.data?.errors)!==0||!posted.data?.runId)return false;
    const review=await db.from("ozon_stock_worker_results").select("result").eq("run_id",posted.data.runId).in("result",["review","error"]).limit(1);
    return !review.error&&review.data?.length===0;
   },
   reconcileDelayed:(remote:unknown)=>reconcileDelayedReadback({server:db,seller,warehouse,call:aggregateCall,remote}),
   previewShared:async(remote:unknown)=>{const r=await db.rpc("shared_fbs_preview",{p_seller:seller,p_remote:remote});if(r.error)throw Error("shared_preview_failed");return r.data;},
   claimShared:async(id:string,fresh:unknown)=>{const r=await db.rpc("shared_fbs_claim",{p_seller:seller,p_id:id,p_fresh:fresh});if(r.error)throw Error("shared_claim_failed");return r.data;},
   finish:async(id:string,state:string,detail:string)=>{const r=await db.rpc("shared_fbs_finish",{p_seller:seller,p_id:id,p_state:state,p_detail:detail});if(r.error||r.data!==true)throw Error("shared_finish_failed");}
  }});
  await processImportLinks();
  // Existing shared publication and reserve reconciliation always finish first.
  // One new manifest is checked afterward; its verified stock is published on a subsequent cycle.
  let markedEnrollment:unknown={status:"unavailable"};
  try{if(["nothing_to_publish","verified"].includes(result.status))markedEnrollment=await autoEnrollMarked({server:db,seller,warehouse,readWarehouse:read,promotionGate,call:(path:string,body:unknown)=>{
   if(!["/v3/product/info/list","/v4/product/info/attributes","/v1/description-category/attribute","/v1/posting/fbs/settings/get","/v4/product/info/stocks"].includes(path))throw Error("marked_read_scope");
   return call(path,body);
  }});}catch{markedEnrollment={status:"review"};}
  let catalogEnrollment:unknown={status:"disabled"};
  try{if(["nothing_to_publish","verified"].includes(result.status)&&(markedEnrollment as any)?.status!=="verified")catalogEnrollment=await autoEnrollCatalog({server:db,seller,warehouse,readWarehouse:readBase,promotionGate,call:(path:string,body:unknown)=>{
   if(!["/v3/product/info/list","/v4/product/info/attributes","/v1/description-category/attribute","/v4/product/info/stocks","/v2/product/info/stocks-by-warehouse/fbs"].includes(path))throw Error("catalog_read_scope");return call(path,body);
  }});}catch{catalogEnrollment={status:"review_required"};}
  const extras={...((markedEnrollment as any)?.status==="verified"||(markedEnrollment as any)?.status==="review"?{markedEnrollment}:{}),...(["link_repaired","auto_enrolled","review_required"].includes((catalogEnrollment as any)?.status)?{catalogEnrollment}:{})};
  return json({...result,...extras});
 }
 await processImportLinks();
 const special=await db.from("ozon_fbs_explicit_stock").select("*").eq("seller",seller).eq("warehouse",warehouse)
  .eq("state","pending").order("created_at").limit(1).maybeSingle();
 if(special.error)throw Error("stock_command_queue_unavailable");
 if(special.data){
  const job=special.data;
  const state=await explicitStock(job,{
   read,send:call,promotionGate,
   aggregate:async(j:any)=>{
    const payload=await call("/v4/product/info/stocks",{filter:{offer_id:[j.article],visibility:"ALL"},limit:100,cursor:""});
    if(!Array.isArray(payload?.items)||payload.items.length!==1)return null;
    return catalogFbs(payload.items[0],j);
   },
   allow:async(j:any)=>{
    const [m,p,l,w,a]=await Promise.all([
      db.from("ozon_sku_mappings").select("article").eq("sku",j.sku).maybeSingle(),
      db.from("ozon_products").select("product_id,offer_id").eq("ozon_product_id",j.external_product_id).maybeSingle(),
      db.from("ozon_import_links").select("product_id").eq("seller",seller).eq("offer_id",j.article).eq("state","linked").limit(1).maybeSingle(),
      db.from("stock_available_by_warehouse").select("quantity_available,quantity_reserved,quantity_on_hand").eq("product_id",j.product_id)
        .eq("warehouse_id","37b873c4-8486-4873-9df1-268847ffbf87").maybeSingle(),
      db.from("ozon_fbs_publish_attempts").select("id").eq("seller_client_id",seller).eq("warehouse_id",warehouse).eq("article",j.article).in("state",["sending","uncertain"]).limit(1),
    ]);
    return ![m,p,l,w,a].some(x=>x.error)&&m.data?.article===j.article&&p.data?.offer_id===j.article&&p.data?.product_id===j.product_id&&
      l.data?.product_id===j.product_id&&w.data&&Number(w.data.quantity_on_hand)===j.expected_erp_free&&Number(w.data.quantity_available)===j.expected_erp_free&&
      Number(w.data.quantity_reserved)===0&&a.data?.length===0;
   },
   claim:async(j:any)=>{
    const r=await db.from("ozon_fbs_explicit_stock").update({state:"sending"}).eq("id",j.id).eq("state","pending").select("id").maybeSingle();
    if(r.error)throw Error("stock_command_claim_failed");return !!r.data;
   },
   finish:async(j:any,state:string,detail:string,prior:string)=>{
    const r=await db.from("ozon_fbs_explicit_stock").update({state,detail,finished_at:new Date().toISOString()}).eq("id",j.id).eq("state",prior);
    if(r.error)throw Error("stock_command_finish_failed");
   },
  });
  return json({status:state,article:job.article,command:job.id});
 }
 const result=await autoPublish({seller,warehouse,read,send:call,promotionGate,db:{
  control:async()=>{const r=await db.from("ozon_fbs_publish_control").select("enabled,enabled_at").eq("seller_client_id",seller).maybeSingle();if(r.error)throw Error("control_read");return r.data;},
  preview:async(remote:unknown)=>{const r=await db.rpc("ozon_fbs_publish_preview",{p_seller:seller,p_remote:remote});if(r.error)throw Error(r.error.message);return r.data;},
  candidates:async(runId:string)=>{const r=await db.from("ozon_fbs_publish_rows").select("id,article,sku,reason,remote_free,local_free").eq("run_id",runId).in("reason",["candidate","reserve_review","historical_order_review","drift_review"]).order("article").limit(500);if(r.error)throw Error("candidate_read");return r.data;},
  blocked:async()=>{
   const [r,commands]=await Promise.all([
    db.from("ozon_fbs_publish_attempts").select("article").eq("seller_client_id",seller).eq("warehouse_id",warehouse).in("state",["sending","uncertain"]).limit(6000),
    db.from("ozon_fbs_explicit_stock").select("article,target,state").eq("seller",seller).eq("warehouse",warehouse).order("created_at",{ascending:false}).limit(999),
   ]);
   if(r.error||commands.error||r.data.length>=6000||commands.data.length>=999)throw Error("blocked_read");
   const newest=new Map<string,{target:number,state:string}>();
   for(const x of commands.data)if(!newest.has(x.article))newest.set(x.article,x);
   // Once a pause is commanded, automatic warehouse transfers must not put the article back on sale.
   const held=[...newest].filter(([,x])=>x.target===0||x.state!=="verified").map(([article])=>article);
   return [...r.data.map(x=>x.article),...held];
  },
  isNewTransfer:async(id:string)=>{const r=await db.rpc("ozon_fbs_auto_transfer_eligible",{p_seller:seller,p_row:id});if(r.error)throw Error("transfer_check");return r.data===true;},
  claim:async(id:string,fresh:unknown)=>{const r=await db.rpc("ozon_fbs_auto_claim",{p_seller:seller,p_row:id,p_fresh:fresh});if(r.error){if(["publication_disabled","plan_stale_or_blocked","remote_changed","publication_needs_review","sync_not_fresh","local_changed","transfer_not_eligible","run_busy"].includes(r.error.message))return {status:"blocked",reason:r.error.message};throw Error("claim_failed");}return r.data;},
  finish:async(id:string,state:string,detail:string)=>{const r=await db.rpc("ozon_fbs_publish_finish",{p_seller:seller,p_attempt:id,p_state:state,p_detail:detail});if(r.error||r.data!==true)throw Error("finish_failed");}
 }});
 return json(result);
 }catch(e){const code=e instanceof Error&&/^[a-z0-9_]{1,80}$/.test(e.message)?e.message:"worker_error";console.error("ozon_fbs_auto",code);return json({error:code},502);}
});
