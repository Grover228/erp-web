import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const offer = "sal-001", productId = "7376136612", suffix = "В комплекте три салфетки размером 20 × 20 см.";
const headers = {"Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Content-Type":"application/json","Cache-Control":"no-store"};
const reply = (data: unknown, status=200) => new Response(JSON.stringify(data), {status, headers});
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
Deno.serve(async (req) => {
 if (req.method==="OPTIONS") return new Response(null,{headers});
 if (req.method!=="POST") return reply({error:"Метод не поддерживается"},405);
 try {
  const ozonCredentials=await resolveSellerCredentials();
  const url=Deno.env.get("SUPABASE_URL"), anon=Deno.env.get("SUPABASE_ANON_KEY"), clientId=ozonCredentials.clientId, key=ozonCredentials.apiKey;
  if (!url||!anon||!clientId||!key) return reply({error:"Не заданы серверные настройки"},503);
  const authHeader=req.headers.get("Authorization")||"";
  const db=createClient(url,anon,{global:{headers:{Authorization:authHeader}}});
  const {data:auth,error:authErr}=await db.auth.getUser();
  if(authErr||!auth.user) return reply({error:"Требуется вход в ERP"},401);
  const {data:employee,error:roleErr}=await db.from("employees").select("app_role,role").eq("auth_user_id",auth.user.id).maybeSingle();
  if(roleErr||(employee?.app_role||employee?.role)!=="admin") return reply({error:"Только администратор ERP"},403);
  const body=await req.json();
  if(body?.offer!==offer||!["preview","submit","status"].includes(body.action)) return reply({error:"Пилот доступен только для sal-001"},400);
  const {data:card,error:readErr}=await db.from("ozon_product_cards").select("offer_id,ozon_product_id,imported_at,remote_snapshot,updated_at,draft_payload").eq("offer_id",offer).single();
  if(readErr||!card?.imported_at||String(card.ozon_product_id)!==productId) return reply({error:"Связь карточки Ozon не подтверждена"},409);
  const annotation=card.remote_snapshot?.attribute_definitions?.find((d: {id:number;type:string;dictionary_id:number})=>d.id===4191&&d.type==="String"&&!d.dictionary_id);
  if(!annotation) return reply({error:"Не подтверждён атрибут «Аннотация»"},409);
  const drafts=isRecord(card.draft_payload)?card.draft_payload:{};
  const first=isRecord(drafts.description_pilot)?drafts.description_pilot:null;
  const cleanup=isRecord(drafts.description_cleanup)?drafts.description_cleanup:null;
  const pilot=cleanup||first;
  const api=async(path:string,payload:unknown)=>{
    const res=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":clientId,"Api-Key":key,"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(12000)});
    const out=await res.json();
    if(!res.ok) throw Error("Ozon: HTTP "+res.status+" "+String(out?.message||"").slice(0,250));
    return out;
  };
  const response=(await api("/v1/product/info/description",{offer_id:offer})).result;
  const before=response?.description;
  if(response?.offer_id!==offer||String(response?.id??response?.product_id)!==productId||typeof before!=="string"||!before.trim()) return reply({error:"Не удалось подтвердить актуальное описание и ID карточки Ozon"},409);
  if(body.action==="status"){
   if(!pilot) return reply({state:"not_submitted"});
   const accepted=Number(pilot.task_id);
   const job=Number.isSafeInteger(accepted)&&accepted>0?await api("/v1/product/import/info",{task_id:accepted}):null;
   return reply({state:pilot.state,task_id:pilot.task_id??null,visible_via_api:typeof pilot.after==="string"&&before.trim()===pilot.after.trim(),items:job?.result?.items??[]});
  }
  const canClean=!cleanup&&first?.state==="submitted"&&typeof first.before==="string"&&typeof first.after==="string"&&before.trim()===first.after.trim()&&before.trimEnd().endsWith("\n\n"+suffix);
  const after=canClean?String(first.before):before;
  if(body.action==="preview") return reply({before,after,locked:!canClean});
  if(!canClean) return reply({error:"Исходный текст уже изменился или тест завершён. Повтор остановлен."},409);
  if(body.before!==before||body.after!==after||after.length>6000) return reply({error:"Описание изменилось или не совпадает с предпросмотром. Обновите сравнение."},409);
  const lockAt=new Date().toISOString();
  const lock={state:"submitting",before,after,started_at:lockAt};
  const {data:locked,error:lockErr}=await db.from("ozon_product_cards").update({draft_payload:{...drafts,description_cleanup:lock},updated_at:lockAt}).eq("offer_id",offer).eq("updated_at",card.updated_at).select("offer_id");
  if(lockErr||locked?.length!==1) return reply({error:"Карточка изменилась или запись недоступна. Отправки не было."},409);
  const persist=async (values:Record<string,unknown>)=>{
   const {data,error}=await db.from("ozon_product_cards").update({draft_payload:{...drafts,description_cleanup:{...lock,...values}},updated_at:new Date().toISOString()}).eq("offer_id",offer).eq("updated_at",lockAt).select("offer_id");
   return !error&&data?.length===1;
  };
  try{
   const result=await api("/v1/product/attributes/update",{items:[{offer_id:offer,attributes:[{id:4191,complex_id:0,values:[{value:after}]}]}]});
   const taskId=Number(result?.task_id??result?.result?.task_id);
   if(!Number.isSafeInteger(taskId)||taskId<=0){
    await persist({state:"uncertain"});
    return reply({error:"Ozon не вернул номер задания. Не повторяйте до сверки карточки."},502);
   }
   const recorded=await persist({state:"submitted",task_id:taskId});
   return reply({state:"submitted",task_id:taskId,recorded});
  }catch(e){
   await persist({state:"uncertain"});
   return reply({error:(e instanceof Error?e.message:"Ошибка отправки")+"; повтор заблокирован до сверки."},502);
  }
 }catch(e){return reply({error:e instanceof Error?e.message:"Ошибка пилота"},502);}
});
