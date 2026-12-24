import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import { createClient } from "npm:@supabase/supabase-js@2.104.0";
import * as webpush from "jsr:@negrel/webpush@0.5.0";
import { SCHEMES, collectOrders, pushPayload, isCronToken } from "./logic.mjs";
import {readMarkedTask,readObservation} from "../ozon-fbs-orders/marking-task.mjs";
import {buildFbsPicking} from "./picking.mjs";
import {runFbsShadow} from "./fbs-shadow.mjs";
function urlB64ToBytes(text: string): Uint8Array {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - text.length % 4) % 4);
  const decoded = atob(base64);
  return Uint8Array.from(decoded, (c) => c.charCodeAt(0));
}
function bytesToUrlB64(bytes: Uint8Array): string {
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}
function vapidJwk(pub: string, priv: string) {
  const point = urlB64ToBytes(pub);
  if (point.length !== 65 || point[0] !== 4 || urlB64ToBytes(priv).length !== 32) {
    throw new Error("Invalid VAPID key pair");
  }
  const x = bytesToUrlB64(point.slice(1, 33));
  const y = bytesToUrlB64(point.slice(33, 65));
  return {
    publicKey: { kty: "EC", crv: "P-256", alg: "ES256", x, y, key_ops: ["verify"], ext: true },
    privateKey: { kty: "EC", crv: "P-256", alg: "ES256", x, y, d: priv, key_ops: ["sign"], ext: true },
  };
}

