import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2.104.0";
import {resolveSellerCredentials} from "../_shared/ozonSellerCredentials.ts";
import {validPostingNumber,scanMarkedPosting} from "../ozon-fbs-orders/marking.mjs";
import {queueCapability,inspectFbsIntro,enqueueFbsIntro} from "../ozon-fbs-orders/fbs-intro-enqueue.mjs";
import {readChzToken} from "../ozon-fbs-orders/marking-chz.mjs";
import {makeDocument,responseId,docStatus} from "../chz-fbo-introduction/logic.mjs";
import {PILOT,exactPilotContext,verifyPilotReserve,classifyControlledPosting,stage,mayBind,sameDocument,validDetachedSignature,singleAttempt,readPilotControl,requirePilotControl} from "./logic.mjs";
const origins=new Set(["https://streetstream.ru","https://www.streetstream.ru"]);
function json(req:Request,data:unknown,status=200){const origin=req.headers.get("origin")||"";return new Response(JSON.stringify(data),{status,headers:{...(origins.has(origin)?{"Access-Control-Allow-Origin":origin}:{}),"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Content-Type":"application/json","Cache-Control":"no-store",Vary:"Origin"}});}
const legacyBinding="chz_fbs_hat_pilot_binding",genericBinding="primary_marked_fbs_binding";
type Scope={article:string;sku:string;warehouse:number;controlled?:boolean;productId?:string};
async function rows(query:any){const r=await query;if(r.error||!Array.isArray(r.data))throw Error("ERP не подтвердила данные пилота.");return r.data;}
function one(a:any[]){if(a.length!==1)throw Error("ERP не подтвердила одну точную запись.");return a[0];}
function optional(a:any[]){if(a.length>1)throw Error("ERP вернула неоднозначную запись.");return a[0]??null;}
async function rpc(server:any,name:string,args:any){const r=await server.rpc(name,args);if(r.error)throw Error("ERP не подтвердила операцию "+name+". Обновите карточку.");return r.data;}
async function claimReserve(server:any,seller:string,number:string,scope:Scope){
 const ops=await rows(server.from("ozon_stock_posted_operations").select("id,action,warehouse_id,products").eq("seller_client_id",seller).eq("scheme","FBS").eq("posting_number",number).limit(5));
 const op=ops.find((o:any)=>o.action==="reserve");
 if(!op)throw Error("Ожидается резерв одной шапки в основном складе.");
 const [reservations,warehouses,products]=await Promise.all([
  rows(server.from("stock_reservations").select("source_document_type,source_document_id,status,warehouse_id,item_type,product_id,item_id,quantity").eq("source_document_type","ozon_auto_stock").eq("source_document_id",op.id).eq("status","active").limit(3)),
  rows(server.from("warehouses").select("id,code").eq("id",op.warehouse_id).eq("is_active",true).limit(2)),
  rows(server.from("products").select("id,article").eq("article",scope.article).eq("is_active",true).limit(2))]);
 if(!verifyPilotReserve(ops,reservations,one(warehouses),one(products),scope))throw Error("Резерв одной шапки на основном складе не подтверждён.");
}
async function journal(server:any,seller:string,number:string,scope:Scope){
 const a=optional(await rows(server.from("chz_intro_fbs_admissions").select("code_id,seller_client_id,posting_number,sku,warehouse_id").eq("seller_client_id",seller).eq("posting_number",number).limit(2)));
 if(!a)return {admission:null,queue:null,doc:null,binding:null};
 if(String(a.sku)!==scope.sku||Number(a.warehouse_id)!==scope.warehouse)throw Error("Ранее сохранённый КИЗ относится к другому пилоту.");
 const q=one(await rows(server.from("chz_intro_queue").select("code_id,cis,batch_id,article,gtin,status,document_id").eq("code_id",a.code_id).limit(2)));
 if(q.article!==scope.article)throw Error("Артикул сохранённого КИЗ не совпал.");
 const doc=q.document_id?one(await rows(server.from("chz_intro_queue_documents").select("id,code_count,status,document_text,external_id,upstream_status").eq("id",q.document_id).limit(2))):null;
 const binding=optional(await rows(server.from(scope.controlled?genericBinding:legacyBinding).select("status,confirmed_at").eq("code_id",a.code_id).limit(2)));
 return {admission:a,queue:q,doc,binding};
}

