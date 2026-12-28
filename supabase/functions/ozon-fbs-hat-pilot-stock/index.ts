import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2.104.0";
import {resolveSellerCredentials} from "../_shared/ozonSellerCredentials.ts";
import {resolveSingleMark,readChzStatuses} from "../ozon-fbs-orders/marking-chz.mjs";
import {classify} from "../chz-fbo-introduction/logic.mjs";
import {exactFboConflict,queueCapability} from "../ozon-fbs-orders/fbs-intro-enqueue.mjs";
import {PILOT,singleAttempt,readPilotControl,requirePilotControl} from "../ozon-fbs-hat-pilot/logic.mjs";
import {readWarehouseStock,stockRequest,verifyWriteResult} from "../ozon-fbs-stock-auto/logic.mjs";
import {exactPilotCard,exactWarehouseStock,stockCandidate} from "./logic.mjs";
import {checkAttestedCohort,ATTESTED_COHORT} from "./cohort-proof.mjs";
import {primaryEnrollmentDecision} from "./primary-enrollment.mjs";
import {processMarkedManifest} from "../ozon-fbs-stock-auto/primary-marked-auto.mjs";
import {parseOfficialGtinWorkbook} from "./gtin-report-import.ts";
const origins=new Set(["https://streetstream.ru","https://www.streetstream.ru"]);
function json(req:Request,data:unknown,status=200){const origin=req.headers.get("origin")||"";return new Response(JSON.stringify(data),{status,headers:{...(origins.has(origin)?{"Access-Control-Allow-Origin":origin}:{}),"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Content-Type":"application/json","Cache-Control":"no-store",Vary:"Origin"}});}
async function rows(query:any){const r=await query;if(r.error||!Array.isArray(r.data))throw Error("ERP не подтвердила данные пилота.");return r.data;}
function one(a:any[]){if(a.length!==1)throw Error("ERP не подтвердила одну точную запись.");return a[0];}
async function rpc(server:any,name:string,args:any){const r=await server.rpc(name,args);if(r.error)throw Error("ERP не подтвердила операцию. Обновите состояние пилота.");return r.data;}
const wh=String(PILOT.warehouse);
export async function handleHatPilotStock(req:Request,routedAction:string){
 const origin=req.headers.get("origin")||"";
 if(origin&&!origins.has(origin))return json(req,{error:"Источник не разрешён."},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:json(req,{}).headers});
 if(req.method!=="POST")return json(req,{error:"Метод не поддерживается."},405);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),auth=req.headers.get("authorization")||"";
 if(!url||!anon||!service||!/^Bearer \S+$/i.test(auth))return json(req,{error:"Требуется вход в ERP."},401);
 const client=createClient(url,anon,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await client.auth.getUser();if(error||!data.user)return json(req,{error:"Требуется вход в ERP."},401);
 const actor=data.user.id,server=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const emp=await server.from("employees").select("app_role,is_active").eq("auth_user_id",actor).limit(2);
 if(emp.error||emp.data?.length!==1||emp.data[0].app_role!=="admin"||emp.data[0].is_active!==true)return json(req,{error:"Доступ только действующему администратору."},403);
 try{
  const body=await req.json(),action=routedAction;
  if(body?.action!=="pilot_stock_"+action)throw Error("Неизвестное действие пилота.");
  if(action==="import_gtin_report"){
   if(Object.keys(body).some(k=>!["action","fileBase64","officialConfirmed"].includes(k))||body.officialConfirmed!==true)throw Error("Подтвердите, что это свежий официальный отчёт Ozon по всем товарам.");
   const parsed=await parseOfficialGtinWorkbook(body.fileBase64);
   const reportId=await rpc(server,"primary_marked_ozon_gtin_report_import",{p_seller:PILOT.seller,p_actor:actor,p_sha:parsed.sha,p_rows:parsed.rows});
   const stored=one(await rows(server.from("primary_marked_ozon_gtin_reports").select("source_sha256,observed_at,valid_until").eq("id",reportId).limit(2)));
   return json(req,{reportImported:true,rows:parsed.rows.length,eligible:parsed.rows.filter((x:any)=>x.eligible).length,sourceSha256:stored.source_sha256,observedAt:stored.observed_at,validUntil:stored.valid_until});
  }
  const cohortAction=action==="cohort_check"||action==="cohort_enroll";
  if(!["status","check","publish","cohort_check","cohort_enroll","manifest_status"].includes(action)||Object.keys(body).some(k=>!["action","code","physicalConfirmed","confirmed","batchNumber","transferNumber"].includes(k)))throw Error("Неизвестное действие.");
  if(action==="manifest_status"){
   if(Object.keys(body).length!==1)throw Error("Неизвестное действие.");
   const [ctl,manifest,scope,reports]=await Promise.all([
    rows(server.from("primary_marked_fbs_control").select("enabled").eq("seller",PILOT.seller).limit(2)),
    rows(server.from("primary_marked_transfer_manifest").select("id,quantity,state,reason,created_at,verified_at,next_check_at,product:products(article),batch:production_batches(batch_number),transfer:stock_transfers(transfer_number)").order("created_at",{ascending:false}).limit(101)),
    rows(server.from("primary_marked_fbs_scope").select("article,enabled").eq("seller",PILOT.seller).limit(500)),
    rows(server.from("primary_marked_ozon_gtin_reports").select("source_sha256,observed_at,valid_until,report_rows").eq("seller",PILOT.seller).order("observed_at",{ascending:false}).limit(1))
   ]);
   const report=reports[0];
   return json(req,{readOnly:true,enabled:one(ctl).enabled===true,truncated:manifest.length>100,scopes:scope,gtinReport:report?{sourceSha256:report.source_sha256,observedAt:report.observed_at,validUntil:report.valid_until,rows:report.report_rows.length,eligible:report.report_rows.filter((x:any)=>x.eligible).length}:null,manifests:manifest.slice(0,100).map(m=>({quantity:m.quantity,state:m.state,reason:m.reason,article:m.product?.article,batch:m.batch?.batch_number,transfer:m.transfer?.transfer_number,createdAt:m.created_at,verifiedAt:m.verified_at,nextCheck:m.next_check_at}))});
  }
  const control=await readPilotControl(server),enabled=control.enabled&&control.stockEnabled;
  const capable=await queueCapability(server,enabled);
  const generalEnabled=one(await rows(server.from("primary_marked_fbs_control").select("enabled").eq("seller",PILOT.seller).limit(2))).enabled===true;
  const getOffer=async()=>{const existing=await rows(server.from("chz_fbs_hat_pilot_offer").select("status,confirmed_at").eq("seller_client_id",PILOT.seller).limit(2));if(existing.length>1)throw Error("Неоднозначный журнал пилота.");return existing[0]??null};
  const existing=await getOffer();
  const cohortRows=await rows(server.from("primary_marked_fbs_scope").select("product_id,enabled").eq("seller",PILOT.seller).eq("article",PILOT.article).limit(2));
  if(cohortRows.length>1)throw Error("Состав подтверждённой партии неоднозначен.");
  const cohort=cohortRows[0]??null;
  if(action==="status"){
   if(cohort){
    const enrolled=one(await rows(server.from("shared_fbs_catalog").select("enabled,last_agreed_free").eq("seller",PILOT.seller).eq("article",PILOT.article).limit(2)));
    return json(req,{enabled:capable,generalEnabled,status:enrolled.enabled?"cohort_enrolled":"cohort_paused",article:PILOT.article,target:ATTESTED_COHORT.quantity,lastAgreedFree:enrolled.last_agreed_free});
   }
   return json(req,{enabled:capable,generalEnabled,status:existing?.status??"not_started",article:PILOT.article,target:existing?.status==="listed"?1:0});
  }
  if(!capable||existing||cohort)throw Error("Публикация пилота пока недоступна или уже запускалась.");
  await requirePilotControl(server,true);
  if(body.physicalConfirmed!==true||!cohortAction&&typeof body.code!=="string")throw Error(cohortAction?"Подтвердите физическое наличие всей выбранной пачки.":"Отсканируйте КИЗ и подтвердите физическое наличие одной выделенной шапки.");
  const creds=await resolveSellerCredentials();if(creds.clientId!==PILOT.seller||!creds.apiKey)throw Error("Подключение пилота не подтверждено.");
  const ozon=async(path:string,payload:unknown)=>{
   if(!["/v2/warehouse/list","/v1/product/info/warehouse/stocks","/v3/product/info/list","/v1/posting/fbs/settings/get","/v4/product/info/attributes","/v1/description-category/attribute","/v2/products/stocks"].includes(path)||path==="/v2/products/stocks"&&action!=="publish")throw Error("Операция вне пилота.");
   if(path==="/v2/products/stocks")await requirePilotControl(server,true);
   const r=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":PILOT.seller,"Api-Key":creds.apiKey,"Content-Type":"application/json"},body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(12000)});
   if(!r.ok)throw Error("Ozon не подтвердил операцию.");return await r.json();
  };
  const product=one(await rows(server.from("products").select("id,article").eq("article",PILOT.article).eq("is_active",true).limit(2)));
  const [mapping,external,warehouses,catalog,commands,attempts,sharedAttempts]=await Promise.all([
   rows(server.from("ozon_sku_mappings").select("article").eq("sku",PILOT.sku).limit(2)),
   rows(server.from("ozon_products").select("product_id,ozon_product_id,offer_id").eq("offer_id",PILOT.article).limit(2)),
   rows(server.from("warehouses").select("id,code").eq("is_active",true).in("code",["PRIMARY","OZON_FBS"]).limit(3)),
   rows(server.from("shared_fbs_catalog").select("article").eq("seller",PILOT.seller).eq("article",PILOT.article).limit(1)),
   rows(server.from("ozon_fbs_explicit_stock").select("id").eq("seller",PILOT.seller).eq("article",PILOT.article).limit(1)),
   rows(server.from("ozon_fbs_publish_attempts").select("id").eq("seller_client_id",PILOT.seller).eq("article",PILOT.article).in("state",["sending","uncertain"]).limit(1)),
   rows(server.from("shared_fbs_attempts").select("id").eq("seller",PILOT.seller).eq("article",PILOT.article).in("state",["sending","uncertain"]).limit(1))
  ]);
  if(one(mapping).article!==PILOT.article||one(external).product_id!==product.id)throw Error("Связь ERP и Ozon не подтверждена.");
  const primary=one(warehouses.filter(x=>x.code==="PRIMARY")),legacy=one(warehouses.filter(x=>x.code==="OZON_FBS"));
  const balances=await rows(server.from("stock_available_by_warehouse").select("warehouse_id,quantity_available,quantity_reserved,quantity_on_hand").eq("item_type","product").eq("product_id",product.id).in("warehouse_id",[primary.id,legacy.id]).limit(3));
  const local=one(balances.filter(x=>x.warehouse_id===primary.id)),old=balances.filter(x=>x.warehouse_id===legacy.id);
  if(old.length>1||old.some(x=>Number(x.quantity_on_hand)!==0||Number(x.quantity_reserved)!==0)||Number(local.quantity_on_hand)-Number(local.quantity_reserved)!==Number(local.quantity_available))throw Error("Остаток склада требует сверки.");
  if(cohortAction){
   const proof=await checkAttestedCohort(server,product.id,body.batchNumber,body.transferNumber,body.physicalConfirmed);
   const manifest={transfer_id:proof.transferId,batch_id:proof.batchId,product_id:product.id,quantity:proof.quantity,gtin:ATTESTED_COHORT.gtin};
   const verified=await processMarkedManifest({server,seller:PILOT.seller,warehouse:wh,call:ozon,readWarehouse:(w:string)=>readWarehouseStock(ozon,w),manifest,preview:true});
   if(verified.applied!==proof.quantity||verified.introduced!==0)throw Error("Состав пачки изменился.");
   const [cardRaw,settingsRaw]=await Promise.all([ozon("/v3/product/info/list",{offer_id:[PILOT.article]}),ozon("/v1/posting/fbs/settings/get",{})]);
   const card=one(Array.isArray(cardRaw?.items)?cardRaw.items:[]),settings=settingsRaw?.result??settingsRaw;
   if(settings?.processing_postings?.fbs_auto_ship!=="ENABLED"||settings?.processing_postings?.fbs_auto_split!=="ENABLED")throw Error("Ozon не подтвердил быструю сборку и автоматическое разделение отправлений для поштучной маркировки.");
   const remote=await readWarehouseStock(ozon,wh);
   const decision=primaryEnrollmentDecision({article:PILOT.article,sku:PILOT.sku,active:true,exactMapping:true,activeCard:exactPilotCard(card,one(external).ozon_product_id),channelEnabled:true,primaryFree:Number(local.quantity_available),explicitlyExcluded:false,paused:catalog.length+commands.length+attempts.length+sharedAttempts.length>0,category:"marked",cohort:{article:PILOT.article,sku:PILOT.sku,physicalConfirmed:true,ownershipConfirmed:true,current:true,available:proof.quantity},alreadyEnrolled:false});
   if(!decision.eligible||decision.target!==ATTESTED_COHORT.quantity||Number(local.quantity_reserved)!==0||!exactWarehouseStock(remote,0))throw Error("Не подтверждены точный нулевой остаток Ozon, карточка и свободный остаток всей пачки.");
   if(action==="cohort_check")return json(req,{enabled:capable,generalEnabled,status:"cohort_eligible",article:PILOT.article,target:decision.target,available:Number(local.quantity_available),marking:"APPLIED",batchNumber:ATTESTED_COHORT.batchNumber,transferNumber:ATTESTED_COHORT.transferNumber});
   if(!generalEnabled)throw Error("Автоматическая проверка пока выключена.");
   if(body.confirmed!==true)throw Error("Подтвердите включение автоматического обмена всей пачки без ввода КИЗ.");
   await requirePilotControl(server,true);
   if(!exactWarehouseStock(await readWarehouseStock(ozon,wh),0))throw Error("Остаток Ozon изменился.");
   const manifestId=await rpc(server,"primary_marked_manifest_attach",{p_actor:actor,p_batch:proof.batchId,p_transfer:proof.transferId,p_source:"owner_existing_transfer"});
   await rpc(server,"primary_marked_manifest_verify",{p_manifest:manifestId,p_seller:PILOT.seller,p_article:PILOT.article,p_sku:PILOT.sku,p_warehouse:Number(wh),p_codes:verified.proof,p_remote_zero:true});
   // No Ozon write here. The existing periodic shared worker sees one safely enrolled row.
   return json(req,{enabled:capable,generalEnabled,status:"cohort_enrolled",article:PILOT.article,target:decision.target,lastAgreedFree:0,marking:"APPLIED"});
  }
  const proof=await resolveSingleMark(server,{eligible:true,offerId:PILOT.article},body.code);
  const status=classify(proof.local,await readChzStatuses(server,proof.local));
  if(status.needs.length!==1||status.already.length!==0||proof.article!==PILOT.article||await exactFboConflict(server,proof))throw Error("Нужен собственный КИЗ готовой шапки в статусе «Нанесён», не входящий в FBO.");
  const cardRaw=await ozon("/v3/product/info/list",{offer_id:[PILOT.article]});
  const card=one(Array.isArray(cardRaw?.items)?cardRaw.items:[]);
  const remote=await readWarehouseStock(ozon,wh);
  const target=stockCandidate({localFree:Number(local.quantity_available),reserved:Number(local.quantity_reserved),legacyFree:0,physicalConfirmed:true,markStatus:"APPLIED",cardConfirmed:exactPilotCard(card,one(external).ozon_product_id),remoteZero:exactWarehouseStock(remote,0),blocked:catalog.length+commands.length+attempts.length+sharedAttempts.length>0,pilotExists:false});
  if(target!==1)throw Error("Не подтверждены готовность карточки, точный нулевой остаток Ozon и отсутствие другого обмена.");
  if(action==="check")return json(req,{enabled:capable,generalEnabled,status:"eligible",article:PILOT.article,target:1,available:Number(local.quantity_available),marking:"APPLIED"});
  if(body.confirmed!==true)throw Error("Подтвердите разовую публикацию одной шапки.");
  await singleAttempt({
   claim:async()=>{await requirePilotControl(server,true);return rpc(server,"chz_fbs_hat_pilot_offer_claim",{p_actor:actor,p_code:proof.codeId})},
   send:async()=>{
    // Fresh exact zero following the durable claim; a second listing is never attempted.
    if(!exactWarehouseStock(await readWarehouseStock(ozon,wh),0))throw Error("Остаток Ozon изменился.");
    const req=stockRequest(wh,PILOT.article,1);
    if(!verifyWriteResult(await ozon("/v2/products/stocks",req),req))throw Error("Публикация не подтверждена.");
    if(!exactWarehouseStock(await readWarehouseStock(ozon,wh),1))throw Error("Ozon не подтвердил один свободный остаток. Проверьте, не пришёл ли заказ.");
    return true;
   },
   confirm:()=>rpc(server,"chz_fbs_hat_pilot_offer_finish",{p_next:"listed"}),
   uncertain:()=>rpc(server,"chz_fbs_hat_pilot_offer_finish",{p_next:"uncertain"})
  });
  return json(req,{enabled:capable,generalEnabled,status:"listed",article:PILOT.article,target:1,marking:"APPLIED"});
 }catch(e){return json(req,{error:e instanceof Error?e.message:"Публикация не подтверждена."},409);}
}
