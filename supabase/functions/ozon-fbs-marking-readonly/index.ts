import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2.104.0";
import {resolveSellerCredentials} from "../_shared/ozonSellerCredentials.ts";
import {readMarkedContext,validPostingNumber} from "../ozon-fbs-orders/marking.mjs";
import {readMarkedTask,readObservation} from "../ozon-fbs-orders/marking-task.mjs";
import {checkFbsChz} from "../ozon-fbs-orders/marking-chz.mjs";
import {queueCapability,inspectFbsIntro,enqueueFbsIntro} from "../ozon-fbs-orders/fbs-intro-enqueue.mjs";
import {routePilotAction} from "./pilot-router.mjs";
import {handleHatPilot} from "../ozon-fbs-hat-pilot/index.ts";
import {handleHatPilotStock} from "../ozon-fbs-hat-pilot-stock/index.ts";
const origins=new Set(["https://streetstream.ru","https://www.streetstream.ru"]);
function json(req:Request,data:unknown,status=200){const origin=req.headers.get("origin")||"";return new Response(JSON.stringify(data),{status,headers:{...(origins.has(origin)?{"Access-Control-Allow-Origin":origin}:{}),"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Content-Type":"application/json","Cache-Control":"no-store",Vary:"Origin"}});}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:json(req,{}).headers});
 if(req.method!=="POST")return json(req,{error:"Метод не поддерживается."},405);
 // Only exact namespaced actions enter the strict independent pilot admin/active-user checks.
 const pilotBody=await req.clone().json().catch(()=>null);
 const pilot=routePilotAction(pilotBody?.action);
 if(pilot?.kind==="order")return handleHatPilot(req,pilot.action);
 if(pilot?.kind==="stock")return handleHatPilotStock(req,pilot.action);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),auth=req.headers.get("authorization")||"";
 if(!url||!anon||!service||!/^Bearer \S+$/i.test(auth))return json(req,{error:"Требуется вход в ERP."},401);
 const client=createClient(url,anon,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await client.auth.getUser();if(error||!data.user)return json(req,{error:"Требуется вход в ERP."},401);
 const server=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const emp=await server.from("employees").select("app_role,role,is_active").eq("auth_user_id",data.user.id).limit(2);
 if(emp.error||emp.data?.length!==1||(emp.data[0].app_role||emp.data[0].role)!=="admin"||emp.data[0].is_active===false)return json(req,{error:"Доступ только администратору."},403);
 const body=await req.json().catch(()=>({}));
 if(!["marking_tasks","marking_check","marking_chz_check","marking_enqueue_confirmed"].includes(body?.action))return json(req,{error:"Функция доступна только для проверки."},409);
 try{
  const creds=await resolveSellerCredentials(),seller=creds.clientId;
  if(!seller||!creds.apiKey)throw Error("Нет подключения Ozon.");
  const ozon=async(path:string,payload:unknown)=>{
    if(!["/v3/posting/fbs/get","/v1/posting/fbs/settings/get","/v5/fbs/posting/product/exemplar/status"].includes(path))throw Error("Только чтение.");
    const r=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":seller,"Api-Key":creds.apiKey,"Content-Type":"application/json"},body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(8000)});
    if(!r.ok)throw Error("Ozon не подтвердил статус.");return await r.json();
  };
  if(body.action==="marking_tasks"){
   const ids=body.postingNumbers;if(!Array.isArray(ids)||ids.length<1||ids.length>12||new Set(ids).size!==ids.length||ids.some(n=>!validPostingNumber(n)))return json(req,{error:"Укажите отправления."},400);
   const tasks=[];for(let i=0;i<ids.length;i+=3)tasks.push(...await Promise.all(ids.slice(i,i+3).map(async n=>readMarkedTask(ozon,n,await readObservation(server,seller,n)))));
   return json(req,{tasks,readOnly:true});
  }
  if(!validPostingNumber(body.postingNumber))return json(req,{error:"Укажите отправление."},400);
  const context=await readMarkedContext(ozon,body.postingNumber);
  const enabled=true; // Existing deployed v4 opt-in (CHZ_FBS_PHYSICAL_QUEUE_ENABLED); preserve legacy physical admission unchanged.
  const queueWriteEnabled=await queueCapability(server,enabled);
  if(body.action==="marking_check"||!context.eligible)return json(req,{...context,readOnly:true,writeEnabled:false,queueWriteEnabled});
  if(body.action==="marking_enqueue_confirmed"){
   if(emp.data[0].app_role!=="admin"||emp.data[0].is_active!==true)return json(req,{error:"Нужен действующий администратор ERP."},403);
   if(body.physicalConfirmed!==true||Object.keys(body).some(k=>!["action","postingNumber","code","physicalConfirmed"].includes(k)))return json(req,{error:"Подтвердите физическое нанесение КИЗ."},400);
   if(!queueWriteEnabled)return json(req,{error:"Добавление в очередь пока не включено."},409);
   const admission=await enqueueFbsIntro({server,actor:data.user.id,seller,context,raw:body.code,physicalConfirmed:true,enabled});
   return json(req,{...context,writeEnabled:false,queueWriteEnabled,admission,noLabelConfirmed:false});
  }
  if(!queueWriteEnabled){const chz=await checkFbsChz(server,context,body.code);const {documentText:_,...safe}=chz as any;return json(req,{...context,readOnly:true,writeEnabled:false,queueWriteEnabled,chz:safe});}
  const result=await inspectFbsIntro(server,context,body.code);
  const status=result.status;
  const chz={status,documentPrepared:false,reason:status==="INTRODUCED"?"Честный ЗНАК подтвердил: КИЗ в обороте.":status==="FBO_CLAIM"?"КИЗ уже участвует в документе FBO.":"КИЗ нанесён, но ввод в оборот не подтверждён."};
  return json(req,{...context,readOnly:true,writeEnabled:false,queueWriteEnabled,chz});
 }catch{return json(req,{error:"Статус маркировки не подтверждён."},503);}
});
