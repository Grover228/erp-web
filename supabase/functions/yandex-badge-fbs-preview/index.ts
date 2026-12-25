import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import {SHOP,isBadge,makeBadgePreview,paginateMarket,normalizeOrders} from '../yandex-badge-fbs/logic.mjs';
const env=(name:string)=>Deno.env.get(name)||'';
const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
function serverAuth(req:Request){
 const service=env("SUPABASE_SERVICE_ROLE_KEY");if(service&&req.headers.get("authorization")==="Bearer "+service)return true;
 const key=req.headers.get("apikey");if(!key)return false;
 try{return (service&&key===service)||Object.values(JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}")).some(v=>typeof v==="string"&&v===key)}catch{return false}
}
const paths={campaigns:'/v2/campaigns',warehouses:'/v3/businesses/'+SHOP.businessId+'/warehouses',offers:'/v2/campaigns/'+SHOP.campaignId+'/offers',stocks:'/v3/businesses/'+SHOP.businessId+'/offers/stocks',orders:'/v1/businesses/'+SHOP.businessId+'/orders'};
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
async function ordersSnapshot(read:any,preview:any){
 const orders=await paginateMarket(read,paths.orders,{campaignIds:[SHOP.campaignId],programTypes:["FBS"],fake:false},{field:"orders",root:true,limit:50});
 return normalizeOrders(orders,preview).filter((o:any)=>o.lines.some((l:any)=>/^led-/i.test(l.offerId)));
}
let busy=false;
Deno.serve(async(req)=>{
 if(req.method!=="POST")return json({error:"method"},405);
 if(!serverAuth(req))return json({error:"unauthorized"},401);
 if(busy)return json({error:"busy"},409);
 let action:string;
 try{const b=await req.json();if(Object.keys(b).join(",")!=="action"||!["preview","orders_preview"].includes(b.action))return json({error:"only_preview_is_supported"},400);action=b.action}catch{return json({error:"invalid_request"},400)}
 const key=env("YANDEX_MARKET_API_KEY"),service=env("SUPABASE_SERVICE_ROLE_KEY");
 if(!key||!service)return json({error:"configuration_missing"},503);
 const db=createClient(env("SUPABASE_URL"),service,{auth:{persistSession:false,autoRefreshToken:false}});busy=true;
 try{
  const read=makeReader(key),report=await snapshot(db,read);
  if(action==="preview")return json({mode:"preview_only",...SHOP,...report,writeEnabled:false});
  const orders=await ordersSnapshot(read,report);return json({mode:"orders_preview",...SHOP,orders,writes:false,checkedAt:new Date().toISOString()});
 }catch(e){const code=e instanceof Error&&/^(market_|erp_|campaign_|warehouse_|order_|duplicate_|unit_|unexpected_)[a-z0-9_]{1,100}$/.test(e.message)?e.message:"preview_unavailable";return json({error:code},502)}
 finally{busy=false}
});
