import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "https://esm.sh/@supabase/supabase-js@2";
import {gallery, sameGallery} from "./gallery.mjs";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Content-Type":"application/json","Cache-Control":"no-store"};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{headers,status});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{headers});
 if(req.method!=="POST")return reply({error:"Метод не поддерживается"},405);
 try{
  const ozonCredentials=await resolveSellerCredentials();
  const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),client=ozonCredentials.clientId,key=ozonCredentials.apiKey;
  if(!url||!anon||!client||!key)return reply({error:"Не заданы настройки Ozon"},503);
  const db=createClient(url,anon,{global:{headers:{Authorization:req.headers.get("Authorization")||""}}});
  const {data:auth,error:authErr}=await db.auth.getUser();
  if(authErr||!auth.user)return reply({error:"Требуется вход в ERP"},401);
  const role=await db.from("employees").select("app_role,role").eq("auth_user_id",auth.user.id).maybeSingle();
  if(role.error||(role.data?.app_role||role.data?.role)!=="admin")return reply({error:"Только администратор ERP"},403);
  const body=await req.json();
  if(!["preview","apply"].includes(body?.action)||!Array.isArray(body.offers)||!body.offers.length||body.offers.length>20||new Set(body.offers).size!==body.offers.length||body.offers.some((v:unknown)=>typeof v!=="string"||!v.trim()||v.length>200))return reply({error:"Нужны до 20 уникальных артикулов"},400);
  const offers=body.offers as string[];
  const [cards,mappings,res]=await Promise.all([
    db.from("ozon_product_cards").select("offer_id,product_id,ozon_product_id,remote_snapshot,imported_at,updated_at").in("offer_id",offers),
    db.from("ozon_products").select("offer_id,ozon_product_id").in("offer_id",offers),
    fetch("https://api-seller.ozon.ru/v3/product/info/list",{method:"POST",headers:{"Client-Id":client,"Api-Key":key,"Content-Type":"application/json"},body:JSON.stringify({offer_id:offers}),redirect:"error",signal:AbortSignal.timeout(12000)})
  ]);
  if(cards.error||mappings.error||!res.ok)throw Error(cards.error?.message||mappings.error?.message||"Ozon HTTP "+res.status);
  const source=await res.json();
  if(!Array.isArray(source?.items))throw Error("Ozon не вернул карточки");
  const results=await Promise.all(offers.map(async offer=>{
    try{
     const rows=source.items.filter((v:{offer_id?:string})=>v?.offer_id===offer);
     const links=mappings.data.filter(v=>v.offer_id===offer);
     const card=cards.data.find(v=>v.offer_id===offer);
     if(!card?.imported_at||!card.remote_snapshot?.info||card.remote_snapshot.info.offer_id!==offer||String(card.remote_snapshot.info.id)!==String(card.ozon_product_id)||rows.length!==1||links.length!==1||String(rows[0].id)!==String(card.ozon_product_id)||String(links[0].ozon_product_id)!==String(card.ozon_product_id))throw Error("Не подтверждена связь по артикулу и ID Ozon");
     const remote=rows[0], next=gallery(remote), old=card.remote_snapshot.images;
     if(sameGallery(old,next))return {offer,state:"same",n:next.length};
     if(body.action==="preview")return {offer,state:"different",old_n:Array.isArray(old)?old.length:0,n:next.length};
     const snap=card.remote_snapshot;
     const {error,data}=await db.from("ozon_product_cards").update({remote_snapshot:{...snap,images:next,photos_checked_at:new Date().toISOString()},updated_at:new Date().toISOString()}).eq("offer_id",offer).eq("updated_at",card.updated_at).select("offer_id,remote_snapshot").single();
     if(error||!sameGallery(data?.remote_snapshot?.images,next))throw Error("Не подтверждено обновление, нужна повторная сверка");
     return {offer,state:"updated",old_n:Array.isArray(old)?old.length:0,n:next.length};
    }catch(e){return {offer,state:"skipped",error:e instanceof Error?e.message:"Ошибка сравнения"};}
  }));
  return reply({results});
 }catch(e){return reply({error:e instanceof Error?e.message:"Ошибка сверки"},502);}
});
