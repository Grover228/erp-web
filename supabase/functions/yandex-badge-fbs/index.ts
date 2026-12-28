import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import {SHOP,isBadge,makeBadgePreview,paginateMarket,normalizeOrders,publicationBatchPayload,publicationBatchResult,exactMarketReadback,stableOrderFingerprint} from './logic.mjs';
const env=(name:string)=>Deno.env.get(name)||'';
const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
function serverAuth(req:Request){
 const service=env("SUPABASE_SERVICE_ROLE_KEY");if(service&&req.headers.get("authorization")==="Bearer "+service)return true;
 const key=req.headers.get("apikey");if(!key)return false;
 try{return (service&&key===service)||Object.values(JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}")).some(v=>typeof v==="string"&&v===key)}catch{return false}
}
const paths={campaigns:'/v2/campaigns',warehouses:'/v3/businesses/'+SHOP.businessId+'/warehouses',offers:'/v2/campaigns/'+SHOP.campaignId+'/offers',stocks:'/v3/businesses/'+SHOP.businessId+'/offers/stocks',orders:'/v1/businesses/'+SHOP.businessId+'/orders',update:'/v4/businesses/'+SHOP.businessId+'/offers/stocks/update'};
function makeReader(key:string){
 if(!key)throw Error("market_read_key_missing");
 return async(path:string,body?:unknown,params?:{limit?:number;pageToken?:string})=>{
  if(![paths.campaigns,paths.warehouses,paths.offers,paths.stocks,paths.orders].includes(path))throw Error("unapproved_read_path");
  const url=new URL(path,"https://api.partner.market.yandex.ru");
  if(params?.limit)url.searchParams.set("limit",String(params.limit));if(params?.pageToken)url.searchParams.set("pageToken",params.pageToken);
  const response=await fetch(url,{method:path===paths.campaigns?"GET":"POST",headers:{"Api-Key":key,"Content-Type":"application/json","Accept":"application/json"},...(path===paths.campaigns?{}:{body:JSON.stringify(body??{})}),redirect:"error",signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error("market_http_"+response.status);
  const raw=await response.text();if(raw.length>8*1024*1024)throw Error("market_response_limit");
  const result=JSON.parse(raw);if(!result||typeof result!=="object"||Array.isArray(result)||(result.status!==undefined&&result.status!=="OK"))throw Error("market_invalid_response");return result;
 };
}
async function allRows(query:(a:number,b:number)=>any){
 const out:any[]=[];for(let i=0;i<20;i++){const r=await query(i*500,i*500+499);if(r.error||!Array.isArray(r.data))throw Error("erp_read_failed");out.push(...r.data);if(r.data.length<500)return out;}throw Error("erp_row_limit");
}
async function verifyScope(read:any){
 const campaigns=await paginateMarket(read,paths.campaigns,undefined,{field:"campaigns",root:true,limit:100});
 if(campaigns.filter((c:any)=>c.id===SHOP.campaignId&&c.business?.id===SHOP.businessId&&c.placementType==="FBS").length!==1)throw Error("campaign_identity_mismatch");
 const wh=await paginateMarket(read,paths.warehouses,{}, {field:"warehouses",limit:30});
 const matched=wh.filter((w:any)=>w.id===SHOP.warehouseId&&Array.isArray(w.models)&&w.models.some((m:any)=>m.campaignId===SHOP.campaignId&&m.placementType==="FBS"));
 if(matched.length!==1||matched[0].models.length!==1||matched[0].groupInfo?.id!==undefined)throw Error("warehouse_scope_not_independent");
 return true;
}
async function snapshot(db:any, read:any){
 const verifiedScope=await verifyScope(read);
 const [items,primary,ozonWh,ozonRun]=await Promise.all([
 allRows((a,b)=>db.from("items").select("id,article,name,item_type,is_active").ilike("article","led-%").order("id").range(a,b)),
 db.from("warehouses").select("id").eq("code","PRIMARY").eq("is_active",true).single(),
 db.from("warehouses").select("id").eq("code","OZON_FBS").eq("is_active",true).single(),
 db.from("ozon_fbs_publish_runs").select("id,fetched_at").eq("seller_client_id","2755428").eq("warehouse_id","1020005000144499").order("created_at",{ascending:false}).limit(1).maybeSingle()
 ]);
 if(primary.error||ozonWh.error||ozonRun.error)throw Error("erp_scope_unavailable");
 const active=items.filter(isBadge),ids=active.map((i:any)=>i.article),itemIds=active.map((i:any)=>i.id);
 if(!ids.length||ids.length>500||new Set(ids).size!==ids.length)throw Error("erp_badge_identity_ambiguous");
 const [stock,dedicated,ozonRows]=await Promise.all([
 allRows((a,b)=>db.from("stock_available_by_warehouse").select("item_id,item_type,quantity_on_hand,quantity_reserved,quantity_available").eq("warehouse_id",primary.data.id).eq("item_type","resale_product").in("item_id",itemIds).order("item_id").range(a,b)),
 allRows((a,b)=>db.from("stock_available_by_warehouse").select("item_id,quantity_available").eq("warehouse_id",ozonWh.data.id).eq("item_type","resale_product").in("item_id",itemIds).order("item_id").range(a,b)),
 ozonRun.data?allRows((a,b)=>db.from("ozon_fbs_publish_rows").select("article,item_id,remote_free,remote_reserved").eq("run_id",ozonRun.data.id).eq("kind","resale_product").in("item_id",itemIds).order("id").range(a,b)):Promise.resolve([])
 ]);
 const offers:any[]=[],stocks:any[]=[];
 for(let i=0;i<ids.length;i+=100){
  const batch=ids.slice(i,i+100);
  const o=await paginateMarket(read,paths.offers,{offerIds:batch},{field:"offers",limit:100});
  const s=(await read(paths.stocks,{offerIds:batch,partnerWarehouseId:SHOP.warehouseId})).result;
  if(!s||s.partnerWarehouseId!==SHOP.warehouseId||s.paging?.nextPageToken||!Array.isArray(s.offers))throw Error("stock_scope_incomplete");
  if([...o,...s.offers].some((v:any)=>!batch.includes(v?.offerId)))throw Error("unexpected_market_offer");
  offers.push(...o);stocks.push(...s.offers);
 }
 const ozon=ozonRows.map((r:any)=>({...r,fetched_at:ozonRun.data.fetched_at,dedicatedFree:dedicated.filter((d:any)=>d.item_id===r.item_id).reduce((n:number,d:any)=>n+Number(d.quantity_available),0)}));
 return {...makeBadgePreview({items,stock,offers,stocks,ozon,verifiedScope}),checkedAt:new Date().toISOString()};
}
async function ordersSnapshot(read:any,preview:any,db?:any){
 const body={campaignIds:[SHOP.campaignId],programTypes:["FBS"],fake:false};
 const orders=await paginateMarket(read,paths.orders,body,{field:"orders",root:true,limit:50});
 if(db){
  // Explicitly revisit every tracked unfinished order regardless of the 30-day default window.
  const open=await allRows((a,b)=>db.from("yandex_badge_fbs_orders").select("order_number").in("state",["reserved","observed"]).order("order_number").range(a,b));
  const ids=open.map((o:any)=>Number(o.order_number));
  if(ids.some(x=>!Number.isSafeInteger(x)||x<=0))throw Error("invalid_tracked_order");
  const present=new Set(orders.map((o:any)=>o.orderId));
  const missing=ids.filter(id=>!present.has(id));
  for(let i=0;i<missing.length;i+=50){
   const batch=missing.slice(i,i+50);const extra=await paginateMarket(read,paths.orders,{...body,orderIds:batch},{field:"orders",root:true,limit:50});
   if(extra.length!==batch.length||new Set(extra.map((o:any)=>o.orderId)).size!==batch.length||extra.some((o:any)=>!batch.includes(o.orderId)))throw Error("tracked_order_unavailable");
   orders.push(...extra);
  }
 }
 return normalizeOrders(orders,preview).filter((o:any)=>o.lines.some((l:any)=>/^led-/i.test(l.offerId)||["2090133012","ford"].includes(l.offerId)));
}
const rpc=async(db:any,name:string,args:Record<string,unknown>)=>{const r=await db.rpc(name,args);if(r.error)throw Error(r.error.message==="shared_primary_insufficient"?"shared_primary_insufficient":name+"_failed");return r.data;};
async function sync(db:any,preview:any,orders:any[],lease:string,ordersObservedAt:string){
 const now=preview.checkedAt;
 const evidence=preview.rows.filter((x:any)=>x.marketOfferId===x.article&&x.erpFree!==null&&x.marketFree!==null).map((x:any)=>({item_id:x.itemId,article:x.article,warehouse_id:SHOP.warehouseId,remote_free:x.marketFree,remote_status:x.marketStatus,observed_at:now,eligible:preview.verifiedScope&&x.blocker!=="market_card_blocked"&&x.blocker!=="market_stock_or_warehouse_unverified"}));
 if(await rpc(db,"yandex_badge_fbs_store_evidence",{p_lease:lease,p_rows:evidence})!==true)throw Error("evidence_store_failed");
 const results:any[]=[];let review=false;
 for(const o of [...orders].sort((a,b)=>a.createdAt.localeCompare(b.createdAt))){
  try{const result=await rpc(db,"yandex_badge_fbs_apply_order",{p_lease:lease,p_order:o});results.push({orderId:o.orderId,status:result.status});if(result.status==="review")review=true}
  catch(error){const reason=error instanceof Error&&error.message==="shared_primary_insufficient"?"shared_primary_insufficient":"order_stock_action_failed";const r=await db.from("yandex_badge_fbs_reviews").upsert({order_number:o.orderId,reason,observed_at:new Date().toISOString(),resolved_at:null},{onConflict:"order_number"});if(r.error)throw Error("review_record_failed");results.push({orderId:o.orderId,status:"review"});review=true;}
 }
 const unresolved=await db.from("yandex_badge_fbs_orders").select("id",{count:"exact",head:true}).not("review_reason","is",null);
 if(unresolved.error)throw Error("review_state_unavailable");
 const failures=await db.from("yandex_badge_fbs_reviews").select("order_number",{count:"exact",head:true}).is("resolved_at",null);if(failures.error)throw Error("failure_review_unavailable");
 review=review||Boolean(unresolved.count)||Boolean(failures.count);
 const ended=await rpc(db,"yandex_badge_fbs_end_sync",{p_lease:lease,p_observed_at:ordersObservedAt,p_review:review});if(ended!==true)throw Error("sync_control_changed");return{results,review};
}
// Reuse the already configured Market key when its live scope authorizes stock updates.
async function verifiedWriteKey(){
 const key=env("YANDEX_BADGE_FBS_WRITE_API_KEY")||env("YANDEX_MARKET_API_KEY");if(!key)throw Error("write_key_missing");
 const response=await fetch("https://api.partner.market.yandex.ru/v2/auth/token",{method:"POST",headers:{"Api-Key":key,"Content-Type":"application/json","Accept":"application/json"},redirect:"error",signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error("write_key_scope_unavailable");
 const data=await response.json(),scopes=data?.result?.apiKey?.authScopes;
 if(!Array.isArray(scopes)||!scopes.some((v:unknown)=>v==="ALL_METHODS"||v==="OFFERS_AND_CARDS_MANAGEMENT"||v==="all-methods"||v==="offers-and-cards-management"))throw Error("write_stock_scope_missing");
 return key;
}
async function publishClaims(db:any,claims:any[],key:string){
 let states=claims.map(c=>({article:c.article,state:"uncertain"}));
 try{
  const response=await fetch("https://api.partner.market.yandex.ru"+paths.update,{method:"POST",headers:{"Api-Key":key,"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify(publicationBatchPayload(claims)),redirect:"error",signal:AbortSignal.timeout(15000)});
  if(response.ok)states=publicationBatchResult(await response.json(),claims.map(c=>c.article));
  else if([400,401,403,404,422].includes(response.status))states=states.map(x=>({...x,state:"rejected"}));
 }catch{/* Dispatch fence remains durable; unknown HTTP must never be retried blindly. */}
 for(const claim of claims){
  const result=states.find(s=>s.article===claim.article);
  if(await rpc(db,"yandex_badge_fbs_finish",{p_attempt:claim.id,p_state:result?.state??"uncertain"})!==true)throw Error("attempt_finish_not_recorded");
 }
 return claims.map(c=>({article:c.article,target:c.target,state:states.find(s=>s.article===c.article)?.state??"uncertain",verified:false}));
}
async function sharedPublication(db:any,read:any,preview:any,orders:any[],allocations:any[],key:string){
 // Before preparing any write, compare a second independent complete order snapshot.
 // If checkout, cancellation or another state change occurred, the next cycle reserves it first.
 const freshOrders=await ordersSnapshot(read,preview,db);
 if(stableOrderFingerprint(freshOrders)!==stableOrderFingerprint(orders))return {mode:"publication_blocked",reason:"orders_changed"};
 if(!Array.isArray(allocations)||allocations.length>100)throw Error("shared_scope_limit");
 const claims:any[]=[],results:any[]=[];
 let fenced=false;
 try{
  for(const row of allocations){
   const claim=await rpc(db,"yandex_badge_fbs_claim",{p_item:row.item_id});
   if(claim.status==="claimed")claims.push(claim);
   else results.push({itemId:row.item_id,status:claim.status});
  }
  if(!claims.length)return {mode:"no_safe_update",results};
  // Fresh exact remote stock immediately before one bounded write.
  const remote=exactMarketReadback((await read(paths.stocks,{offerIds:claims.map(c=>c.article),partnerWarehouseId:SHOP.warehouseId})).result,claims.map(c=>c.article));
  const rows=claims.map(c=>({id:c.id,article:c.article,remoteFree:remote.find(r=>r.article===c.article)?.remoteFree}));
  if(await rpc(db,"yandex_badge_shared_dispatch",{p_rows:rows,p_observed_at:new Date().toISOString()})!==true)return {mode:"publication_blocked",reason:"preflight_changed",results};
  fenced=true;
  const attempted=await publishClaims(db,claims,key);
  return {mode:"publication_attempt",results,attempted,verified:false};
 }finally{
  // Never clear dispatched claims; delayed or lost responses must be reconciled first.
  if(!fenced&&claims.length)await rpc(db,"yandex_badge_shared_cancel_unsent",{p_ids:claims.map(c=>c.id)});
 }
}
let busy=false;
Deno.serve(async(req)=>{
 if(req.method!=="POST")return json({error:"method"},405);
 const direct=serverAuth(req),cron=req.headers.get("x-yandex-cron-token")||"";
 if(!direct&&!/^[a-f0-9]{64}$/.test(cron))return json({error:"unauthorized"},401);
 if(busy)return json({error:"busy"},409);
 let action:string;try{const b=await req.json();if(Object.keys(b).join(",")!=="action"||!["preview","orders_preview","scope_preview","sync","publish"].includes(b.action))return json({error:"invalid_request"},400);action=b.action}catch{return json({error:"invalid_request"},400)}
 // Dedicated scheduler credential cannot reach preview or administrative operations.
 if(!direct&&action!=="sync"&&action!=="publish")return json({error:"unauthorized"},401);
 const key=env("YANDEX_MARKET_API_KEY"),service=env("SUPABASE_SERVICE_ROLE_KEY");
 if(!key||!service)return json({error:"configuration_missing"},503);
 const db=createClient(env("SUPABASE_URL"),service,{auth:{persistSession:false,autoRefreshToken:false}});
 if(!direct){
  try{const auth=await db.rpc("yandex_badge_cron_authorized",{candidate:cron});if(auth.error||auth.data!==true)return json({error:"unauthorized"},401)}
  catch{return json({error:"unauthorized"},401)}
 }
 if(busy)return json({error:"busy"},409);
 busy=true;
 try{
  const read=makeReader(key);
  if(action==="preview"||action==="orders_preview"||action==="scope_preview"){
   const preview=await snapshot(db,read);
   if(action==="preview")return json({mode:"preview_only",...SHOP,...preview,writeEnabled:false});
   if(action==="scope_preview"){
    const mappings=await allRows((a,b)=>db.from("ozon_sku_mappings").select("sku,article").ilike("article","led-%").order("sku").range(a,b));
    const shared=await allRows((a,b)=>db.from("shared_fbs_catalog").select("article,item_id,sku,enabled,last_agreed_free,kind").eq("seller","2755428").ilike("article","led-%").order("article").range(a,b));
    const rows=preview.rows.map((r:any)=>{
     const exact=mappings.filter((m:any)=>m.article===r.article);
     const sc=shared.filter((m:any)=>m.item_id===r.itemId&&m.article===r.article&&m.kind==="resale_product"&&m.enabled);
     const exactCard=preview.verifiedScope&&r.marketOfferId===r.article&&["PUBLISHED","READY","NO_STOCKS"].includes(r.marketStatus)&&r.marketFree!==null&&r.marketReserved===0&&r.blocker!=="market_card_blocked"&&r.blocker!=="market_stock_or_warehouse_unverified";
     const scopeState=!/ш[им]льдик/i.test(r.name||"")?"excluded_not_badge":exactCard&&exact.length===1&&r.erpFree!==null?"active":r.marketOfferId===null&&r.erpOnHand===0&&r.erpReserved===0?"awaiting_card":"review";
     return {itemId:r.itemId,article:r.article,scopeState,marketOfferId:r.marketOfferId,marketStatus:r.marketStatus,marketReserved:r.marketReserved,remoteFree:r.marketFree,primaryFree:r.erpFree,ozonSku:exact.length===1?exact[0].sku:null,ozonSharedEnabled:sc.length===1,ozonLastAgreedFree:sc.length===1?sc[0].last_agreed_free:null,ozonLegacyObservedFree:r.ozonEvidenceFresh?r.ozonFree:null};
    });
    let verifiedStockWriteScope=false;try{await verifiedWriteKey();verifiedStockWriteScope=true}catch{/* sanitized boolean only */}
    return json({mode:"scope_preview",...SHOP,rows,verifiedStockWriteScope,checkedAt:preview.checkedAt,writes:false});
   }
   const orders=await ordersSnapshot(read,preview);return json({mode:"orders_preview",...SHOP,orders,writes:false,checkedAt:new Date().toISOString()});
  }
  if(env("YANDEX_BADGE_FBS_EXECUTE")!=="true")return json({error:"execution_disabled"},403);
  const ctrl=await db.from("yandex_badge_fbs_control").select("*").eq("campaign_id",SHOP.campaignId).single();
  if(ctrl.error||!ctrl.data?.enabled||(!direct&&ctrl.data.exchange_mode!=="shared_primary")||!ctrl.data.tax_confirmed_at||ctrl.data.warehouse_id!==SHOP.warehouseId||!["USN","AUSN"].includes(ctrl.data.tax_regime))return json({error:"activation_or_tax_not_confirmed"},403);
  if(action==="publish"&&(!ctrl.data.publish_enabled||env("YANDEX_BADGE_FBS_PUBLISH")!=="true" ))return json({error:"publication_disabled"},403);
  const verifiedKey=action==="publish"?await verifiedWriteKey():null;
  // Database lease spans all external reads and writes; per-instance busy alone is insufficient.
  const lease=await rpc(db,"yandex_badge_fbs_begin_sync",{});
  const preview=await snapshot(db,read),orders=await ordersSnapshot(read,preview,db);
  const result=await sync(db,preview,orders,lease,new Date().toISOString());
  if(action==="sync"||result.review)return json({mode:action==="sync"?"sync":"publication_blocked",...result});
  const allocations=await db.from("yandex_badge_fbs_allocations").select("item_id").order("article");if(allocations.error)throw Error("allocations_unavailable");
  if(ctrl.data.exchange_mode==="shared_primary")return json(await sharedPublication(db,read,preview,orders,allocations.data||[],verifiedKey!));
  for(const row of allocations.data||[]){
   let claim:any;try{claim=await rpc(db,"yandex_badge_fbs_claim",{p_item:row.item_id})}catch{continue}
   if(claim.status==="claimed")return json({mode:"publication_attempt",...(await publishClaims(db,[claim],verifiedKey!))[0]});
  }
  return json({mode:"no_safe_update"});
 }catch{return json({error:"yandex_badge_operation_failed"},502)}
 finally{busy=false}
});
