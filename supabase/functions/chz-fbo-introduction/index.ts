import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import { packing, prepareLocal, classify, makeDocument, responseId, docStatus, uuid } from "./logic.mjs";
const allowed=new Set(["https://streetstream.ru","https://www.streetstream.ru"]);
const TRUE3="https://markirovka.crpt.ru/api/v3/true-api";
const TRUE4="https://markirovka.crpt.ru/api/v4/true-api";
const DOC="chz_fbo_intro_documents", CLAIM="chz_fbo_intro_batch_claims";
const safeCols="id,route,boxes,summary,status,external_id,upstream_status,detail,created_at,updated_at";
function env(){
 const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),anon=Deno.env.get("SUPABASE_ANON_KEY");
 if(!url||!service||!anon) throw Error("Нет настройки ERP.");
 return {url,service,anon};
}
function response(req:Request,v:any,status=200){
 const origin=req.headers.get("origin")||"";
 return new Response(JSON.stringify(v),{status,headers:{...(allowed.has(origin)?{"Access-Control-Allow-Origin":origin}:{}),"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Cache-Control":"no-store","Content-Type":"application/json","Vary":"Origin"}});
}
async function db(table:string,query="",method="GET",body?:any){
 const {url,service}=env();
 const r=await fetch(url+"/rest/v1/"+table+"?"+query,{
  method,headers:{Authorization:"Bearer "+service,apikey:service,"Content-Type":"application/json",Prefer:"return=representation"},
  ...(body!==undefined?{body:JSON.stringify(body)}:{}),redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!r.ok){if(r.status===409)throw Error("Пачка уже входит в другой сохранённый документ. Проверьте журнал.");throw Error("ERP не подтвердила операцию ("+r.status+").");}
 return r.json();
}
const inFilter=(ids:string[])=>"in.("+ids.join(",")+")";
async function admin(req:Request){
 const {url,anon}=env(),auth=req.headers.get("authorization")||"";
 if(!/^Bearer \S+$/i.test(auth))throw Error("Войдите в ERP.");
 const r=await fetch(url+"/auth/v1/user",{headers:{Authorization:auth,apikey:anon},redirect:"error",signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error("Войдите в ERP.");
 const u=await r.json();if(!uuid(u.id))throw Error("Войдите в ERP.");
 const rows=await db("employees","auth_user_id=eq."+u.id+"&select=app_role,is_active&limit=2");
 if(rows.length!==1||rows[0].app_role!=="admin"||rows[0].is_active===false)throw Error("Доступ только администратору.");
 return u.id;
}
async function token(){
 const rows=await db("chz_integration_state","key=eq.default&select=gis_token,gis_expires_at&limit=1");
 const s=rows[0];if(!s?.gis_token||Date.parse(s.gis_expires_at)<=Date.now())throw Error("Сессия ГИС МТ истекла. Войдите в основном разделе Честный ЗНАК.");
 return String(s.gis_token);
}
async function gis(path:string,t:string,body?:any){
 const r=await fetch(path,{method:body===undefined?"GET":"POST",headers:{Authorization:"Bearer "+t,Accept:"application/json","Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:"error",signal:AbortSignal.timeout(35000)});
 const text=await r.text();let value;try{value=JSON.parse(text)}catch{value=text}
 if(!r.ok)throw Error("Честный ЗНАК ответил HTTP "+r.status+". Проверьте подключение и документ.");
 return value;
}
async function localData(boxes:any){
 const ids=packing(boxes);
 const batches=await db("production_batches","select=id,batch_number,production_order_id,status,current_operation_order,quantity,completed_quantity,chz_gtin,chz_codes_allocated,product_name,product_article&id="+inFilter(ids)+"&order=id");
 if(batches.length!==ids.length)throw Error("Не найдены все отсканированные пачки.");
 const orderIds=[...new Set<string>(batches.map((b:any)=>b.production_order_id))];
 const [orders,operations]=await Promise.all([
  db("production_orders","select=id,product_id,product:products(name,article)&id="+inFilter(orderIds)+"&order=id"),
  db("production_order_operations","select=production_order_id,sort_order&production_order_id="+inFilter(orderIds)),
 ]);
 const productIds=[...new Set<string>(orders.map((o:any)=>o.product_id))];
 if(!productIds.length)throw Error("Нет изделий в производстве.");
 const [mappings,codes]=await Promise.all([
  db("chz_product_mappings","select=product_id,gtin,tnved,good_mark_flag,good_turn_flag,raw_data&product_id="+inFilter(productIds)),
  db("chz_marking_codes","select=id,code,production_batch_id,status,printed_at,applied_at&production_batch_id="+inFilter(ids)+"&order=id&limit=1000"),
 ]);
 return prepareLocal(boxes,batches,orders,operations,mappings,codes);
}
async function evaluate(boxes:any,t:string){
 const local=await localData(boxes);
 const result=classify(local,await gis(TRUE3+"/cises/info?pg=lp",t,local.all.map(c=>c.cis)));
 const document=makeDocument(local,result.needs);
 const summary={packs:local.packRows,total:local.all.length,toIntroduce:result.needs.length,alreadyIntroduced:result.already.length};
 return {local,result,document,summary};
}
function view(row:any){
 const {document_text,created_by,...safe}=row;return safe;
}
async function getDoc(id:unknown,user:string,all=false){
 if(!uuid(id))throw Error("Укажите документ.");
 const rows=await db(DOC,"id=eq."+id+"&created_by=eq."+user+"&select="+(all?"*":safeCols)+"&limit=1");
 if(rows.length!==1)throw Error("Документ не найден.");
 return rows[0];
}
async function appendStatus(row:any,patch:any,expected?:string){
 const rows=await db(DOC,"id=eq."+row.id+"&created_by=eq."+row.created_by+(expected?"&status=eq."+expected:""),"PATCH",{...patch,updated_at:new Date().toISOString()});
 if(rows.length!==1)throw Error("Документ изменился. Обновите журнал.");
 return rows[0];
}
function b64(s:string){let x="";for(const b of new TextEncoder().encode(s))x+=String.fromCharCode(b);return btoa(x);}
async function getOzonDraft(id:string){
 const rows=await db("ozon_fbo_drafts","draft_id=eq."+id+"&select=draft_id,order_id,supply_id,status,archived,kanban_stage,workflow_data&limit=2");
 if(rows.length!==1||rows[0].archived||rows[0].kanban_stage==="CANCELLED")throw Error("Черновик Ozon отсутствует или отменён.");
 return rows[0];
}
function aggregate(items:any[]){
 if(!Array.isArray(items)||!items.length)throw Error("Нет товарного состава поставки.");
 const map=new Map<string,number>();
 for(const i of items){const name=String(i.article||i.offerId||i.offer_id||i.contractor_item_code||"").toLowerCase(),n=Number(i.quantity);
 if(!name||!Number.isSafeInteger(n)||n<=0)throw Error("Некорректный состав поставки.");
 map.set(name,(map.get(name)||0)+n);}
 return JSON.stringify([...map.entries()].sort((a,b)=>a[0].localeCompare(b[0])));
}
function matchOzonItems(packs:any[],items:any[]){if(aggregate(packs)!==aggregate(items))throw Error("Состав отсканированных пачек не совпадает с составом поставки Ozon.");}
// Direct PVZ item QR labels are not published through Seller API (Ozon for dev, 14.11.2026).
// A direct order is created in Seller. If the read API exposes it, independently check its exact composition.
async function ozonRead(path:string,body:any){
 const ozonCredentials=await resolveSellerCredentials();
 const client=ozonCredentials.clientId,key=ozonCredentials.apiKey;
 if(!client||!key)throw Error("Нет подключения Ozon.");
 const r=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":client,"Api-Key":key,"Content-Type":"application/json"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(16000)});
 if(r.status===429)throw Error("Ozon ограничил частоту запросов. Документ не отправлен. Подождите немного и повторите сверку один раз.");
 if(!r.ok)throw Error("Ozon не вернул заявку ("+r.status+").");
 return r.json();
}
function targetMatch(row:any){
 const s=(String(row.name||"")+" "+String(row.address||"")).toLowerCase().replace(/ё/g,"е").replace(/a/g,"а");
 return s.includes("саранск")&&s.includes("семашко")&&/(?:^|[^0-9])9\s*[а](?:[^а-я0-9]|$)/u.test(s)&&["WAREHOUSE_TYPE_DELIVERY_POINT","WAREHOUSE_TYPE_ORDERS_RECEIVING_POINT"].includes(String(row.warehouse_type));
}
async function lookupDirectPoint(){
 const queries=["Саранск Семашко 9А","Семашко","САРАНСК_СЕМАШКО"];
 const results=new Map<string,any>();let successful=0;const errors=[];
 for(const search of queries){
  try{
   const data=await ozonRead("/v1/warehouse/fbo/list",{filter_by_supply_type:["CREATE_TYPE_DIRECT"],search});
   const rows=data?.search||data?.result?.search||data?.result||[];
   if(!Array.isArray(rows))throw Error("Неожиданный ответ Ozon.");
   successful++;
   for(const row of rows){if(row?.warehouse_id)results.set(String(row.warehouse_id),row);}
   if([...results.values()].some(targetMatch))break;
  }catch(e){errors.push(e instanceof Error?e.message:"Ошибка API");}
 }
 if(!successful)throw Error("Проверка прямых точек не удалась. "+errors.join("; "));
 const candidates=[...results.values()].filter(targetMatch);
 const points=candidates.map(r=>({id:String(r.warehouse_id),name:String(r.name||""),address:String(r.address||""),type:String(r.warehouse_type||"")}));
 // The cluster endpoint must independently show the same point among storage warehouses.
 const matches:any[]=[];
 let clusterChecked=false;
 if(points.length){
  try{
   const raw=await ozonRead("/v1/cluster/list",{cluster_type:"CLUSTER_TYPE_OZON"});
   const clusters=raw?.clusters||raw?.result?.clusters||[];
   if(!Array.isArray(clusters))throw Error("Некорректный список кластеров");
   clusterChecked=true;
   for(const c of clusters){
    const warehouses=(c.logistic_clusters||[]).flatMap((l:any)=>l.warehouses||[]);
    for(const point of points)if(warehouses.some((w:any)=>String(w.warehouse_id)===point.id))matches.push({pointId:point.id,clusterId:String(c.id),clusterName:String(c.name||"")});
   }
  }catch{}
 }
 return {points,clusterMatches:matches,clusterChecked,successful,matched:points.length>0,checkedAt:new Date().toISOString(),returned:results.size};
}
async function directOrder(number:string,packs:any[],withItems=false){
 const response=await ozonRead("/v3/supply-order/get",{order_ids:[number]});
 const orders=response?.orders||response?.result?.orders||[];
 const order=orders.find((o:any)=>String(o.order_id)===number);
 if(!order)throw Error("Ozon не вернул заявку с этим внутренним номером.");
 const state=String(order.state||order.status||"");
 if(/CANCEL|REJECT|ERROR/i.test(state))throw Error("Заявка Ozon отменена или недоступна.");
 if(!Array.isArray(order.supplies)||order.supplies.length!==1)throw Error("В заявке несколько поставок или состав ещё не готов.");
 const supply=order.supplies[0],bundleId=String(supply?.bundle_id||"");
 if(!bundleId)throw Error("Ozon не вернул товарный состав.");
 const bundle=await ozonRead("/v1/supply-order/bundle",{bundle_ids:[bundleId],is_asc:true,limit:100,query:"",sort_field:"SKU"});
 const items=bundle?.items||bundle?.result?.items||[];
 matchOzonItems(packs,items);
 return {orderId:number,orderNumber:String(order.order_number||number),supplyId:String(supply.supply_id||""),apiState:state,verifiedItems:true,...(withItems?{items}: {})};
}
function directConfirmation(row:any){
 const d=row.summary.direct;
 if(!d||!d.labelsConfirmed||!d.quantitiesConfirmed||!d.orderNumber||!d.address)throw Error("Сначала оформите прямую поставку в Ozon Seller и подтвердите её состав и поштучные QR-этикетки.");
 return d;
}
async function requireOzonMatch(row:any,boxesRequired:boolean){
 if(["warehouse","pvz_crossdock"].includes(row.route)&&row.summary.externalPvz){
  const linked=row.summary.externalPvz;
  if(!linked.orderId||!linked.orderNumber||!linked.verifiedItems)throw Error("Сначала свяжите существующую поставку через API.");
  // One successful exact order/bundle check covers the short signing flow, not every UI click.
  // Older 208 rows with document_text were necessarily checked before that document was saved.
  const checked=Date.parse(linked.checkedAt||(row.document_text?row.updated_at:linked.verifiedAt)||"");
  const age=Date.now()-checked;
  if(Number.isFinite(age)&&age>=0&&age<5*60_000)return;
  const current=await directOrder(linked.orderId,row.summary.packs);
  if(current.orderNumber!==linked.orderNumber)throw Error("Заявка Ozon изменилась.");
  row.summary.externalPvz={...linked,checkedAt:new Date().toISOString()};
  // Persist only the verified snapshot, including before a detached signature; never a CHZ submission.
  if(row.document_text){
   const refreshed=await db(DOC,"id=eq."+row.id+"&created_by=eq."+row.created_by+"&updated_at=eq."+encodeURIComponent(row.updated_at)+"&status=eq.draft","PATCH",{summary:row.summary,updated_at:new Date().toISOString()});
   if(refreshed.length!==1)throw Error("Подборка изменена, обновите журнал.");
   row.updated_at=refreshed[0].updated_at;
  }
  return;
 }
 if(row.route==="pvz_direct"){
  const direct=directConfirmation(row);
  if(direct.verifiedItems)await directOrder(direct.orderId,row.summary.packs);
  return;
 }
 const id=row.summary.ozonDraftId;if(!id)throw Error("Сначала оформите поставку Ozon по сохранённой подборке.");
 const r=await getOzonDraft(String(id));
 matchOzonItems(row.summary.packs,r.workflow_data?.items);
 if(!r.order_id||!r.supply_id||r.status!=="SUCCESS")throw Error("Ozon ещё не подтвердил реальную поставку.");
 const supplyItems=r.workflow_data?.supplyItems;
 matchOzonItems(row.summary.packs,supplyItems);
 if(boxesRequired){
  const actual=r.workflow_data?.boxAllocations;
  if(!Array.isArray(actual)||actual.length!==row.boxes.length)throw Error("Сначала сохраните комплектацию грузомест Ozon.");
  const keys=new Map<string,string>(supplyItems.map((i:any)=>[String(i.contractor_item_code||i.offer_id||i.sku||i.barcode||""),String(i.offer_id||i.contractor_item_code||"")]));
  for(let j=0;j<row.boxes.length;j++){
   const expected=row.summary.packs.filter((p:any)=>row.boxes[j].includes(p.id));
   const packed=Object.entries(actual[j]||{}).filter(([,q])=>Number(q)>0).map(([key,quantity])=>({article:keys.get(key),quantity}));
   matchOzonItems(expected,packed);
  }
 }
}
async function existingPvzRow(id:any,user:string){
 const row=await getDoc(id,user,true);const linked=row.summary.externalPvz;
 if(!["warehouse","pvz_crossdock"].includes(row.route)||!linked?.verifiedItems||!/^\d+$/.test(linked.supplyId))throw Error("Сначала свяжите заявку Ozon.");
 return {row,linked};
}
async function cargoSnapshot(row:any,linked:any){
 const res=await ozonRead("/v1/cargoes/get",{supply_ids:[linked.supplyId]});
 const supplies=res?.supply||res?.result?.supply;
 if(!Array.isArray(supplies))throw Error("Ozon вернул неизвестный формат грузомест.");
 const supply=supplies.find((x:any)=>String(x.supply_id)===linked.supplyId);
 if(supply&&!Array.isArray(supply.cargoes))throw Error("Ozon не вернул грузоместа этой поставки.");
 const cargoes=supply?.cargoes||[];
 const ids=cargoes.map((c:any)=>String(c.cargo_id||""));
 if(ids.some((i:string)=>!/^\d+$/.test(i))||new Set(ids).size!==ids.length)throw Error("Некорректные ID грузомест.");
 let contentVerified=false;
 // This pilot prints only a single known box; no ambiguous allocation or replacement.
 if(cargoes.length===1&&row.boxes.length===1&&cargoes[0]?.bundle_id){
  const bundle=await ozonRead("/v1/supply-order/bundle",{bundle_ids:[String(cargoes[0].bundle_id)],is_asc:true,limit:100,query:"",sort_field:"SKU"});
  const items=bundle?.items||bundle?.result?.items||[];
  if(items.length){matchOzonItems(row.summary.packs,items);contentVerified=true;}
 }
 const old=linked.cargo||{},same=JSON.stringify(old.ids||[])===JSON.stringify(ids);
 return {...(same?old:{}),ids,contentVerified,checkedAt:new Date().toISOString()};
}
async function saveLinked(row:any,linked:any){
 const changed=await db(DOC,"id=eq."+row.id+"&created_by=eq."+row.created_by+"&updated_at=eq."+encodeURIComponent(row.updated_at),"PATCH",{summary:{...row.summary,externalPvz:linked},updated_at:new Date().toISOString()});
 if(changed.length!==1)throw Error("Заявка изменена. Обновите журнал.");
 return view(changed[0]);
}
async function handle(body:any,user:string){
 if(body.action==="rebind_warehouse_order"){
  const {row,linked}=await existingPvzRow(body.id,user);
  if(row.status!=="confirmed"&&row.status!=="already_introduced")throw Error("Сначала завершите проверку маркировки.");
  const orderId=String(body.orderId||"").trim(),expectedNumber=String(body.orderNumber||"").trim();
  if(!/^\d{1,18}$/.test(orderId)||!/^\d{1,18}$/.test(expectedNumber)||orderId===linked.orderId)throw Error("Укажите новую складскую заявку.");
  const oldRes=await ozonRead("/v3/supply-order/get",{order_ids:[linked.orderId]});
  const old=(oldRes?.orders||oldRes?.result?.orders||[]).find((o:any)=>String(o.order_id)===linked.orderId);
  if(!old||String(old.state||old.status)!=="CANCELLED")throw Error("Ozon ещё не подтвердил отмену предыдущей заявки.");
  const next=await directOrder(orderId,row.summary.packs);
  if(next.orderNumber!==expectedNumber)throw Error("Номер новой заявки не совпадает.");
  const conflicts=await db(DOC,"created_by=eq."+user+"&summary->externalPvz->>orderId=eq."+orderId+"&select=id&limit=2");
  if(conflicts.some((r:any)=>r.id!==row.id))throw Error("Заявка уже связана с другой подборкой.");
  return {document:await saveLinked(row,{...next,placement:"warehouse",verifiedAt:new Date().toISOString(),previousOrders:[...(linked.previousOrders||[]),{orderId:linked.orderId,orderNumber:linked.orderNumber,apiState:"CANCELLED"}]})};
 }
 if(body.action==="warehouse_cargo_create"){
  const {row,linked}=await existingPvzRow(body.id,user);
  if(linked.placement!=="warehouse"||row.boxes.length!==1)throw Error("Действие доступно только для одной складской коробки.");
  if(linked.cargo?.creationAttemptAt||linked.cargo?.creationOperationId)throw Error("Операция уже запускалась. Проверьте грузоместо.");
  const order=await directOrder(linked.orderId,row.summary.packs,true);
  if(order.orderNumber!==linked.orderNumber||order.supplyId!==linked.supplyId||order.apiState!=="DATA_FILLING")throw Error("Ozon не разрешает заполнение этой поставки.");
  const cargo=await cargoSnapshot(row,linked);
  if(cargo.ids.length)throw Error("Грузоместо уже существует. ERP не заменяет напечатанные этикетки.");
  const items=(order as any).items.map((i:any)=>({offer_id:String(i.offer_id||i.contractor_item_code||""),barcode:String(i.barcode||""),quant:Math.max(1,Number(i.quant||1)),quantity:Number(i.quantity)}));
  if(items.some((i:any)=>!i.offer_id||!i.barcode||!Number.isSafeInteger(i.quantity)||i.quantity<=0))throw Error("Ozon не вернул штрихкод или точный состав.");
  await saveLinked(row,{...linked,cargo:{...cargo,creationAttemptAt:new Date().toISOString()}});
  const result=await ozonRead("/v1/cargoes/create",{supply_id:Number(linked.supplyId),delete_current_version:false,cargoes:[{key:"box-001",value:{type:"BOX",items}}]});
  const operationId=String(result.operation_id||result.result?.operation_id||"");
  if(!operationId)throw Error("Запрос грузоместа не подтверждён. Повтор заблокирован до сверки.");
  const current=await getDoc(body.id,user,true);return {document:await saveLinked(current,{...current.summary.externalPvz,cargo:{...current.summary.externalPvz.cargo,creationOperationId:operationId}})};
 }
 if(body.action==="warehouse_cargo_check"){
  const {row,linked}=await existingPvzRow(body.id,user),op=linked.cargo?.creationOperationId;
  if(!op)throw Error("Сначала отправьте состав коробки.");
  const result=await ozonRead("/v2/cargoes/create/info",{operation_id:op});
  const status=String(result.status||result.result?.status||"IN_PROGRESS");
  if(status==="FAILED")throw Error("Ozon отказал в создании грузоместа. Повтор заблокирован до сверки.");
  if(status!=="SUCCESS")return {document:view(row)};
  const cargo=await cargoSnapshot(row,linked);return {document:await saveLinked(row,{...linked,cargo:{...cargo,creationOperationId:op}})};
 }
 if(body.action==="external_pvz_refresh"){
  const {row,linked}=await existingPvzRow(body.id,user);
  const order=await directOrder(linked.orderId,row.summary.packs);
  if(order.orderNumber!==linked.orderNumber||order.supplyId!==linked.supplyId)throw Error("Заявка Ozon изменилась.");
  const cargo=await cargoSnapshot(row,linked);
  return {document:await saveLinked(row,{...linked,apiState:order.apiState,cargo})};
 }
 if(body.action==="external_pvz_label_start"){
  const {row,linked}=await existingPvzRow(body.id,user);
  const cargo=linked.cargo;
  if(!cargo||cargo.ids?.length!==1||row.boxes.length!==1)throw Error("Сначала проверьте, что имеется ровно одно грузоместо.");
  if(linked.placement==="warehouse"&&!cargo.contentVerified)throw Error("Сначала подтвердите точный состав коробки через Ozon API.");
  if(cargo.labelOperationId||cargo.labelUrl||cargo.fileGuid)return {document:view(row)};
  if(cargo.labelAttemptAt)throw Error("Запрос этикетки уже запускался. Повтор заблокирован до сверки.");
  const age=Date.now()-Date.parse(cargo.checkedAt);
  if(!Number.isFinite(age)||age<0||age>5*60_000)throw Error("Сначала обновите грузоместо через Ozon API.");
  const saved=await saveLinked(row,{...linked,cargo:{...cargo,labelAttemptAt:new Date().toISOString()}});
  const result=await ozonRead("/v1/cargoes-label/create",{supply_id:Number(linked.supplyId),cargoes:[{cargo_id:Number(cargo.ids[0])}]});
  const operationId=String(result.operation_id||result.result?.operation_id||"");
  if(!operationId)throw Error("Ozon не подтвердил запрос этикетки. Повтор заблокирован.");
  const next=await getDoc(body.id,user,true);
  return {document:await saveLinked(next,{...next.summary.externalPvz,cargo:{...next.summary.externalPvz.cargo,labelOperationId:operationId,labelStatus:"IN_PROGRESS"}})};
 }
 if(body.action==="external_pvz_label_get"){
  const {row,linked}=await existingPvzRow(body.id,user),cargo=linked.cargo;
  if(!cargo?.labelOperationId)throw Error("Сначала запросите этикетку.");
  const result=await ozonRead("/v1/cargoes-label/get",{operation_id:cargo.labelOperationId});
  const status=String(result.status||result.result?.status||"IN_PROGRESS"),rawUrl=String(result.result?.file_url||""),guid=String(result.result?.file_guid||result.result?.file_id||"");
  const labelUrl=/^https:\/\//i.test(rawUrl)?rawUrl:"";
  const fileGuid=/^[a-zA-Z0-9_-]{1,150}$/.test(guid)?guid:"";
  return {document:await saveLinked(row,{...linked,cargo:{...cargo,labelStatus:status,labelUrl,fileGuid}})};
 }
 if(body.action==="external_pvz_label_pdf"){
  const {row,linked}=await existingPvzRow(body.id,user),cargo=linked.cargo;
  if(!cargo||cargo.labelStatus!=="SUCCESS")throw Error("PDF ещё не готов.");
  const storageUrl=(value:any)=>{try{const u=new URL(String(value));return u.protocol==="https:"&&!u.username&&!u.password&&/^ir-\d+\.ozone\.ru$/i.test(u.hostname)&&u.pathname.startsWith("/s3/supplier-document-parser/")?u.href:null;}catch{return null;}};
  // Ozon provides a short-lived signed storage URL; do not send Seller API credentials to it.
  let href=storageUrl(cargo.labelUrl),r:Response|undefined;
  if(href)r=await fetch(href,{redirect:"error",signal:AbortSignal.timeout(20000)});
  if((!r||[403,404].includes(r.status))&&cargo.labelOperationId){
   const label=await ozonRead("/v1/cargoes-label/get",{operation_id:cargo.labelOperationId});
   const fresh=storageUrl(label.result?.file_url);
   if(fresh&&fresh!==href)r=await fetch(fresh,{redirect:"error",signal:AbortSignal.timeout(20000)});
  }
  if(!r?.ok)throw Error("Ozon не отдал файл этикетки ("+(r?.status||"нет ссылки")+").");
  const bytes=new Uint8Array(await r.arrayBuffer());if(bytes.length>2_000_000||new TextDecoder().decode(bytes.slice(0,5))!=="%PDF-")throw Error("Получен не PDF.");
  let result=bytes;
  if(body.format!=="original"){
   const {imposeBoxLabels}=await import("./label-layout.mjs");
   const [pdfLib,fontkit]=await Promise.all([import("npm:pdf-lib@1.17.1"),import("npm:@pdf-lib/fontkit@1.1.1")]);
   result=await imposeBoxLabels(bytes,row.boxes.map((ids:string[])=>row.summary.packs.filter((p:any)=>ids.includes(p.id))),pdfLib,fontkit);
  }
  let raw="";for(const b of result)raw+=String.fromCharCode(b);return {pdf:btoa(raw)};
 }
 if(body.action==="sync_linked_statuses"){
  const rows=await db(DOC,"created_by=eq."+user+"&select=*&order=created_at.desc&limit=60");
  const confirmedStates=new Set(["ACCEPTED_AT_SUPPLY_WAREHOUSE","IN_TRANSIT","ACCEPTANCE_AT_STORAGE_WAREHOUSE","REPORTS_CONFIRMATION_AWAITING","COMPLETED"]);
  const external=rows.filter((r:any)=>r.summary.externalPvz?.verifiedItems&&/^\d+$/.test(String(r.summary.externalPvz.orderId))&&!["COMPLETED","CANCELLED","EXPIRED"].includes(r.summary.externalPvz.apiState));
  let states=new Map<string,string>();
  if(external.length){const raw=await ozonRead("/v3/supply-order/get",{order_ids:external.map((r:any)=>String(r.summary.externalPvz.orderId))});for(const o of raw?.orders||raw?.result?.orders||[])if(o?.state)states.set(String(o.order_id),String(o.state));}
  const now=new Date().toISOString();
  for(const row of rows){
   const linked=row.summary.externalPvz,draftId=row.summary.ozonDraftId;
   let state=linked?states.get(String(linked.orderId))||linked.apiState:"";
   if(!linked&&draftId&&/^\d+$/.test(String(draftId))){const drafts=await db("ozon_fbo_drafts","draft_id=eq."+draftId+"&select=ozon_state&limit=1");state=drafts[0]?.ozon_state||"";}
   if(!state)continue;
   const shipment=row.summary.shipment||{};
   const first=confirmedStates.has(state)&&!shipment.handoffObservedAt;
   const stateChanged=linked&&linked.apiState!==state;
   if(!first&&!stateChanged)continue;
   await db(DOC,"id=eq."+row.id+"&created_by=eq."+user+"&updated_at=eq."+encodeURIComponent(row.updated_at),"PATCH",{summary:{...row.summary,...(stateChanged?{externalPvz:{...linked,apiState:state}}:{}),shipment:{...shipment,...(first?{handoffObservedAt:now}:{})}},updated_at:now});
  }
  return {ok:true};
 }
 if(body.action==="wizard_labels_pdf"){
  const row=await getDoc(body.id,user,true);
  if(!row.summary.ozonDraftId||row.summary.externalPvz||row.route!=="warehouse")throw Error("Нет складской заявки с QR-подборкой.");
  await requireOzonMatch(row,true);
  const draft=await getOzonDraft(String(row.summary.ozonDraftId)), data=draft.workflow_data;
  const cargoes=data?.cargoes,labels=data?.boxLabels;
  if(!Array.isArray(cargoes)||cargoes.length!==row.boxes.length||!labels)throw Error("Количество грузомест не совпадает.");
  const {imposeBoxLabels}=await import("./label-layout.mjs");
  const [pdfLib,fontkit]=await Promise.all([import("npm:pdf-lib@1.17.1"),import("npm:@pdf-lib/fontkit@1.1.1")]);
  const ordered=await pdfLib.PDFDocument.create(),used=new Set();
  const storageUrl=(value:any,cargoId:string)=>{try{const u=new URL(String(value));const disp=u.searchParams.get("response-content-disposition")||"";return u.protocol==="https:"&&!u.username&&!u.password&&/^ir-\d+\.ozone\.ru$/i.test(u.hostname)&&u.pathname.startsWith("/s3/supplier-document-parser/")&&disp.includes('filename="tag_'+cargoId+'.pdf"')?u.href:null;}catch{return null;}};
  for(let i=0;i<row.boxes.length;i++){
   const key="box-"+String(i+1).padStart(3,"0"),matches=cargoes.filter((c:any)=>c.key===key);
   const id=String(matches[0]?.value?.cargo_id||"");
   if(matches.length!==1||!/^\d+$/.test(id)||used.has(id))throw Error("Нельзя однозначно связать коробку "+(i+1)+" с грузоместом.");
   used.add(id);const label=labels[id];if(label?.status!=="SUCCESS"||!label.operationId)throw Error("Этикетка коробки "+(i+1)+" ещё не готова.");
   let href=storageUrl(label.fileUrl,id),r:Response|undefined;
   if(href)r=await fetch(href,{redirect:"error",signal:AbortSignal.timeout(20000)});
   if((!r||[403,404].includes(r.status))&&label.operationId){const fresh=await ozonRead("/v1/cargoes-label/get",{operation_id:label.operationId});href=storageUrl(fresh.result?.file_url,id);if(href)r=await fetch(href,{redirect:"error",signal:AbortSignal.timeout(20000)});}
   if(!r?.ok)throw Error("Ozon не отдал PDF для коробки "+(i+1)+".");
   const bytes=new Uint8Array(await r.arrayBuffer());
   if(bytes.length>2_000_000||new TextDecoder().decode(bytes.slice(0,5))!=="%PDF-")throw Error("Неверная этикетка коробки "+(i+1)+".");
   const src=await pdfLib.PDFDocument.load(bytes);if(src.getPageCount()!==1)throw Error("Ожидалась одна этикетка для коробки "+(i+1)+".");
   for(const page of await ordered.copyPages(src,[0]))ordered.addPage(page);
  }
  const result=await imposeBoxLabels(await ordered.save(),row.boxes.map((ids:string[])=>row.summary.packs.filter((p:any)=>ids.includes(p.id))),pdfLib,fontkit);
  let raw="";for(const b of result)raw+=String.fromCharCode(b);return {pdf:btoa(raw)};
 }
 if(body.action==="pvz_lookup")return {lookup:await lookupDirectPoint()};
 if(body.action==="list")return {documents:await db(DOC,"created_by=eq."+user+"&select="+safeCols+"&order=created_at.desc&limit=20")};
 if(body.action==="inspect_pack"){
  const number=String(body.number||"").toUpperCase();
  if(!/^PK-[0-9]+$/.test(number))throw Error("Нужен QR производственной пачки PK-…");
  const batches=await db("production_batches","select=id&batch_number=eq."+encodeURIComponent(number)+"&limit=2");
  if(batches.length!==1)throw Error(number+": пачка не найдена.");
  const id=batches[0].id;
  const claims=await db(CLAIM,"batch_id=eq."+id+"&select=document_id&limit=1");
  if(claims.length)throw Error(number+": уже включена в другой документ ЧЗ.");
  const local=await localData([[id]]);
  const {number:packNumber,quantity,article,name}=local.packRows[0];
  return {pack:{id,number:packNumber,quantity,article,name}};
 }
 if(body.action==="save_selection"){
  const route=String(body.route||"");
  if(!["warehouse","pvz_direct","pvz_crossdock"].includes(route))throw Error("Выберите способ поставки.");
  const ids=packing(body.boxes);
  const claims=await db(CLAIM,"batch_id="+inFilter(ids)+"&select=batch_id,document_id");
  if(claims.length)throw Error("Одна из пачек уже включена в документ. Откройте журнал.");
  const local=await localData(body.boxes);
  if(route==="pvz_direct"&&local.all.length>300)throw Error("Прямая поставка в ПВЗ ограничена 300 изделиями; разделите подборку.");
  const existing=await db(DOC,"created_by=eq."+user+"&route=eq."+route+"&boxes=eq."+encodeURIComponent(JSON.stringify(body.boxes))+"&select="+safeCols+"&order=created_at.desc&limit=1");
  if(existing.length&&!body.planId)return {document:existing[0]};
  if(body.planId&&existing.some((d:any)=>d.id!==body.planId))throw Error("Этот состав уже сохранён в другой заявке.");
  const summary={packs:local.packRows,total:local.all.length,toIntroduce:null,alreadyIntroduced:null};
  if(body.planId){
   const plan=await getDoc(body.planId,user,true);
   if(plan.route!=="warehouse"||route!=="warehouse"||plan.status!=="draft"||!plan.summary.plan||plan.document_text||plan.summary.ozonAttemptAt||plan.summary.ozonDraftId||plan.summary.externalPvz)throw Error("План уже оформляется или недоступен.");
   if(plan.boxes.length&&JSON.stringify(plan.boxes)!==JSON.stringify(body.boxes)&&body.replaceConfirmed!==true)throw Error("Подтвердите изменение фактического состава.");
   const planned=plan.summary.plan.boxes;
   if(!Array.isArray(planned)||!planned.length)throw Error("План коробок некорректен.");
   const differs=planned.length!==body.boxes.length||body.boxes.some((ids:string[],i:number)=>{
    const packs=local.packRows.filter((p:any)=>ids.includes(p.id)), expected=planned[i];
    return !expected||packs.length!==expected.packs||packs.some((p:any)=>p.article!==expected.article)||(expected.quantity!==undefined&&packs.reduce((n:number,p:any)=>n+p.quantity,0)!==expected.quantity);
   });
   if(differs&&body.acceptPlanDifference!==true)throw Error("Факт отличается от плана. Подтвердите сохранение фактического состава.");
   const changed=await db(DOC,"id=eq."+plan.id+"&created_by=eq."+user+"&updated_at=eq."+encodeURIComponent(plan.updated_at)+"&status=eq.draft","PATCH",{boxes:body.boxes,summary:{...summary,plan:plan.summary.plan},updated_at:new Date().toISOString()});
   if(changed.length!==1)throw Error("План изменился. Обновите список.");
   return {document:view(changed[0])};
  }
  const rows=await db(DOC,"","POST",{created_by:user,route,boxes:body.boxes,summary,document_text:"",status:"draft"});
  return {document:view(rows[0])};
 }
 if(body.action==="bind_direct"){
  const row=await getDoc(body.id,user,true);
  if(row.route!=="pvz_direct"||row.status!=="draft"||row.document_text)throw Error("Нельзя изменить привязку этой подборки.");
  const orderNumber=String(body.orderNumber||"").trim(),address=String(body.address||"").trim();
  if(!orderNumber||orderNumber.length>100||!address||address.length>160||body.quantitiesConfirmed!==true||body.labelsConfirmed!==true)throw Error("Укажите заявку, ПВЗ и подтвердите состав и QR-этикетки.");
  let api:any={verifiedItems:false,orderNumber};
  if(body.manual!==true){
   if(!/^\d+$/.test(orderNumber))throw Error("Для автоматической сверки нужен внутренний числовой order_id Ozon.");
   api=await directOrder(orderNumber,row.summary.packs);
  }
  // Seller API cannot attest physical item QR labels. That fact is confirmed explicitly by the operator.
  const direct={...api,address,labelsConfirmed:true,quantitiesConfirmed:true,confirmedAt:new Date().toISOString(),verification:api.verifiedItems?"api_items":"operator"};
  if(row.summary.direct&&String(row.summary.direct.orderNumber)!==String(direct.orderNumber))throw Error("Подборка уже связана с другой заявкой. Нужна сверка.");
  return {document:view(await appendStatus(row,{summary:{...row.summary,direct}},"draft"))};
 }
 if(body.action==="bind_existing_pvz"){
  const row=await getDoc(body.id,user,true);
  if(!["warehouse","pvz_crossdock"].includes(row.route)||!row.boxes.length||row.status!=="draft"||row.document_text||row.summary.ozonDraftId||row.summary.ozonAttemptAt)throw Error("Нельзя изменить привязку этой подборки.");
  const orderId=String(body.orderId||"").trim(),expectedNumber=String(body.orderNumber||"").trim();
  if(!/^\d{1,18}$/.test(orderId)||!/^\d{1,18}$/.test(expectedNumber))throw Error("Укажите внутренний ID и номер заявки Ozon.");
  if(row.summary.externalPvz&&row.summary.externalPvz.orderId!==orderId)throw Error("Подборка уже связана с другой поставкой.");
  const api=await directOrder(orderId,row.summary.packs);
  if(api.orderNumber!==expectedNumber)throw Error("Номер заявки Ozon не совпадает.");
  const conflicts=await db(DOC,"created_by=eq."+user+"&summary->externalPvz->>orderId=eq."+orderId+"&select=id&limit=2");
  if(conflicts.some((r:any)=>r.id!==row.id))throw Error("Эта заявка уже связана с другой подборкой.");
  const changed=await db(DOC,"id=eq."+row.id+"&created_by=eq."+user+"&updated_at=eq."+encodeURIComponent(row.updated_at)+"&status=eq.draft","PATCH",{summary:{...row.summary,externalPvz:{...api,...(row.route==="warehouse"?{placement:"warehouse"}:{}),verifiedAt:new Date().toISOString(),checkedAt:new Date().toISOString()}},updated_at:new Date().toISOString()});
  if(changed.length!==1)throw Error("Подборка изменена. Обновите журнал.");
  return {document:view(changed[0])};
 }
 if(body.action==="start_ozon"){
  const row=await getDoc(body.id,user,true);
  if(row.status!=="draft"||!["warehouse","pvz_crossdock"].includes(row.route)||!row.boxes.length||row.summary.ozonDraftId||row.summary.ozonAttemptAt||row.summary.externalPvz)throw Error("Создание заявки уже было начато. Проверьте журнал.");
  const rows=await db(DOC,"id=eq."+row.id+"&created_by=eq."+user+"&updated_at=eq."+encodeURIComponent(row.updated_at)+"&status=eq.draft","PATCH",{summary:{...row.summary,ozonAttemptAt:new Date().toISOString()},updated_at:new Date().toISOString()});
  if(rows.length!==1)throw Error("Подборка уже изменена или обрабатывается. Обновите журнал.");
  return {document:view(rows[0])};
 }
 if(body.action==="bind_ozon"){
  const row=await getDoc(body.id,user,true);
  if(row.status!=="draft"||!["warehouse","pvz_crossdock"].includes(row.route)||!row.boxes.length||row.summary.externalPvz)throw Error("Подборка не может быть связана с этой поставкой.");
  const draftId=String(body.draftId||"");
  if(!/^\d+$/.test(draftId))throw Error("Некорректный номер поставки.");
  if(row.summary.ozonDraftId && String(row.summary.ozonDraftId)!==draftId)throw Error("Подборка уже связана с другим черновиком Ozon.");
  const r=await getOzonDraft(draftId);
  matchOzonItems(row.summary.packs,r.workflow_data?.items);
  return {document:view(await appendStatus(row,{summary:{...row.summary,ozonDraftId:draftId}},"draft"))};
 }
 if(body.action==="check"){
  const row=await getDoc(body.id,user,true);
  if(row.status!=="draft"&&row.status!=="already_introduced")throw Error("Проверяйте отправленный документ в журнале.");
  await requireOzonMatch(row,true);
  const {document,summary}=await evaluate(row.boxes,await token());
  const next={...summary,plan:row.summary.plan,ozonDraftId:row.summary.ozonDraftId,ozonAttemptAt:row.summary.ozonAttemptAt,direct:row.summary.direct,externalPvz:row.summary.externalPvz};
  return {document:view(await appendStatus(row,{summary:next,document_text:document,status:summary.toIntroduce?"draft":"already_introduced"},row.status))};
 }
 if(body.action==="signing_payload"){
  const row=await getDoc(body.id,user,true);
  if(row.status!=="draft"||!row.document_text||!row.summary.toIntroduce)throw Error("Сначала проверьте коды ЧЗ.");
  await requireOzonMatch(row,true);
  if(body.physicalConfirmed!==true)throw Error("Подтвердите, что отобранные изделия промаркированы.");
  const {document}=await evaluate(row.boxes,await token());
  if(document!==row.document_text)throw Error("Состав/статусы изменились. Сформируйте новую подборку.");
  return {id:row.id,documentText:row.document_text};
 }
 if(body.action==="submit"){
  const row=await getDoc(body.id,user,true);
  if(row.status!=="draft"||!row.document_text||!row.summary.toIntroduce)throw Error("Документ уже отправляется или ещё не подготовлен.");
  await requireOzonMatch(row,true);
  const signature=String(body.signature||"").replace(/\s+/g,"");
  if(body.physicalConfirmed!==true||!/^[-+\/A-Za-z0-9=]+$/.test(signature)||signature.length<100||signature.length>120000)throw Error("Требуется подтверждение нанесения и откреплённая подпись УКЭП.");
  const t=await token(),{document}=await evaluate(row.boxes,t);
  if(document!==row.document_text||body.documentText!==document)throw Error("Состав или статусы изменились. Не отправлено; сформируйте подборку заново.");
  await appendStatus(row,{status:"submitting"},"draft");
  try{
   await db(CLAIM,"","POST",packing(row.boxes).map(batch_id=>({batch_id,document_id:row.id})));
  }catch{
   await appendStatus(row,{status:"rejected",detail:"Пачки уже заняты либо ERP не подтвердила блокировку; документ не отправлен."},"submitting");
   throw Error("Не удалось заблокировать пачки. В ЧЗ ничего не отправлено.");
  }
  try{
   const result=await gis(TRUE3+"/lk/documents/create?pg=lp",t,{document_format:"MANUAL",type:"LP_INTRODUCE_GOODS",product_document:b64(document),signature});
   const externalId=responseId(result);
   const updated=await appendStatus(row,{status:"submitted",external_id:externalId,detail:null},"submitting");
   return {document:view(updated)};
  }catch(e){
   try{await appendStatus(row,{status:"uncertain",detail:e instanceof Error?e.message:"Ответ не подтверждён."},"submitting")}catch{}
   throw Error("Отправка не подтверждена. Повтор заблокирован до сверки в Честном знаке.");
  }
 }
 if(body.action==="refresh"){
  const row=await getDoc(body.id,user,true);
  if(!row.external_id)return {document:view(row)};
  const t=await token();
  const status=docStatus(await gis(TRUE4+"/doc/"+encodeURIComponent(row.external_id)+"/info?pg=lp",t),row.external_id);
  if(status==="CHECKED_OK"){
   const {summary}=await evaluate(row.boxes,t);
   if(summary.toIntroduce===0)return {document:view(await appendStatus(row,{status:"confirmed",upstream_status:status,detail:null}))};
   return {document:view(await appendStatus(row,{upstream_status:status,detail:"Документ обработан, но статусы всех кодов ещё не подтверждены."}))};
  }
  if(["CHECKED_NOT_OK","PARSE_ERROR","REJECTED","FAILED"].includes(status))return {document:view(await appendStatus(row,{status:"rejected",upstream_status:status,detail:"Документ не принят. Нужна сверка в личном кабинете."}))};
  return {document:view(await appendStatus(row,{upstream_status:status}))};
 }
 throw Error("Неизвестное действие.");
}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin")||"";
 if(origin&&!allowed.has(origin))return response(req,{error:"Источник не разрешён."},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:response(req,{}).headers});
 if(req.method!=="POST")return response(req,{error:"Метод не разрешён."},405);
 try{const user=await admin(req);const raw=await req.text();if(raw.length>360000)throw Error("Слишком большой запрос.");return response(req,await handle(JSON.parse(raw),user));}
 catch(e){return response(req,{error:e instanceof Error?e.message:"Не удалось выполнить операцию."},400);}
});
