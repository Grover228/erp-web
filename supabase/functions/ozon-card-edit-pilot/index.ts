import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { OFFER, PRODUCT, makeBase, plan, samePreview, picturesRequest } from "./logic.mjs";

const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Content-Type":"application/json","Cache-Control":"no-store"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{headers});
 if(req.method!=="POST")return reply({error:"Метод не поддерживается"},405);
 try{
  const ozonCredentials=await resolveSellerCredentials();
  const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),client=ozonCredentials.clientId,key=ozonCredentials.apiKey;
  if(!url||!anon||!client||!key)return reply({error:"Не заданы настройки Ozon"},503);
  const db=createClient(url,anon,{global:{headers:{Authorization:req.headers.get("Authorization")||""}}});
  const {data:{user},error:authError}=await db.auth.getUser();
  if(authError||!user)return reply({error:"Требуется вход в ERP"},401);
  const {data:employee,error:roleError}=await db.from("employees").select("app_role,role").eq("auth_user_id",user.id).maybeSingle();
  if(roleError||(employee?.app_role||employee?.role)!=="admin")return reply({error:"Только администратор ERP"},403);
  const body=await req.json();
  if(body?.offer!==OFFER||!["load","preview","submit","status","retry_photo"].includes(body.action))return reply({error:"Пилот только для sal-001"},400);
  const {data:card,error}=await db.from("ozon_product_cards").select("ozon_product_id,product_id,imported_at,remote_snapshot,updated_at,draft_payload").eq("offer_id",OFFER).single();
  if(error||!card?.imported_at||Number(card.ozon_product_id)!==PRODUCT||!card.product_id||card.product_id!==body.localId||card.remote_snapshot?.local_id!==card.product_id||card.remote_snapshot?.local_kind!=="product") return reply({error:"Товар не связан с пилотом"},409);
  const drafts=card.draft_payload && typeof card.draft_payload==="object"?card.draft_payload:{};
  const prior=drafts.card_edit_pilot??null;
  const api=async(path:string,payload:unknown)=>{
    const res=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":client,"Api-Key":key,"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(12000)});
    const out=await res.json();
    if(!res.ok)throw Error("Ozon HTTP "+res.status+": "+String(out?.message??"").slice(0,200));
    return out;
  };
  if(body.action==="status"){
    const metadata=prior?.task_id ? (await api("/v1/product/import/info",{task_id:prior.task_id})).result?.items?.filter((x:{offer_id:string})=>x.offer_id===OFFER)??[] : [];
    const photos=prior?.photo_attempted ? (await api("/v2/product/pictures/info",{product_id:[String(PRODUCT)]})).items??[] : [];
    return reply({prior,metadata,photos});
  }
  const [info,attrs,desc,defs]=await Promise.all([
    api("/v3/product/info/list",{offer_id:[OFFER]}),
    api("/v4/product/info/attributes",{filter:{offer_id:[OFFER],visibility:"ALL"},limit:1,last_id:""}),
    api("/v1/product/info/description",{offer_id:OFFER}),
    api("/v1/description-category/attribute",{description_category_id:17028718,type_id:96018,language:"DEFAULT"})
  ]);
  if(info.items?.length!==1||attrs.result?.length!==1)throw Error("Не удалось подтвердить единственную карточку Ozon");
  const base=makeBase(info.items[0],attrs.result[0],desc.result,defs.result);
  if(body.action==="load")return reply({base,prior});
  if(body.action==="retry_photo"){
    const previousGallery=prior?.preview?.gallery;
    const issueText=String(prior?.issue);
    const oldListFailure=!prior?.retry_started_at&&issueText.startsWith("Ozon HTTP 400: Request validation error: invalid ProductImportPicturesV2Request.Items");
    const offerFailure=Boolean(prior?.retry_started_at)&&issueText.startsWith("Ozon HTTP 400: Request validation error:")&&issueText.includes("ProductImportPicturesV2Request_Item.OfferId");
    if(prior?.state!=="requires_check"||prior.retry_offer_started_at||prior.photo_received||!prior.photo_attempted||
       (!oldListFailure&&!offerFailure)||!previousGallery)
      return reply({error:"Безопасный повтор фото недоступен."},409);
    const image=previousGallery.after?.at(-1);
    const checked=plan(base,[],image,new URL(url).origin).gallery;
    if(!samePreview(checked,previousGallery))return reply({error:"Галерея изменилась после предпросмотра. Повтор остановлен."},409);
    const payload=picturesRequest(checked);
    const at=new Date().toISOString();
    const lock={...prior,state:"submitting",retry_offer_started_at:at,previous_photo_issue:prior.issue};
    const {data:locked,error:lockError}=await db.from("ozon_product_cards").update({draft_payload:{...drafts,card_edit_pilot:lock},updated_at:at}).eq("offer_id",OFFER).eq("updated_at",card.updated_at).select("offer_id");
    if(lockError||locked?.length!==1)return reply({error:"Запись изменилась. Повтора не было."},409);
    let issue:null|string=null;
    try{
      const photoResponse=await api("/v2/product/pictures/import",payload);
      const rows=photoResponse?.items??photoResponse?.result?.items;
      if(Array.isArray(rows)&&rows.some(x=>Array.isArray(x?.errors)&&x.errors.length))throw Error("Ozon вернул ошибку фото: "+JSON.stringify(rows.flatMap(x=>x.errors??[])).slice(0,450));
    }catch(e){issue=e instanceof Error?e.message:"Неизвестный результат";}
    const outcome={...lock,state:issue?"requires_check":"submitted",photo_received:!issue,issue};
    const {data:saved,error:saveError}=await db.from("ozon_product_cards").update({draft_payload:{...drafts,card_edit_pilot:outcome},updated_at:new Date().toISOString()}).eq("offer_id",OFFER).eq("updated_at",at).select("offer_id");
    return reply({prior:outcome,recorded:!saveError&&saved?.length===1});
  }
  const preview=plan(base,body.changes,body.newImage,new URL(url).origin);
  if(!preview.fields.length&&!preview.gallery)return reply({error:"Изменений нет"},400);
  if(body.action==="preview")return reply({preview,locked:Boolean(prior)});
  if(prior||!samePreview(body.preview,preview))return reply({error:"Пилот уже отправлялся или карточка изменилась. Повторная отправка остановлена."},409);
  const at=new Date().toISOString();
  const lock={state:"submitting",started_at:at,preview};
  const {data:locked,error:lockError}=await db.from("ozon_product_cards").update({draft_payload:{...drafts,card_edit_pilot:lock},updated_at:at}).eq("offer_id",OFFER).eq("updated_at",card.updated_at).select("offer_id");
  if(lockError||locked?.length!==1)return reply({error:"Карточка изменилась. Отправки не было."},409);
  let task_id:number|null=null,photo_attempted=false,photo_received=false,issue:string|null=null;
  try{
    if(preview.fields.length){
      const patch=preview.fields.map(x=>({id:x.id,complex_id:0,values:[{value:x.after}]}));
      const out=await api("/v1/product/attributes/update",{items:[{offer_id:OFFER,attributes:patch}]});
      const id=Number(out.task_id??out.result?.task_id);
      if(!Number.isSafeInteger(id)||id<1)throw Error("Ozon не вернул номер задания характеристик");
      task_id=id;
    }
    if(preview.gallery){
      photo_attempted=true;
      const photoResponse=await api("/v2/product/pictures/import",picturesRequest(preview.gallery));
      const rows=photoResponse?.items??photoResponse?.result?.items;
      if(Array.isArray(rows)&&rows.some(x=>Array.isArray(x?.errors)&&x.errors.length))throw Error("Ozon вернул ошибку фото: "+JSON.stringify(rows.flatMap(x=>x.errors??[])).slice(0,450));
      photo_received=true;
    }
  }catch(e){issue=e instanceof Error?e.message:"Неизвестный результат";}
  const outcome={...lock,state:issue?"requires_check":"submitted",task_id,photo_attempted,photo_received,issue};
  const {data:saved,error:saveError}=await db.from("ozon_product_cards").update({draft_payload:{...drafts,card_edit_pilot:outcome},updated_at:new Date().toISOString()}).eq("offer_id",OFFER).eq("updated_at",at).select("offer_id");
  return reply({prior:outcome,recorded:!saveError&&saved?.length===1});
 }catch(e){return reply({error:e instanceof Error?e.message:"Ошибка пилота"},502);}
});
