import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2.104.0";
import {uuid,responseId,docStatus} from "../chz-fbo-introduction/logic.mjs";
import {readChzToken} from "../ozon-fbs-orders/marking-chz.mjs";
import {requirePhysical,inspectEnqueueSingle,inspectEnqueueBatch,evaluateQueueRows,verifyPrepared} from "./logic.mjs";

const TRUE3="https://markirovka.crpt.ru/api/v3/true-api";
const TRUE4="https://markirovka.crpt.ru/api/v4/true-api";
const allowed=new Set(["https://streetstream.ru","https://www.streetstream.ru"]);
const qTable="chz_intro_queue",dTable="chz_intro_queue_documents";
const docSafe="id,status,code_count,external_id,upstream_status,detail,created_at,updated_at";
const qColumns="code_id,cis,batch_id,article,gtin,status,document_id";
function json(req:Request,value:unknown,status=200){
 const origin=req.headers.get("origin")||"";
 return new Response(JSON.stringify(value),{status,headers:{...(allowed.has(origin)?{"Access-Control-Allow-Origin":origin}:{}),
  "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type",
  "Cache-Control":"no-store","Content-Type":"application/json",Vary:"Origin"}});
}
function env(){
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!anon||!service)throw Error("Нет настройки ERP.");
 return {url,anon,service};
}
async function admin(req:Request){
 const {url,anon,service}=env(),auth=req.headers.get("authorization")||"";
 if(!/^Bearer \S+$/i.test(auth))throw Error("Войдите в ERP.");
 const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await userClient.auth.getUser();
 if(error||!uuid(data.user?.id))throw Error("Войдите в ERP.");
 const server=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const emp=await server.from("employees").select("app_role,role,is_active").eq("auth_user_id",data.user!.id).limit(2);
 if(emp.error||emp.data?.length!==1||(emp.data[0].app_role||emp.data[0].role)!=="admin"||emp.data[0].is_active===false)throw Error("Доступ только администратору.");
 return {server,actor:data.user!.id};
}
function needWrite(){if(Deno.env.get("CHZ_INTRO_QUEUE_WRITE_ENABLED")!=="true")throw Error("Очередь пока не включена. Рабочие данные не меняются.");}
function needSubmit(){needWrite();if(Deno.env.get("CHZ_INTRO_QUEUE_SUBMIT_ENABLED")!=="true")throw Error("Отправка документов ЧЗ пока отключена.");}
async function read(query:any){const {data,error}=await query;if(error||!Array.isArray(data))throw Error("ERP не подтвердила данные очереди.");return data;}
async function rpc(server:any,name:string,args:Record<string,unknown>){
 const result=await server.rpc(name,args);
 if(result.error){
   // SQL guards use controlled operator messages; never return raw constraint detail/CIS.
   throw Error(result.error.code==="P0001"?result.error.message:"ERP не подтвердила изменение очереди; обновите состояние.");
 }
 return result.data;
}
async function doc(server:any,id:unknown,full=false){
 if(!uuid(id))throw Error("Укажите документ очереди.");
 const rows=await read(server.from(dTable).select(full?docSafe+",document_text":docSafe).eq("id",id).limit(2));
 if(rows.length!==1)throw Error("Документ очереди не найден.");return rows[0];
}
async function docRows(server:any,d:any){
 const rows=await read(server.from(qTable).select(qColumns).eq("document_id",d.id).order("code_id").limit(1000));
 if(rows.length!==d.code_count||rows.some((r:any)=>r.status!==d.status))throw Error("Журнал документа изменился.");
 return rows;
}
async function list(server:any){
 const [total,unsigned,guard]=await Promise.all([server.from(qTable).select("code_id",{count:"exact",head:true}).eq("status","queued"),server.from(qTable).select("code_id",{count:"exact",head:true}).in("status",["queued","prepared"]),server.rpc("chz_intro_queue_guard_ready",{})]);
 if(total.error||unsigned.error||guard.error||typeof guard.data!=="boolean"||!Number.isSafeInteger(total.count)||!Number.isSafeInteger(unsigned.count))throw Error("ERP не подтвердила количество очереди.");
 const [rows,documents]=await Promise.all([
   read(server.from(qTable).select("article").eq("status","queued").order("physically_confirmed_at").limit(1000)),
   read(server.from(dTable).select(docSafe).order("created_at",{ascending:false}).limit(20))
 ]);
 const groups=new Map<string,number>();
 for(const row of rows)groups.set(row.article,(groups.get(row.article)||0)+1);
 return {queued:total.count,awaitingSignature:unsigned.count,groupedCount:rows.length,groups:[...groups.entries()].map(([article,quantity])=>({article,quantity})),documents,
   writeEnabled:guard.data===true&&Deno.env.get("CHZ_INTRO_QUEUE_WRITE_ENABLED")==="true",submitEnabled:guard.data===true&&Deno.env.get("CHZ_INTRO_QUEUE_WRITE_ENABLED")==="true"&&Deno.env.get("CHZ_INTRO_QUEUE_SUBMIT_ENABLED")==="true"};
}
function b64(text:string){let s="";for(const byte of new TextEncoder().encode(text))s+=String.fromCharCode(byte);return btoa(s);}
async function gisReadDocument(server:any,id:string){
 const t=await readChzToken(server);
 const r=await fetch(TRUE4+"/doc/"+encodeURIComponent(id)+"/info?pg=lp",{headers:{Authorization:"Bearer "+t,Accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(35000)});
 if(!r.ok)throw Error("Честный ЗНАК не подтвердил статус документа (HTTP "+r.status+").");
 return docStatus(await r.json(),id);
}
async function handle(server:any,actor:string,body:any){
 const action=body?.action;
 if(action==="list")return await list(server);
 if(action==="enqueue_single"||action==="enqueue_batch"){
   needWrite();requirePhysical(body);
   const inspected=action==="enqueue_batch"?await inspectEnqueueBatch(server,body.code):await inspectEnqueueSingle(server,body.code,body.source==="fbs_scan"?"fbs_scan":"single_scan");
   // Already introduced codes are never enqueued. Re-scans are idempotent in SQL.
   const counts=inspected.entries.length?await rpc(server,"chz_intro_queue_enqueue",{p_actor:actor,p_entries:inspected.entries}):{inserted:0,existing:0};
   return {...counts,alreadyIntroduced:inspected.alreadyIntroduced};
 }
 if(action==="prepare"){
   needWrite();
   const rows=await read(server.from(qTable).select(qColumns).eq("status","queued").order("physically_confirmed_at").order("code_id").limit(1000));
   if(!rows.length)return {document:null,alreadyIntroduced:0};
   const plan=await evaluateQueueRows(server,rows);
   if(plan.idsAlreadyIntroduced.length)await rpc(server,"chz_intro_queue_already",{p_ids:plan.idsAlreadyIntroduced});
   if(!plan.idsToIntroduce.length)return {document:null,alreadyIntroduced:plan.idsAlreadyIntroduced.length};
   const id=await rpc(server,"chz_intro_queue_prepare",{p_actor:actor,p_ids:plan.idsToIntroduce,p_payload:plan.documentText});
   return {document:await doc(server,id),alreadyIntroduced:plan.idsAlreadyIntroduced.length};
 }
 if(action==="cancel_prepared"){
   needWrite();if(body.confirmed!==true)throw Error("Подтвердите возврат неподписанного черновика в очередь.");
   const d=await doc(server,body.id);await rpc(server,"chz_intro_queue_cancel_prepared",{p_doc:d.id});return {document:await doc(server,d.id)};
 }
 if(action==="signing_payload"){
   needSubmit();requirePhysical(body);
   const d=await doc(server,body.id,true);
   if(d.status!=="prepared")throw Error("Документ уже не готов к подписи.");
   const plan=await evaluateQueueRows(server,await docRows(server,d));
   verifyPrepared(d,plan);
   return {documentText:d.document_text,codeCount:d.code_count};
 }
 if(action==="submit"){
   needSubmit();requirePhysical(body);
   const d=await doc(server,body.id,true);
   if(d.status!=="prepared"||body.documentText!==d.document_text)throw Error("Документ изменился или уже не готов к отправке.");
   const signature=String(body.signature||"").replace(/\s+/g,"");
   if(signature.length<100||signature.length>120000||!/^[-+\/A-Za-z0-9=]+$/.test(signature))throw Error("Требуется действующая откреплённая подпись УКЭП.");
   const plan=await evaluateQueueRows(server,await docRows(server,d));
   verifyPrepared(d,plan);
   const token=await readChzToken(server);
   // Durable one-time claim BEFORE the upstream request.
   await rpc(server,"chz_intro_queue_claim_submit",{p_doc:d.id,p_actor:actor,p_payload:d.document_text});
   try{
     const r=await fetch(TRUE3+"/lk/documents/create?pg=lp",{method:"POST",headers:{Authorization:"Bearer "+token,Accept:"application/json","Content-Type":"application/json"},
       body:JSON.stringify({document_format:"MANUAL",type:"LP_INTRODUCE_GOODS",product_document:b64(d.document_text),signature}),
       redirect:"error",signal:AbortSignal.timeout(35000)});
     if(!r.ok)throw Error("Ответ Честного ЗНАКА HTTP "+r.status+". Не повторяйте отправку до сверки.");
     const id=responseId(await r.json());
     await rpc(server,"chz_intro_queue_transition",{p_doc:d.id,p_expected:"submitting",p_next:"submitted",p_external:id});
   }catch{
     // Even an HTTP failure can follow acceptance; never retry an uncertain write.
     try{await rpc(server,"chz_intro_queue_transition",{p_doc:d.id,p_expected:"submitting",p_next:"uncertain",p_detail:"Ответ не подтверждён. Сверьте документ в Честном ЗНАКЕ; повтор заблокирован."});}catch{/* durable submitting still blocks retry */}
   }
   return {document:await doc(server,d.id)};
 }
 if(action==="refresh"){
   needWrite();
   const d=await doc(server,body.id,true);
   if(d.status!=="submitted"||!uuid(d.external_id))throw Error("Нет подтверждённого внешнего номера; сверяйте вручную, повтор запрещён.");
   const upstream=await gisReadDocument(server,d.external_id);
   let next="submitted",detail=null;
   if(upstream==="CHECKED_OK"){
     const plan=await evaluateQueueRows(server,await docRows(server,d));
     if(plan.idsAlreadyIntroduced.length===d.code_count)next="confirmed";
     else detail="Документ обработан, но статусы всех КИЗ ещё не подтверждены.";
   }else if(["CHECKED_NOT_OK","PARSE_ERROR","REJECTED","FAILED"].includes(upstream)){
     next="rejected";detail="Документ не принят. Требуется сверка в Честном ЗНАКЕ; повтор заблокирован.";
   }
   await rpc(server,"chz_intro_queue_transition",{p_doc:d.id,p_expected:"submitted",p_next:next,p_upstream:upstream,p_detail:detail});
   return {document:await doc(server,d.id)};
 }
 throw Error("Неизвестное действие.");
}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:json(req,{}).headers});
 if(req.method!=="POST")return json(req,{error:"Метод не поддерживается."},405);
 let context;
 try{context=await admin(req);}catch{return json(req,{error:"Требуется действующая администраторская сессия ERP."},403);}
 try{return json(req,await handle(context.server,context.actor,await req.json().catch(()=>({}))));}
 catch(error){return json(req,{error:error instanceof Error&&error.name==="Error"?error.message:"Ответ не подтверждён; обновите состояние. Не повторяйте отправку."},422);}
});
