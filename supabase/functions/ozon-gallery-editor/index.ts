import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2";
import {agrees,confirmed,coverFixReady,currentGallery,localIdOk,makePlan,picturesPayload,same,verifyLink} from "./logic.mjs";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Content-Type":"application/json","Cache-Control":"no-store"};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{headers,status});
class OzonError extends Error {
  constructor(readonly status:number,message:string){ super(message); }
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{headers});
 if(req.method!=="POST")return reply({error:"Метод не поддерживается"},405);
 try{
  const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const ozonCredentials=await resolveSellerCredentials();
  const client=ozonCredentials.clientId,key=ozonCredentials.apiKey;
  if(!url||!anon||!service||!client||!key)return reply({error:"Не заданы настройки Ozon"},503);
  const origin=new URL(url).origin;
  const db=createClient(url,anon,{global:{headers:{Authorization:req.headers.get("Authorization")||""}}});
  const auth=await db.auth.getUser();
  if(auth.error||!auth.data.user)return reply({error:"Требуется вход в ERP"},401);
  const role=await db.from("employees").select("app_role,role").eq("auth_user_id",auth.data.user.id).maybeSingle();
  if(role.error||(role.data?.app_role||role.data?.role)!=="admin")return reply({error:"Только администратор ERP"},403);
  const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const body=await req.json();
  const {action,offer,localId,kind}=body??{};
  if(!["load","preview","submit","status","fix_cover"].includes(action)||typeof offer!=="string"||offer.length>200||offer.trim()!==offer||!offer||
    !localIdOk(localId)||!["product","resale"].includes(kind))return reply({error:"Не указан товар ERP"},400);
  const api=async(path:string,payload:unknown)=>{
    const result=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":client,"Api-Key":key,"Content-Type":"application/json"},body:JSON.stringify(payload),redirect:"error",signal:AbortSignal.timeout(12000)});
    const out=await result.json();
    if(!result.ok)throw new OzonError(result.status,"Ozon HTTP "+result.status+": "+String(out?.message??"").slice(0,200));
    return out;
  };
  let localRead=db.from(kind==="product"?"products":"items").select("id,article").eq("id",localId).eq("article",offer);
  if(kind==="resale")localRead=localRead.eq("item_type","resale_product");
  const [local,mapping,snapshot,row]=await Promise.all([
    localRead.maybeSingle(),
    db.from("ozon_products").select("offer_id,product_id,ozon_product_id").eq("offer_id",offer).maybeSingle(),
    db.from("ozon_product_cards").select("product_id,ozon_product_id,imported_at,remote_snapshot").eq("offer_id",offer).maybeSingle(),
    admin.from("ozon_gallery_edits").select("*").eq("offer",offer).maybeSingle(),
  ]);
  if(local.error||mapping.error||snapshot.error||row.error)throw Error("Не удалось прочитать связь ERP");
  if(!local.data||!mapping.data)return reply({error:"Этот товар пока не связан с Ozon"},409);
  const remote=await api("/v3/product/info/list",{offer_id:[offer]});
  if(!Array.isArray(remote?.items)||remote.items.length!==1)return reply({error:"Ozon не подтвердил единственную карточку"},409);
  const product_id=verifyLink(offer,localId,kind,local.data,mapping.data,snapshot.data,remote.items[0]);
  const gallery=currentGallery(remote.items[0],origin);
  let receipt=row.data;
  if(receipt&&String(receipt.product_id)!==String(product_id))return reply({error:"Карточка сменила ID Ozon, нужна сверка"},409);
  if(action==="load"||action==="status"){
    if(action==="status"&&receipt&&["accepted","uncertain","sending"].includes(receipt.state)&&
       confirmed(receipt.plan,gallery,origin,receipt.state==="accepted")){
      const saved=await admin.from("ozon_gallery_edits").update({state:"verified",updated_at:new Date().toISOString(),issue:null})
        .eq("offer",offer).eq("request_id",receipt.request_id).eq("state",receipt.state).select().maybeSingle();
      if(saved.error)throw saved.error;
      receipt=saved.data??receipt;
    }
    return reply({gallery,receipt,coverFixAvailable:coverFixReady(receipt,gallery,origin)});
  }
  const fix=action==="fix_cover";
  if(fix&&!coverFixReady(receipt,gallery,origin))return reply({error:"Ozon пока не подтвердил точный набор новых фото. Исправление обложки остановлено."},409);
  if(!fix&&receipt&&!["verified","rejected"].includes(receipt.state))return reply({error:"Сначала проверьте результат предыдущей отправки"},409);
  const plan=fix?{...receipt.plan,cover_retry:true}:makePlan(gallery,body.images,origin,body.mode??"append");
  if(action==="preview")return reply({plan});
  if(!fix&&(!body.before||!agrees({before:body.before,color:body.color},gallery)||!same(body.after,plan.after)))
    return reply({error:"Состав или порядок галереи изменился. Откройте новый предпросмотр."},409);
  const request_id=crypto.randomUUID();
  const lock={offer,product_id,request_id,state:"sending",plan,issue:null,updated_at:new Date().toISOString()};
  const claimed=receipt?
    await admin.from("ozon_gallery_edits").update(lock).eq("offer",offer).eq("request_id",receipt.request_id).eq("state",receipt.state).select("offer").maybeSingle():
    await admin.from("ozon_gallery_edits").insert(lock).select("offer").maybeSingle();
  if(claimed.error||!claimed.data)return reply({error:"Другая отправка уже началась. Обновите статус."},409);
  let state="accepted",issue:null|string=null;
  try{
    const out=await api("/v2/product/pictures/import",picturesPayload(offer,plan));
    const items=out?.items??out?.result?.items;
    const errors=(Array.isArray(items)?items:[]).flatMap(x=>Array.isArray(x?.errors)?x.errors:[]);
    if(errors.length||out?.result===false)throw new OzonError(400,"Ozon отклонил фото: "+JSON.stringify(errors).slice(0,300));
  }catch(e){
    state=e instanceof OzonError&&e.status===400?"rejected":"uncertain";
    issue=e instanceof Error?e.message:"Ответ Ozon не подтверждён";
  }
  const written=await admin.from("ozon_gallery_edits").update({state,issue,updated_at:new Date().toISOString()})
    .eq("offer",offer).eq("request_id",request_id).eq("state","sending").select().maybeSingle();
  if(written.error||!written.data)return reply({error:"Запись могла уйти на Ozon. Не повторяйте отправку до сверки."},502);
  return reply({gallery,receipt:written.data,coverFixAvailable:false});
 }catch(e){return reply({error:e instanceof Error?e.message:"Не удалось обработать фотографии"},502);}
});
