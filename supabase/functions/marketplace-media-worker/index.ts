import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {resolveSellerCredentials} from "../_shared/ozonSellerCredentials.ts";
import {eq,uuid,safeOffer,photo,ozonGallery,yandexGallery,planGallery,payload,readback} from "./logic.mjs";
const env=(k:string)=>Deno.env.get(k)||"";
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const yBase="https://api.partner.market.yandex.ru";
const business=199065450,campaign=143647382;
class HTTPError extends Error{constructor(readonly status:number,readonly operation:string){super(operation+"_http_"+status)}}
async function http(origin:string,path:string,key:Record<string,string>,body?:unknown){
 const response=await fetch(origin+path,{method:body===undefined?"GET":"POST",headers:{...key,"Content-Type":"application/json","Accept":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:"error",signal:AbortSignal.timeout(18000)});
 if(!response.ok)throw new HTTPError(response.status,path.includes("update")||path.includes("import")?"write":"read");
 const raw=await response.text();if(raw.length>2000000)throw Error("response_too_large");
 try{return JSON.parse(raw)}catch{throw Error("invalid_response")}
}
const checked=(r:any)=>{if(r.error)throw Error("database_error");return r.data};
async function hash(bytes:Uint8Array){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("")}
// Do not decode large JPEGs in the constrained Edge runtime. Capture only bytes
// of the already verified public CDN URLs for a privileged local content comparison.
async function captureImage(url:string,origin:string){
 if(!photo(url,origin))throw Error("readback_url_invalid");
 const r=await fetch(url,{headers:{Accept:"image/jpeg"},redirect:"error",signal:AbortSignal.timeout(12000)});
 if(!r.ok||Number(r.headers.get("content-length")||0)>5000000)throw Error("readback_image_unavailable");
 const bytes=new Uint8Array(await r.arrayBuffer());
 if(bytes.length>5000000||bytes[0]!==255||bytes[1]!==216)throw Error("readback_image_invalid");
 let b64="";for(let i=0;i<bytes.length;i+=32766)b64+=btoa(String.fromCharCode(...bytes.subarray(i,i+32766)));
 return {url,sha256:await hash(bytes),b64};
}
async function assets(db:any,ids:string[],origin:string){
 if(!Array.isArray(ids)||!ids.length||ids.some(x=>!uuid(x))||new Set(ids).size!==ids.length)throw Error("invalid_asset_ids");
 const rows=checked(await db.from("marketplace_media_assets").select("id,content_b64,sha256").in("id",ids));
 if(rows.length!==ids.length)throw Error("asset_missing");
 return await Promise.all(ids.map(async(id)=>{
  const row=rows.find((r:any)=>r.id===id),bytes=Uint8Array.from(atob(row.content_b64),x=>x.charCodeAt(0));
  if(bytes.length<100||bytes.length>1350000||bytes[0]!==255||bytes[1]!==216||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217||await hash(bytes)!==row.sha256)throw Error("asset_bytes_invalid");
  const key="ozon/"+id+".jpg",bucket=db.storage.from("product-images");
  const put=await bucket.upload(key,bytes,{contentType:"image/jpeg",cacheControl:"31536000",upsert:false});
  // Existing immutable files are allowed only when byte-identical (e.g. second marketplace).
  if(put.error){const old=await bucket.download(key);if(old.error||!old.data||await hash(new Uint8Array(await old.data.arrayBuffer()))!==row.sha256)throw Error("asset_upload_failed")}
  const url=bucket.getPublicUrl(key).data.publicUrl;
  if(new URL(url).origin!==origin)throw Error("asset_origin_mismatch");
  const get=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(12000)});
  if(!get.ok||await hash(new Uint8Array(await get.arrayBuffer()))!==row.sha256)throw Error("asset_public_readback_failed");
  return url;
 }));
}
async function marketClient(market:string,origin:string){
 if(market==="ozon"){
  const keys=await resolveSellerCredentials();
  if(!keys?.clientId||!keys?.apiKey)throw Error("ozon_credentials_unavailable");
  const call=(path:string,body:unknown)=>http("https://api-seller.ozon.ru",path,{"Client-Id":keys.clientId,"Api-Key":keys.apiKey},body);
  return {
   read:async(offer:string,expected:unknown)=>{const x=await call("/v3/product/info/list",{offer_id:[offer]});if(!Array.isArray(x?.items)||x.items.length!==1)throw Error("ozon_offer_not_unique");return ozonGallery(x.items[0],offer,expected,origin)},
   publish:async(offer:string,plan:any)=>{const x=await call("/v2/product/pictures/import",payload("ozon",offer,plan));const items=x?.items??x?.result?.items;const errors=(Array.isArray(items)?items:[]).flatMap((i:any)=>Array.isArray(i?.errors)?i.errors:[]);if(errors.length||x?.result===false||x?.error)throw new HTTPError(400,"ozon_rejected");const taskId=Number(x?.task_id??x?.result?.task_id);if(Number.isSafeInteger(taskId)&&taskId>0)return {task_id:taskId};if(Array.isArray(items)&&items.length>0||x?.result===true)return {acknowledged:true};throw Error("ozon_receipt_unconfirmed");}
  }
 }
 const readKey=env("YANDEX_MARKET_API_KEY"),writeKey=env("YANDEX_MEDIA_WRITE_API_KEY")||env("YANDEX_BADGE_FBS_WRITE_API_KEY")||readKey;
 if(!readKey||!writeKey)throw Error("yandex_credentials_unavailable");
 const readHeaders={"Api-Key":readKey},writeHeaders={"Api-Key":writeKey};
 const camps=await http(yBase,"/v2/campaigns?limit=100",readHeaders);
 if(!Array.isArray(camps?.campaigns)||camps.campaigns.filter((c:any)=>c?.id===campaign&&c?.business?.id===business&&c?.placementType==="FBS").length!==1)throw Error("yandex_business_mismatch");
 const token=await http(yBase,"/v2/auth/token",writeHeaders,{});
 const scopes=token?.result?.apiKey?.authScopes;
 if(!Array.isArray(scopes)||!scopes.some((x:unknown)=>["ALL_METHODS","OFFERS_AND_CARDS_MANAGEMENT","all-methods","offers-and-cards-management"].includes(String(x))))throw Error("yandex_media_scope_missing");
 return {
  read:async(offer:string,_expected:unknown)=>{
   const x=await http(yBase,"/v2/businesses/"+business+"/offer-mappings?limit=10",readHeaders,{offerIds:[offer]});
   const rows=x?.result?.offerMappings;
   if(x?.status!=="OK"||!Array.isArray(rows)||rows.length!==1||x.result?.paging?.nextPageToken)throw Error("yandex_offer_not_unique");
   return yandexGallery(rows[0],offer,origin)
  },
  publish:async(offer:string,plan:any)=>{
   const x=await http(yBase,"/v2/businesses/"+business+"/offer-mappings/update",writeHeaders,payload("yandex",offer,plan));
   if(x?.status!=="OK")throw new HTTPError(400,"yandex_rejected");
   if(Array.isArray(x?.result?.results)&&x.result.results.some((r:any)=>r?.errors?.length))throw new HTTPError(400,"yandex_rejected");return {acknowledged:true};
  }
 }
}
async function checkLocal(db:any,j:any){
 const item=checked(await db.from("items").select("id,article,item_type").eq("id",j.local_id).eq("article",j.offer).maybeSingle());
 if(!item||item.item_type!=="resale_product")throw Error("local_item_mismatch");
 if(j.market==="ozon"){
  const map=checked(await db.from("ozon_products").select("ozon_product_id").eq("offer_id",j.offer).maybeSingle());
  if(map&&Number(map.ozon_product_id)!==Number(j.expected_ozon_id))throw Error("existing_ozon_mapping_mismatch");
 }
}
async function ozonReceipt(db:any,j:any,plan:any){
 const r=checked(await db.from("ozon_gallery_edits").select("request_id,state,product_id").eq("offer",j.offer).maybeSingle());
 if(r&&(!["verified","rejected"].includes(r.state)||Number(r.product_id)!==Number(j.expected_ozon_id)))throw Error("existing_ozon_edit_pending");
 const row={offer:j.offer,product_id:j.expected_ozon_id,request_id:j.id,state:"sending",plan,issue:null,updated_at:new Date().toISOString()};
 const result=r?await db.from("ozon_gallery_edits").update(row).eq("offer",j.offer).eq("request_id",r.request_id).eq("state",r.state).select("offer").maybeSingle():await db.from("ozon_gallery_edits").insert(row).select("offer").maybeSingle();
 if(!checked(result))throw Error("ozon_edit_lock_failed");
}
async function setState(db:any,id:string,prior:string,state:string,fields:Record<string,unknown>={}){
 const r=checked(await db.from("marketplace_media_jobs").update({state,updated_at:new Date().toISOString(),...fields}).eq("id",id).eq("state",prior).select("*").maybeSingle());
 if(!r)throw Error("job_state_changed");return r;
}
Deno.serve(async req=>{
 // Retain the closed one-time endpoint behavior for all legacy callers.
 if(!req.headers.has("X-Media-Worker-Token"))return reply({status:"closed",reason:"one_time_operation_completed"},410);
 if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
 const url=env("SUPABASE_URL"),service=env("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!service)return reply({error:"configuration_missing"},503);
 const token=req.headers.get("X-Media-Worker-Token")||"";
 if(!/^[0-9a-f]{64}$/.test(token))return reply({error:"unauthorized"},401);
 const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const auth=await db.rpc("marketplace_media_worker_authorized",{candidate:token});
 if(auth.error||auth.data!==true)return reply({error:"unauthorized"},401);
 let body:any;try{body=await req.json()}catch{return reply({error:"bad_request"},400)}
 if(!uuid(body?.id)||!["preview","publish","verify"].includes(body?.phase))return reply({error:"bad_request"},400);
 const id=body.id,phase=body.phase,origin=new URL(url).origin;
 let j:any,claimed=false,attempted=false,ozonLocked=false;
 try{
  j=checked(await db.from("marketplace_media_jobs").select("*").eq("id",id).maybeSingle());
  if(!j||!safeOffer(j.offer)||!safeOffer(j.reference_offer)||!["ozon","yandex"].includes(j.market))return reply({error:"job_not_found"},404);
  if(phase==="preview"&&j.state!=="draft"||phase==="publish"&&j.state!=="previewed"||phase==="verify"&&!["accepted","uncertain","review"].includes(j.state))return reply({error:"job_not_ready"},409);
  if(phase==="preview"){j=await setState(db,id,"draft","previewing");claimed=true}
  if(phase==="publish"){j=await setState(db,id,"previewed","sending");claimed=true}
  await checkLocal(db,j);
  const api=await marketClient(j.market,origin);
  const current=await api.read(j.offer,j.expected_ozon_id);
  if(phase==="verify"){
   if(!j.plan)throw Error("plan_missing");
   let rb:any={...readback(j.plan,current),verification:"exact_urls"};
   let capture:any[]=[];
   if(!rb.matches&&rb.countExact&&rb.commonExact&&j.plan.color===current.color&&!rb.unchanged&&j.market==="ozon"){
    try{
     const source=checked(await db.from("marketplace_media_assets").select("id,sha256").in("id",j.asset_ids));
     const expected=j.asset_ids.map((id:string)=>source.find((a:any)=>a.id===id)?.sha256);
     const results=await Promise.all(j.plan.newUrls.map((_:string,i:number)=>captureImage(current.pictures[i],origin)));
     const checks=results.map((r,i)=>({position:i+1,sha256:r.sha256,expected:expected[i],matches:r.sha256===expected[i]}));
     rb={...rb,verification:"cdn_sha256",matches:checks.every(c=>c.matches),checks};
     if(!rb.matches)capture=results.map((r,i)=>({...r,position:i+1}));
    }catch{rb={...rb,verification:"cdn_image_unavailable"}}
   }
   const status=rb.matches?"verified":"review";
   await setState(db,id,j.state,status,{readback:rb,issue:rb.matches?null:"exact_order_or_urls_not_confirmed"});
   if(j.market==="ozon"&&rb.matches)await db.from("ozon_gallery_edits").update({state:"verified",issue:null,updated_at:new Date().toISOString()}).eq("offer",j.offer).eq("request_id",id);
   return reply({state:status,...(capture.length?{capture}:{})});
  }
  const reference=await api.read(j.reference_offer,j.reference_ozon_id);
  if(phase==="preview"){
   const newUrls=await assets(db,j.asset_ids,origin);
   const plan=planGallery(current,reference,j.common_positions,newUrls,origin,j.market);
   await setState(db,id,"previewing","previewed",{plan:{...plan,remote_name:current.name,reference_name:reference.name},issue:null});
   return reply({state:"previewed"});
  }
  if(!j.plan||!eq(current.pictures,j.plan.before)||current.color!==j.plan.color||!eq(reference.pictures,j.plan.reference))throw Error("gallery_changed_since_preview");
  // Revalidate immutable asset content and exact plan before any marketplace write.
  const urls=await assets(db,j.asset_ids,origin),fresh=planGallery(current,reference,j.common_positions,urls,origin,j.market);
  if(!eq(fresh.after,j.plan.after)||!eq(fresh.before,j.plan.before)||!eq(fresh.common,j.plan.common)||fresh.color!==j.plan.color)throw Error("preview_mismatch");
  if(j.market==="ozon"){await ozonReceipt(db,j,j.plan);ozonLocked=true}
  attempted=true;
  const receipt=await api.publish(j.offer,j.plan);
  await setState(db,id,"sending","accepted",{issue:null,receipt});
  if(ozonLocked)await db.from("ozon_gallery_edits").update({state:"accepted",issue:null,updated_at:new Date().toISOString()}).eq("offer",j.offer).eq("request_id",id).eq("state","sending");
  return reply({state:"accepted"});
 }catch(e){
  // Record only short fixed error codes, no upstream body or credentials.
  const issue=e instanceof Error&&/^[A-Za-z0-9_]{1,100}$/.test(e.message)?e.message:"worker_failed";
  const state=attempted?(e instanceof HTTPError&&[400,401,403,404,422].includes(e.status)?"rejected":"uncertain"):"blocked";
  try{if(claimed)await setState(db,id,phase==="preview"?"previewing":"sending",state,{issue});
   if(ozonLocked)await db.from("ozon_gallery_edits").update({state,issue,updated_at:new Date().toISOString()}).eq("offer",j.offer).eq("request_id",id).eq("state","sending");
  }catch{/* Durable sending state prevents blind re-dispatch. */}
  return reply({state,issue},502)
 }
});