async function readScopes(server:any):Promise<Scope[]>{
 const controlled=await rows(server.from("primary_marked_fbs_scope").select("article,sku,warehouse_id,product_id").eq("seller",PILOT.seller).eq("enabled",true).limit(500));
 const scopes=controlled.map((x:any)=>({article:String(x.article),sku:String(x.sku),warehouse:Number(x.warehouse_id),productId:String(x.product_id),controlled:true}));
 if(scopes.some(s=>s.warehouse!==PILOT.warehouse||!s.article||!s.sku)||new Set(scopes.map(s=>s.article)).size!==scopes.length||new Set(scopes.map(s=>s.sku)).size!==scopes.length)throw Error("Связь маркированных карточек неоднозначна.");
 if(!scopes.some(s=>s.article===PILOT.article))scopes.push({...PILOT,controlled:false});
 return scopes;
}
async function exactMember(server:any,scope:Scope,codeId:string){
 if(!scope.controlled)return;
 const member=one(await rows(server.from("primary_marked_manifest_codes").select("manifest_id").eq("code_id",codeId).limit(2)));
 const manifest=one(await rows(server.from("primary_marked_transfer_manifest").select("product_id,state").eq("id",member.manifest_id).limit(2)));
 if(manifest.state!=="verified"||manifest.product_id!==scope.productId)throw Error("КИЗ не относится к подтверждённому остатку этого товара.");
}

