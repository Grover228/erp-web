import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2.104.0";
import {resolveSellerCredentials} from "../_shared/ozonSellerCredentials.ts";
import {resolveSingleMark,readChzStatuses} from "../ozon-fbs-orders/marking-chz.mjs";
import {classify} from "../chz-fbo-introduction/logic.mjs";
import {exactFboConflict,queueCapability} from "../ozon-fbs-orders/fbs-intro-enqueue.mjs";
import {PILOT,singleAttempt,readPilotControl,requirePilotControl} from "../ozon-fbs-hat-pilot/logic.mjs";
import {readWarehouseStock,stockRequest,verifyWriteResult} from "../ozon-fbs-stock-auto/logic.mjs";
import {exactPilotCard,exactWarehouseStock,stockCandidate} from "./logic.mjs";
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
  if(!["status","check","publish"].includes(action)||Object.keys(body).some(k=>!["action","code","physicalConfirmed","confirmed"].includes(k)))throw Error("Неизвестное действие.");
  const control=await readPilotControl(server),enabled=control.enabled&&control.stockEnabled;
  const capable=await queueCapability(server,enabled);
  const getOffer=async()=>{const existing=await rows(server.from("chz_fbs_hat_pilot_offer").select("status,confirmed_at").eq("seller_client_id",PILOT.seller).limit(2));if(existing.length>1)throw Error("Неоднозначный журнал пилота.");return existing[0]??null};
  const existing=await getOffer();
  if(action==="status")return json(req,{enabled:capable,status:existing?.status??"not_started",article:PILOT.article,target:existing?.status==="listed"?1:0});
  if(!capable||existing)throw Error("Публикация пилота пока недоступна или уже запускалась.");
  await requirePilotControl(server,true);
  if(body.physicalConfirmed!==true||typeof body.code!=="string")throw Error("Отсканируйте КИЗ и подтвердите физическое наличие одной выделенной шапки.");
  const creds=await resolveSellerCredentials();if(creds.clientId!==PILOT.seller||!creds.apiKey)throw Error("Подключение пилота не подтверждено.");
  const ozon=async(path:string,payload:unknown)=>{
   if(!["/v2/warehouse/list","/v1/product/info/warehouse/stocks","/v3/product/info/list","/v2/products/stocks"].includes(path)||path==="/v2/products/stocks"&&action!=="publish")throw Error("Операция вне пилота.");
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
  const proof=await resolveSingleMark(server,{eligible:true,offerId:PILOT.article},body.code);
  const status=classify(proof.local,await readChzStatuses(server,proof.local));
  if(status.needs.length!==1||status.already.length!==0||proof.article!==PILOT.article||await exactFboConflict(server,proof))throw Error("Нужен собственный КИЗ готовой шапки в статусе «Нанесён», не входящий в FBO.");
  const cardRaw=await ozon("/v3/product/info/list",{offer_id:[PILOT.article]});
  const card=one(Array.isArray(cardRaw?.items)?cardRaw.items:[]);
  const remote=await readWarehouseStock(ozon,wh);
  const target=stockCandidate({localFree:Number(local.quantity_available),reserved:Number(local.quantity_reserved),legacyFree:0,physicalConfirmed:true,markStatus:"APPLIED",cardConfirmed:exactPilotCard(card,one(external).ozon_product_id),remoteZero:exactWarehouseStock(remote,0),blocked:catalog.length+commands.length+attempts.length+sharedAttempts.length>0,pilotExists:false});
  if(target!==1)throw Error("Не подтверждены готовность карточки, точный нулевой остаток Ozon и отсутствие другого обмена.");
  if(action==="check")return json(req,{enabled:capable,status:"eligible",article:PILOT.article,target:1,available:Number(local.quantity_available),marking:"APPLIED"});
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
  return json(req,{enabled:capable,status:"listed",article:PILOT.article,target:1,marking:"APPLIED"});
 }catch(e){return json(req,{error:e instanceof Error?e.message:"Публикация не подтверждена."},409);}
}