const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"};
const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers});
export async function handle(req:Request,scheduled=false){
 if(!scheduled&&req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
 try{
  const ozonCredentials=await resolveSellerCredentials();
  const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),anon=Deno.env.get("SUPABASE_ANON_KEY"),seller=ozonCredentials.clientId,key=ozonCredentials.apiKey;
  if(!url||!service||!anon||!seller||!key)return reply({error:"configuration_missing"},503);
  const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(12000)})}});
  const body=await req.json().catch(()=>null);
  if(!body||typeof body!=="object"||Array.isArray(body))return reply({error:"invalid_action"},400);
  const search=body.action==="shipment_journal";
  if(!["status","dashboard_fbs","dashboard_fbs_picking","sync","stock_preview","journal_status","journal_capture","cutover_preview","worker_status","worker_preview","activation_readiness","pilot_status","shipment_journal","shipment_statuses"].includes(body.action)
    ||(!search&&Object.keys(body).length!==1)
    ||(search&&(Object.keys(body).some(k=>!["action","scheme","status","query","page"].includes(k))
      ||(body.scheme!=null&&!SCHEMES.includes(body.scheme))||(body.status!=null&&(typeof body.status!=="string"||body.status.length>128))
      ||(body.query!=null&&(typeof body.query!=="string"||body.query.length>110))
      ||(body.page!=null&&(!Number.isInteger(body.page)||body.page<0||body.page>10000)))))return reply({error:"invalid_action"},400);
  if(scheduled){
   const candidate=isCronToken(req.headers.get("Authorization"));
   if(!candidate)return reply({error:"authentication_required"},401);
   const {data,error}=await db.rpc("ozon_order_cron_authorized",{candidate});
   if(error||data!==true)return reply({error:"authentication_required"},401);
   if(body.action!=="sync")return reply({error:"invalid_action"},400);
  }else{
   const token=req.headers.get("Authorization")||"";
   if(!/^Bearer\s+\S+$/i.test(token))return reply({error:"authentication_required"},401);
   const user=createClient(url,anon,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
   const {data:a,error:ae}=await user.auth.getUser();
   if(ae||!a.user)return reply({error:"authentication_required"},401);
   const {data:e,error:ee}=await user.from("employees").select("app_role,role").eq("auth_user_id",a.user.id).maybeSingle();
   if(ee||(e?.app_role||e?.role)!=="admin")return reply({error:"admin_required"},403);
  }
  const states=()=>db.from("ozon_order_sync_state"),orders=()=>db.from("ozon_order_mirror"),outbox=()=>db.from("ozon_fbs_push_outbox");
  async function status(){
   const {data:s,error}=await states().select("scheme,status,attempt_at,refreshed_at,baseline_at,error_summary,order_count").eq("seller_client_id",seller);
   if(error)throw Error("state_read_failed");
   const list=await Promise.all(SCHEMES.map(async scheme=>{
    const {data,error}=await orders().select("scheme,posting_number,status,substatus,order_at,shipment_at,products").eq("seller_client_id",seller).eq("scheme",scheme).order("order_at",{ascending:false,nullsFirst:false}).limit(20);
    if(error)throw Error("orders_read_failed");return data;
   }));
   const {count,error:pe}=await outbox().select("posting_number",{head:true,count:"exact"}).eq("seller_client_id",seller).eq("state","accepted");
   if(pe)throw Error("push_state_failed");
   return {states:s,recent:list.flat(),pushAccepted:count??0};
  }
  if(body.action==="status")return reply(await status());
  if(body.action==="shipment_journal"||body.action==="shipment_statuses"){
   const {data,error}=body.action==="shipment_journal"
    ?await db.rpc("ozon_shipments_journal",{p_seller:seller,p_scheme:body.scheme??null,p_status:body.status??null,p_query:body.query?.trim()??null,p_page:body.page??0})
    :await db.rpc("ozon_shipment_status_dictionary",{p_seller:seller});
   if(error)return reply({error:"shipment_journal_unavailable"},503);
   return reply(data);
  }
  if(body.action==="dashboard_fbs"){
   const [state,open]=await Promise.all([
    states().select("status,refreshed_at").eq("seller_client_id",seller).eq("scheme","FBS").maybeSingle(),
    orders().select("posting_number,status,substatus,shipment_at,products",{count:"exact"})
     .eq("seller_client_id",seller).eq("scheme","FBS").in("status",["awaiting_packaging","awaiting_deliver"])
     .order("shipment_at",{ascending:true,nullsFirst:false}).order("posting_number",{ascending:true}).limit(500),
   ]);
   if(state.error||open.error||open.count===null)throw Error("dashboard_fbs_read_failed");
   const refreshedAt=state.data?.refreshed_at??null;
   const age=refreshedAt?Date.now()-Date.parse(refreshedAt):Infinity;
   const fresh=state.data?.status==="completed"&&Number.isFinite(age)&&age>=0&&age<=30*60_000;
   return reply({rows:open.data??[],total:open.count,refreshedAt,fresh});
  }

  if(body.action==="dashboard_fbs_picking"){
   const [state,open]=await Promise.all([
    states().select("status,refreshed_at").eq("seller_client_id",seller).eq("scheme","FBS").maybeSingle(),
    orders().select("status,products",{count:"exact"})
     .eq("seller_client_id",seller).eq("scheme","FBS").in("status",["awaiting_packaging","awaiting_deliver"])
     .order("posting_number",{ascending:true}).limit(500),
   ]);
   if(state.error||open.error||open.count===null)throw Error("dashboard_fbs_picking_read_failed");
   const refreshedAt=state.data?.refreshed_at??null;
   const age=refreshedAt?Date.now()-Date.parse(refreshedAt):Infinity;
   const fresh=state.data?.status==="completed"&&Number.isFinite(age)&&age>=0&&age<=30*60_000;
   const rows=open.data??[];
   const complete=open.count===rows.length;
   return reply({groups:complete?buildFbsPicking(rows):null,refreshedAt,fresh,complete});
  }

  if(body.action==="pilot_status"){
   const {data,error}=await db.rpc("ozon_stock_pilot_status",{p_seller:seller});
   if(error)return reply({error:"pilot_status_failed"},409);
   return reply(data);
  }
  if(body.action==="activation_readiness"){
   const {data,error}=await db.rpc("ozon_stock_activation_readiness",{p_seller:seller});
   if(error)return reply({error:"activation_readiness_failed"},409);
   return reply(data);
  }
  // Admin preview only. A live action is intentionally not exposed.
  if(body.action==="worker_status"||body.action==="worker_preview"){
   const fn=body.action==="worker_preview"?"ozon_stock_worker_run":"ozon_stock_worker_status";
   const args=body.action==="worker_preview"?{p_seller:seller,p_mode:"preview",p_limit:50}:{p_seller:seller};
   const {data,error}=await db.rpc(fn,args);
   if(error)return reply({error:"stock_worker_unavailable"},409);
   return reply(data);
  }
  if(body.action==="cutover_preview"){
   const {data,error}=await db.rpc("ozon_cutover_preview",{p_seller:seller,p_to:new Date(Date.now()-86400000).toISOString().slice(0,10)});
   if(error)return reply({error:"cutover_preview_failed"},409);
   return reply(data);
  }
  // Existing admin gate applies; scheduled sync cannot enter either branch.
  if(body.action==="journal_status"||body.action==="journal_capture"){
   let capture=null;
   if(body.action==="journal_capture"){
    const {data,error}=await db.rpc("ozon_preview_journal_capture",{p_seller:seller});
    if(error)return reply({error:"journal_capture_failed",detail:"Журнал недоступен или синхронизация устарела"},409);
    capture=data;
   }
   const {data,error}=await db.rpc("ozon_preview_journal_status",{p_seller:seller});
   if(error)return reply({error:"journal_status_failed"},503);
   return reply({journal:data,capture});
  }
  // Admin-only simulation input. No writes, no Ozon calls, no push dispatch.
  if(body.action==="stock_preview"){
   const complete=async(query:any,label:string)=>{
    const {data,error,count}=await query.limit(1000);
    if(error||!Array.isArray(data)||count==null||data.length!==count)throw Error("preview_incomplete_"+label);
    return data;
   };
   const [s,o,w,p,i,m,b,r]=await Promise.all([
    complete(states().select("scheme,status,refreshed_at,order_count",{count:"exact"}).eq("seller_client_id",seller),"states"),
    complete(orders().select("scheme,posting_number,status,substatus,order_at,shipment_at,products,last_seen_at",{count:"exact"}).eq("seller_client_id",seller),"orders"),
    complete(db.from("warehouses").select("id,code,is_active",{count:"exact"}).eq("is_active",true),"warehouses"),
    complete(db.from("products").select("id,article,name,is_active",{count:"exact"}).eq("is_active",true),"products"),
    complete(db.from("items").select("id,article,name,is_active",{count:"exact"}).eq("is_active",true).eq("item_type","resale_product"),"resale"),
    complete(db.from("ozon_sku_mappings").select("sku,article",{count:"exact"}),"mappings"),
    complete(db.from("stock_available_by_warehouse").select("warehouse_id,item_type,product_id,item_id,quantity_on_hand,quantity_reserved,quantity_available",{count:"exact"}).in("item_type",["product","resale_product"]),"stock"),
    db.from("ozon_erp_reports").select("date_to").order("date_to",{ascending:false}).limit(1)
   ]);
   if(r.error)throw Error("preview_legacy_read_failed");
   return reply({states:s,orders:o,warehouses:w,catalog:[...p.map((x:any)=>({...x,kind:"product"})),...i.map((x:any)=>({...x,kind:"resale_product"}))],mappings:m,stock:b,legacyEnd:r.data?.[0]?.date_to??null,loadedAt:new Date().toISOString(),complete:true});
  }
  const deadline=Date.now()+85000;
  async function request(path:string,payload:unknown){
   for(let attempt=0;attempt<2;attempt++){
    if(Date.now()+1000>=deadline)throw Error("order_deadline");
    let response:Response;
    try{response=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":seller!,"Api-Key":key!,"Content-Type":"application/json"},body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(Math.min(12000,deadline-Date.now()))});}
    catch{if(attempt===0&&Date.now()+6000<deadline){await new Promise(r=>setTimeout(r,5000));continue;}throw Error("ozon_transport_failed");}
    if(response.ok)return await response.json();
    const retry=[429,500,502,503,504].includes(response.status);
    const h=response.headers.get("Retry-After"),seconds=h&&/^\d+$/.test(h)?Number(h)*1000:0,date=h?Date.parse(h):NaN,delay=Math.max(5000,seconds,Number.isFinite(date)?date-Date.now():0);
    if(!retry||attempt===1||Date.now()+delay+1000>=deadline)throw Error("ozon_http_"+response.status);
    await response.body?.cancel().catch(()=>{});await new Promise(r=>setTimeout(r,delay));
   }
   throw Error("ozon_request_failed");
  }
  const results=[];
  // FBS first: notification latency is more important than FBO history.
  for(const scheme of SCHEMES){
   if(Date.now()+1500>=deadline){results.push({scheme,status:"deadline"});continue;}
   const token=crypto.randomUUID(),now=new Date();
   const {error:se}=await states().upsert({seller_client_id:seller,scheme},{onConflict:"seller_client_id,scheme",ignoreDuplicates:true});
   if(se){results.push({scheme,status:"state_init_failed"});continue;}
   const {data:claim,error:ce}=await states().update({lease_token:token,lease_until:new Date(now.getTime()+240000).toISOString(),attempt_at:now.toISOString(),status:"running",error_summary:null}).eq("seller_client_id",seller).eq("scheme",scheme).or("lease_until.is.null,lease_until.lt."+now.toISOString()).select("lease_token").maybeSingle();
   if(ce||!claim){results.push({scheme,status:ce?"lease_failed":"in_progress"});continue;}
   try{
    const rows=await collectOrders(request,scheme,now);
    if(new TextEncoder().encode(JSON.stringify(rows)).byteLength>4000000)throw Error("order_size_limit");
    const {data,error}=await db.rpc("ozon_publish_orders",{p_seller:seller,p_scheme:scheme,p_lease:token,p_rows:rows});
    if(error)throw Error("order_publish_failed");
    results.push({scheme,status:"completed",count:data});
   }catch(e){
    const raw=e instanceof Error?e.message:"order_sync_failed";
    const code=/^[a-z0-9_]{1,80}$/.test(raw)?raw:"order_sync_failed";
    await states().update({status:"failed",error_summary:code,lease_token:null,lease_until:null}).eq("seller_client_id",seller).eq("scheme",scheme).eq("lease_token",token);
    results.push({scheme,status:"failed",error:code});
   }
  }
  // Outbox uses per-device atomic claim. Retry up to 3; stable notification tags suppress duplicate display after uncertain delivery.
  let accepted=0,failed=0;
  if(Date.now()+3000<deadline){
   const {data:pending,error:oe}=await outbox().select("posting_number,subscription_id,attempts,state,created_at").eq("seller_client_id",seller).in("state",["pending","sending"]).lt("attempts",3).or("state.eq.pending,claimed_at.lt."+new Date(Date.now()-240000).toISOString()).order("created_at").limit(20);
   if(oe)throw Error("push_queue_failed");
   if(pending?.length){
    const {data:secretRows,error:secretError}=await db.rpc("erp_push_read_secrets");
    const secret=secretRows?.[0];
    if(secretError||!secret?.vapid_public||!secret?.vapid_private)throw Error("push_configuration_missing");
    const vapidKeys=await webpush.importVapidKeys(vapidJwk(secret.vapid_public,secret.vapid_private),{extractable:false});
    const server=await webpush.ApplicationServer.new({contactInformation:"https://streetstream.ru",vapidKeys});
    for(const item of pending){
     if(Date.now()+3000>=deadline)break;
     const claimToken=crypto.randomUUID(),claimTime=new Date().toISOString();
     const match=(query:any)=>query.eq("seller_client_id",seller).eq("posting_number",item.posting_number).eq("subscription_id",item.subscription_id);
     const {data:won,error:we}=await match(outbox().update({state:"sending",attempts:item.attempts+1,claimed_at:claimTime,claim_token:claimToken})).eq("attempts",item.attempts).or("state.eq.pending,claimed_at.lt."+new Date(Date.now()-240000).toISOString()).select("claim_token").maybeSingle();
     if(we||!won)continue;
     const finish=async(state:string)=>{const {error}=await match(outbox().update({state,finished_at:new Date().toISOString()})).eq("claim_token",claimToken);if(error)throw Error("push_finish_failed");};
     const {data:sub,error:subError}=await db.from("erp_push_subscriptions").select("id,user_id,endpoint,p256dh,auth,enabled").eq("id",item.subscription_id).maybeSingle();
     const {data:posting,error:postingError}=await orders().select("posting_number,status,products").eq("seller_client_id",seller).eq("scheme","FBS").eq("posting_number",item.posting_number).maybeSingle();
     const {data:role,error:roleError}=sub?await db.from("employees").select("app_role,role").eq("auth_user_id",sub.user_id).maybeSingle():{data:null,error:null};
     if(subError||postingError||roleError){await finish(item.attempts+1>=3?"failed":"pending");failed++;continue;}
     if(!sub?.enabled||(role?.app_role||role?.role)!=="admin"||!posting||!["awaiting_packaging","awaiting_deliver"].includes(posting.status)||Date.now()-Date.parse(item.created_at)>86400000){await finish("skipped");continue;}
     try{
      const subscriber=server.subscribe({endpoint:sub.endpoint,keys:{p256dh:sub.p256dh,auth:sub.auth}});
      let markingTask=null;
      if(Deno.env.get("OZON_FBS_MARKING_TASK_HINTS_ENABLED")==="true"&&Date.now()+9000<deadline){
       const readOnly=async(path:string,payload:unknown)=>{
        if(!["/v3/posting/fbs/get","/v1/posting/fbs/settings/get","/v5/fbs/posting/product/exemplar/status"].includes(path))throw Error("marking_read_only");
        const r=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":seller!,"Api-Key":key!,"Content-Type":"application/json"},body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(4000)});
        if(!r.ok)throw Error("marking_status_unavailable");return await r.json();
       };
       markingTask=await Promise.race([(async()=>readMarkedTask(readOnly,posting.posting_number,await readObservation(db,seller,posting.posting_number)))(),new Promise<null>(resolve=>setTimeout(()=>resolve(null),6000))]);
      }
      await subscriber.pushTextMessage(JSON.stringify(pushPayload(posting,markingTask)),{});
     }catch(e){
      const code=(e as {status?:number;statusCode?:number})?.status??(e as {statusCode?:number})?.statusCode;
      if(code===404||code===410){await db.from("erp_push_subscriptions").update({enabled:false}).eq("id",sub.id);await finish("skipped");}
      else await finish(item.attempts+1>=3?"failed":"pending");
      failed++;continue;
     }
     await finish("accepted");accepted++;
     await db.from("erp_push_subscriptions").update({last_sent_at:new Date().toISOString()}).eq("id",sub.id);
    }
   }
  }
  // Scheduled shadow run only after both schemes publish successfully; never dispatch live in 147.
  let stockWorker=null;
  if(scheduled&&results.length===2&&results.every(r=>r.status==="completed")&&Date.now()+3000<deadline){
   try{const {data,error}=await db.rpc("ozon_stock_worker_run",{p_seller:seller,p_mode:"preview",p_limit:100});
    if(error)console.warn("stock_worker_preview_failed",error.code);else stockWorker=data;
   }catch{console.warn("stock_worker_preview_failed","transport");}
  }
  let fbsShadow=null;
  if(scheduled&&results.length===2&&results.every(r=>r.status==="completed")&&Date.now()+12000<deadline){
   try{fbsShadow=await runFbsShadow(db,seller,request);}
   catch(e){const code=e instanceof Error&&/^[a-z0-9_]{1,80}$/.test(e.message)?e.message:"shadow_failed";console.warn("fbs_shadow_failed",code);fbsShadow={error:code};}
  }
  let pilot=null;
  if(scheduled&&fbsShadow?.runId&&stockWorker?.status==="completed"&&Date.now()+3000<deadline){
   try{const {data,error}=await db.rpc("ozon_run_stock_pilot",{p_seller:seller,p_run:fbsShadow.runId});pilot=error?{error:"pilot_rpc_failed"}:data;}
   catch{pilot={error:"pilot_transport_failed"};}
  }
  return reply({results,accepted,failed,stockWorker,fbsShadow,pilot});
 }catch(e){
  const raw=e instanceof Error?e.message:"order_sync_failed";
  return reply({error:/^[a-z0-9_]{1,80}$/.test(raw)?raw:"order_sync_failed"},502);
 }
}