async function getRaw(server:any,j:any){return one(await rows(server.from("chz_marking_codes").select("code").eq("id",j.admission.code_id).limit(2))).code;}
async function exactProof(server:any,ctx:any,j:any){
 const raw=await getRaw(server,j);
 const proof=await inspectFbsIntro(server,ctx,raw);
 if(proof.info.codeId!==j.admission.code_id||proof.info.local.all[0].cis!==j.queue.cis||proof.info.article!==ctx.offerId)throw Error("Состав отсканированного КИЗ изменился.");
 return {...proof,raw};
}
async function gis(path:string,token:string,body?:any){
 const r=await fetch("https://markirovka.crpt.ru/api/"+path,{method:body===undefined?"GET":"POST",headers:{Authorization:"Bearer "+token,Accept:"application/json","Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:"error",signal:AbortSignal.timeout(35000)});
 const t=await r.text();let result;try{result=JSON.parse(t)}catch{result=t;}
 if(!r.ok)throw Error("Честный ЗНАК не подтвердил операцию.");return result;
}
function b64(s:string){let x="";for(const b of new TextEncoder().encode(s))x+=String.fromCharCode(b);return btoa(x);}
const actions:Record<string,string[]>={status:[],scan_prepare:["code","physicalConfirmed"],prepare:[],signing_payload:["physicalConfirmed"],submit:["physicalConfirmed","documentText","signature"],refresh:[],bind:["confirmed","exteriorConfirmed","packagingConfirmed"]};
export async function handleHatPilot(req:Request,routedAction:string){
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
  const rawBody=await req.text();if(rawBody.length>360000)throw Error("Слишком большой запрос.");
  const body=JSON.parse(rawBody),action=routedAction,number=body?.postingNumber;
  if(body?.action!=="pilot_order_"+action)throw Error("Неизвестное действие пилота.");
  if(action==="tasks"){
   const ids=body.postingNumbers;
   if(Object.keys(body).some(k=>!["action","postingNumbers"].includes(k))||!Array.isArray(ids)||ids.length<1||ids.length>100||new Set(ids).size!==ids.length||ids.some(n=>!validPostingNumber(n)))throw Error("Укажите точные отправления.");
   const state=one(await rows(server.from("ozon_order_sync_state").select("status,refreshed_at").eq("seller_client_id",PILOT.seller).eq("scheme","FBS").limit(2)));
   const age=Date.now()-Date.parse(state.refreshed_at);
   if(state.status!=="completed"||!Number.isFinite(age)||age<0||age>30*60000)throw Error("Список заказов не обновлён.");
   const mirror=await rows(server.from("ozon_order_mirror").select("posting_number,status,products").eq("seller_client_id",PILOT.seller).eq("scheme","FBS").in("posting_number",ids).limit(100));
   const scopes=await readScopes(server);
   const matches=mirror.map((r:any)=>({row:r,match:classifyControlledPosting(r,scopes)})).filter((x:any)=>x.match);
   const activeIds=matches.filter((x:any)=>x.match.kind==="mono").map((x:any)=>x.row.posting_number);
   const admissions=activeIds.length?await rows(server.from("chz_intro_fbs_admissions").select("code_id,posting_number,sku,warehouse_id").eq("seller_client_id",PILOT.seller).in("posting_number",activeIds).limit(100)):[];
   const codeIds=admissions.map((a:any)=>a.code_id);
   const queues=codeIds.length?await rows(server.from("chz_intro_queue").select("code_id,article,status,document_id").in("code_id",codeIds).limit(100)):[];
   const docIds=queues.map((q:any)=>q.document_id).filter(Boolean);
   const docs=docIds.length?await rows(server.from("chz_intro_queue_documents").select("id,code_count,status").in("id",docIds).limit(100)):[];
   const [legacy,bindings]=codeIds.length?await Promise.all([rows(server.from(legacyBinding).select("code_id,status").in("code_id",codeIds).limit(100)),rows(server.from(genericBinding).select("code_id,status").in("code_id",codeIds).limit(100))]):[[],[]];
   const enabled=(await readPilotControl(server)).enabled;
   const tasks=matches.map(({row:r,match}:any)=>{
    if(match.kind==="ordinary_marked")return {stage:"ordinary_marked",enabled,postingNumber:r.posting_number,actualStatus:r.status,signable:false,noLabelConfirmed:false,article:null};
    const scope=match.scope,a=admissions.find((x:any)=>x.posting_number===r.posting_number),q=queues.find((x:any)=>x.code_id===a?.code_id),doc=docs.find((x:any)=>x.id===q?.document_id),binding=(scope.controlled?bindings:legacy).find((x:any)=>x.code_id===a?.code_id);
    if(a&&(String(a.sku)!==scope.sku||Number(a.warehouse_id)!==scope.warehouse||q?.article!==scope.article))return {stage:"review",enabled:false,postingNumber:r.posting_number,actualStatus:r.status,signable:false,noLabelConfirmed:false,article:scope.article};
    return {...stage(q,doc,binding,false),enabled,postingNumber:r.posting_number,actualStatus:r.status,article:scope.article,signable:false,noLabelConfirmed:false};
   });
   return json(req,{readOnly:true,tasks});
  }

  if(!Object.hasOwn(actions,action)||!validPostingNumber(number)||Object.keys(body).some(k=>!["action","postingNumber",...actions[action]].includes(k)))throw Error("Укажите действие и отправление.");
  const creds=await resolveSellerCredentials(),seller=creds.clientId;
  if(seller!==PILOT.seller||!creds.apiKey)throw Error("Нет подтверждённого подключения пилота.");
  const ozon=async(path:string,payload:unknown)=>{
   if(!["/v3/posting/fbs/get","/v1/posting/fbs/settings/get","/v1/fbs/posting/product/exemplar/scan"].includes(path))throw Error("Операция вне пилота.");
   if(path.endsWith("/scan")){if(action!=="bind")throw Error("Привязка не подтверждена оператором.");await requirePilotControl(server);}
   const r=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":seller,"Api-Key":creds.apiKey,"Content-Type":"application/json"},body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(12000)});
   if(!r.ok)throw Error("Ozon не подтвердил операцию.");return await r.json();
  };
  const [post,settings]=await Promise.all([ozon("/v3/posting/fbs/get",{posting_number:number}),ozon("/v1/posting/fbs/settings/get",{})]);
  const posting=post?.result??post,scopes=await readScopes(server),match=classifyControlledPosting(posting,scopes);
  if(!match||match.kind!=="mono"||!match.scope)throw Error("Нужна одна маркированная вещь из подтверждённого остатка FBS.");
  const scope=match.scope as Scope,ctx=exactPilotContext(posting,settings?.result??settings,number,seller,scope);
  const enabled=(await readPilotControl(server)).enabled;
  const capable=await queueCapability(server,enabled);
  // No code admission, submission or bind unless the rollout flag and existing exact guard are both active.
  let j=await journal(server,seller,number,scope);
  const view=(entry:any)=>({...stage(entry.queue,entry.doc,entry.binding,capable),enabled:capable,actualStatus:ctx.actualStatus,postingNumber:number,article:scope.article,documentId:entry.doc?.id??null,upstreamStatus:entry.doc?.upstream_status??null});
  if(action==="status"){
   let reserveConfirmed=false;try{await claimReserve(server,seller,number,scope);reserveConfirmed=true;}catch{}
   return json(req,{...view(j),reserveConfirmed,signable:reserveConfirmed&&view(j).signable});
  }
  if(!capable)throw Error("Пилот ещё не включён.");
  await requirePilotControl(server);
  await claimReserve(server,seller,number,scope);
  if(action==="scan_prepare"){
   if(body.physicalConfirmed!==true)throw Error("Подтвердите, что эта шапка и КИЗ физически в наличии.");
   const proof=await inspectFbsIntro(server,ctx,body.code);
   if(scope.controlled)await exactMember(server,scope,proof.info.codeId);
   else{const offer=optional(await rows(server.from("chz_fbs_hat_pilot_offer").select("code_id,status").eq("seller_client_id",seller).limit(2)));
    if(offer&&offer.code_id!==proof.info.codeId)throw Error("Для пилота выделена другая физическая шапка.");}
   if(j.admission&&proof.info.codeId!==j.admission.code_id)throw Error("Для отправления уже подтверждён другой КИЗ.");
   if(!j.admission){

    if(proof.status==="INTRODUCED"&&scope.controlled){
      await rpc(server,"primary_marked_admit_introduced",{p_actor:actor,p_seller:seller,p_posting:number,p_sku:scope.sku,p_warehouse:scope.warehouse,p_entry:{code_id:proof.info.codeId,cis:proof.info.local.all[0].cis,batch_id:proof.info.batchId,article:proof.info.article,gtin:proof.info.gtin,source:"fbs_scan"}});
    }else{
      if(proof.status!=="APPLIED")throw Error("КИЗ не подтверждён для этого отправления.");
      await enqueueFbsIntro({server,actor,seller,context:ctx,raw:body.code,physicalConfirmed:true,enabled});
    }
    j=await journal(server,seller,number,scope);
   }
   if(!j.admission)throw Error("Постановка в очередь не подтверждена.");
  }
  if(action==="prepare"||action==="scan_prepare"){
   if(!j.admission)throw Error("Сначала физически отсканируйте КИЗ.");
   if(j.queue.status!=="queued")return json(req,view(j));
   await exactMember(server,scope,j.queue.code_id);
   const proof=await exactProof(server,ctx,j);
   if(proof.status==="INTRODUCED")await rpc(server,"chz_intro_queue_already",{p_ids:[j.queue.code_id]});
   else{
    if(proof.status!=="APPLIED")throw Error("КИЗ уже включён в другой документ.");
    await rpc(server,"chz_intro_queue_prepare",{p_actor:actor,p_ids:[j.queue.code_id],p_payload:makeDocument(proof.info.local,proof.info.local.all)});
   }
   return json(req,view(await journal(server,seller,number,scope)));
  }
  if(!j.admission)throw Error("Сначала физически отсканируйте КИЗ.");
  if(action==="signing_payload"||action==="submit"){
   if(body.physicalConfirmed!==true)throw Error("Подтвердите нанесение КИЗ и подпись одного документа.");
   const proof=await exactProof(server,ctx,j);
   if(proof.status!=="APPLIED")throw Error("Статус КИЗ уже изменился; сверить журнал.");
   const documentText=makeDocument(proof.info.local,proof.info.local.all);
   if(!sameDocument(j.queue,j.doc,documentText))throw Error("Состав либо состояние документа изменилось.");
   if(action==="signing_payload")return json(req,{...view(j),documentText,codeCount:1});
   const signature=typeof body.signature==="string"?body.signature.replace(/\s+/g,""):"";
   if(body.documentText!==documentText||!validDetachedSignature(signature))throw Error("Требуется точная откреплённая подпись УКЭП.");
   const token=await readChzToken(server);
   await singleAttempt({
    claim:async()=>{await requirePilotControl(server);return rpc(server,"chz_intro_queue_claim_submit",{p_doc:j.doc.id,p_actor:actor,p_payload:documentText})},
    send:async()=>{await requirePilotControl(server);return responseId(await gis("v3/true-api/lk/documents/create?pg=lp",token,{document_format:"MANUAL",type:"LP_INTRODUCE_GOODS",product_document:b64(documentText),signature}))},
    confirm:(id:string)=>rpc(server,"chz_intro_queue_transition",{p_doc:j.doc.id,p_expected:"submitting",p_next:"submitted",p_external:id}),
    uncertain:()=>rpc(server,"chz_intro_queue_transition",{p_doc:j.doc.id,p_expected:"submitting",p_next:"uncertain",p_detail:"Ответ не подтверждён; повтор не допускается."})
   });
   return json(req,view(await journal(server,seller,number,scope)));
  }
  if(action==="refresh"){
   if(j.doc?.status!=="submitted"||!j.doc.external_id)return json(req,view(j));
   const token=await readChzToken(server),status=docStatus(await gis("v4/true-api/doc/"+encodeURIComponent(j.doc.external_id)+"/info?pg=lp",token),j.doc.external_id);
   let next="submitted";
   if(status==="CHECKED_OK"&&(await exactProof(server,ctx,j)).status==="INTRODUCED")next="confirmed";
   else if(["CHECKED_NOT_OK","PARSE_ERROR","REJECTED","FAILED"].includes(status))next="rejected";
   await rpc(server,"chz_intro_queue_transition",{p_doc:j.doc.id,p_expected:"submitted",p_next:next,p_upstream:status});
   return json(req,view(await journal(server,seller,number,scope)));
  }
  if(action==="bind"){
   if(j.binding)throw Error("Привязка уже запускалась. Проверьте сохранённый статус, не повторяя запрос.");
   if(view(j).stage!=="bind")throw Error("Сначала подтвердите ввод документа.");
   const proof=await exactProof(server,ctx,j);
   if(!mayBind(ctx,proof.status,body.confirmed,body.exteriorConfirmed,body.packagingConfirmed))throw Error("Нужна подтверждённая маркировка, готовность Ozon к отгрузке, читаемый КИЗ снаружи и соблюдение требований упаковки.");
   await singleAttempt({
    claim:async()=>{await requirePilotControl(server);return rpc(server,scope.controlled?"primary_marked_fbs_claim":"chz_fbs_hat_pilot_claim",{p_code:j.queue.code_id,p_seller:seller,p_posting:number,p_actor:actor})},
    send:async()=>{
     await requirePilotControl(server);
     // scanMarkedPosting itself reads real awaiting_deliver context and verifies GIS before the single POST.
     const result=await scanMarkedPosting(ozon,number,proof.raw,true,async(current:any,code:string)=>{
      if(current.sku!==scope.sku||current.offerId!==scope.article||current.warehouseId!==scope.warehouse)throw Error("Состав Ozon изменился.");
      await claimReserve(server,seller,number,scope);
      const p=await inspectFbsIntro(server,current,code);
      if(p.info.codeId!==j.queue.code_id)throw Error("КИЗ изменился.");await exactMember(server,scope,p.info.codeId);
      return {status:p.status};
     });
     if(result.noLabelConfirmed!==true)throw Error("Ozon не подтвердил точную привязку. Сверьте отправление; транспортная этикетка остаётся обычным вариантом.");
     return result;
    },
    confirm:()=>rpc(server,scope.controlled?"primary_marked_fbs_finish":"chz_fbs_hat_pilot_finish",{p_code:j.queue.code_id,p_next:"bound"}),
    uncertain:()=>rpc(server,scope.controlled?"primary_marked_fbs_finish":"chz_fbs_hat_pilot_finish",{p_code:j.queue.code_id,p_next:"uncertain"})
   });
   return json(req,{...view(await journal(server,seller,number,scope)),noLabelConfirmed:true});
  }
  throw Error("Неизвестное действие.");
 }catch(e){return json(req,{error:e instanceof Error?e.message:"Операция не подтверждена."},409);}
}
