import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.104.0";
import { exactMatch, remoteMatch, categoryRows, safeImages, compareFields } from "./logic.mjs";

const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Content-Type":"application/json"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const err=(e:unknown)=>e instanceof Error?e.message:"Неизвестная ошибка";
const checked=(r:any)=>{if(r.error)throw Error(r.error.message);return r.data;};
const productColumns="id,article,is_active,name,description,brand,barcode,gtin,tnved,color_name,size_name,composition";
const itemColumns="id,article,is_active,item_type,name,barcode,gtin,tnved";

Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{headers});
 if(req.method!=="POST")return reply({error:"Method not allowed"},405);
 try{
  const ozonCredentials=await resolveSellerCredentials();
  const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),clientId=ozonCredentials.clientId,key=ozonCredentials.apiKey;
  if(!url||!anon||!clientId||!key)return reply({error:"Не заданы серверные настройки"},503);
  const authorization=req.headers.get("Authorization")||"";
  if(!authorization.startsWith("Bearer "))return reply({error:"Требуется вход в ERP"},401);
  const db=createClient(url,anon,{global:{headers:{Authorization:authorization}}});
  const {data:auth,error:authError}=await db.auth.getUser();
  if(authError||!auth.user)return reply({error:"Требуется вход в ERP"},401);
  const {data:employee,error:employeeError}=await db.from("employees").select("app_role,role").eq("auth_user_id",auth.user.id).maybeSingle();
  if(employeeError||(employee?.app_role||employee?.role)!=="admin")return reply({error:"Только администратор ERP"},403);
  const body=await req.json();
  const offers=body?.offers;
  if(!["preview","import"].includes(body?.action)||!Array.isArray(offers)||offers.length<1||offers.length>5||new Set(offers).size!==offers.length||offers.some((x:unknown)=>typeof x!=="string"||!x.trim()||x.length>200))return reply({error:"Выберите от 1 до 5 уникальных артикулов"},400);
  // The only allowed remote operations are information endpoints; no Ozon writes.
  const allowed=new Set(["/v3/product/info/list","/v4/product/info/attributes","/v1/product/info/description","/v1/description-category/tree","/v1/description-category/attribute","/v1/product/certificate/list"]);
  const api=async(path:string,payload:unknown)=>{
   if(!allowed.has(path))throw Error("Запрещённый метод Ozon");
   const res=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":clientId,"Api-Key":key,"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(12000),redirect:"error"});
   if(!res.ok)throw Error(path+": HTTP "+res.status);
   return await res.json();
  };
  const [mappings,products,items,oldCards]=await Promise.all([
   db.from("ozon_products").select("offer_id,ozon_product_id,product_id").in("offer_id",offers),
   db.from("products").select(productColumns).in("article",offers),
   db.from("items").select(itemColumns).in("article",offers),
   db.from("ozon_product_cards").select("offer_id,ozon_product_id,product_id,description_category_id,type_id,sync_status,updated_at,imported_at").in("offer_id",offers)
  ]).then(rs=>rs.map(checked));
  const [info,attributes,tree]=await Promise.all([
   api("/v3/product/info/list",{offer_id:offers}),
   api("/v4/product/info/attributes",{filter:{offer_id:offers,visibility:"ALL"},limit:100,last_id:""}),
   api("/v1/description-category/tree",{language:"DEFAULT"})
  ]);
  if(!Array.isArray(info?.items)||!Array.isArray(attributes?.result))throw Error("Неизвестный формат основных данных Ozon");
  const cats=categoryRows(tree?.result);
  const definitionCache=new Map<string,Promise<any[]>>();
  function definitions(category:any){
   const cacheKey=category.description_category_id+":"+category.type_id;
   if(!definitionCache.has(cacheKey))definitionCache.set(cacheKey,api("/v1/description-category/attribute",{description_category_id:category.description_category_id,type_id:category.type_id,language:"DEFAULT"}).then(r=>{if(!Array.isArray(r.result))throw Error("Неизвестный формат характеристик");return r.result;}));
   return definitionCache.get(cacheKey)!;
  }
  const results=await Promise.all(offers.map(async(offer:string)=>{
   const warnings:string[]=[];
   let saved=false;
   try{
    const matches=mappings.filter((m:any)=>m.offer_id===offer);
    if(matches.length!==1)throw Error("Нет единственной связи Ozon");
    const mapping=matches[0],local=exactMatch(mapping,products,items);
    const remote=remoteMatch(info.items,mapping,"id"),attrs=remoteMatch(attributes.result,mapping,"id");
    const catId=attrs.description_category_id,typeId=attrs.type_id;
    if((remote.description_category_id&&remote.description_category_id!==catId)||(remote.type_id&&remote.type_id!==typeId))throw Error("Расхождение категории в ответах Ozon");
    const matchedCats=cats.filter((c:any)=>c.description_category_id===catId&&c.type_id===typeId);
    if(matchedCats.length!==1)throw Error("Категория не подтверждена деревом Ozon");
    const category=matchedCats[0];
    const optional=async(label:string,call:Promise<any>)=>{try{return await call}catch(e){warnings.push(label+": "+err(e));return null}};
    const [desc,cert,defs]=await Promise.all([
     optional("Описание",api("/v1/product/info/description",{offer_id:offer}).then(r=>{if(!r.result||r.result.offer_id!==offer)throw Error("Не подтверждён артикул описания");return r.result;})),
     optional("Документы качества",api("/v1/product/certificate/list",{offer_id:offer,page:1,page_size:100}).then(r=>{if(!Array.isArray(r.result?.certificates))throw Error("Неизвестный формат списка");if(r.result.page_count>1)warnings.push("Документы: показана первая страница");return r.result;})),
     optional("Названия характеристик",definitions(category))
    ]);
    const images=safeImages(remote,attrs);
    const fields=compareFields(local.row,remote,attrs,desc,defs||[]);
    const snapshot={info:remote,attributes:attrs,description:desc,category,attribute_definitions:defs,certificates:cert,images,comparisons:fields,warnings,local_kind:local.kind,local_id:local.row.id,fetched_at:new Date().toISOString()};
    const existing=oldCards.find((c:any)=>c.offer_id===offer);
    const linkedId=local.kind==="product"?local.row.id:null;
    if(existing&&(String(existing.ozon_product_id)!==String(mapping.ozon_product_id)||existing.product_id!==linkedId))throw Error("Сохранённая карточка связана с другим товаром");
    if(existing&&(existing.description_category_id!==catId||existing.type_id!==typeId))throw Error("Категория сохранённой карточки изменилась; нужна ручная сверка");
    if(body.action==="import"){
     // No schema changes and no updates to operational fields, stock or draft payload.
     checked(await db.from("ozon_catalog_categories").upsert(category,{onConflict:"description_category_id,type_id",ignoreDuplicates:true}));
     const now=new Date().toISOString();
     if(!existing){
      checked(await db.from("ozon_product_cards").insert({offer_id:offer,ozon_product_id:mapping.ozon_product_id,product_id:linkedId,description_category_id:catId,type_id:typeId,remote_snapshot:snapshot,sync_status:"imported",imported_at:now,updated_at:now}).select("offer_id").single());
     }else{
      // Preserve draft, last task and status; refuse concurrent modification.
      const rows=checked(await db.from("ozon_product_cards").update({remote_snapshot:snapshot,imported_at:now,updated_at:now}).eq("offer_id",offer).eq("updated_at",existing.updated_at).select("offer_id"));
      if(rows.length!==1)throw Error("Карточка изменилась во время импорта");
     }
     saved=true;
     // Only an unambiguous, plain-text description may fill an empty local field.
     // Identifiers and label/production fields stay untouched.
     const missingDescription=fields.find((f:any)=>f.field==="description"&&f.state==="empty");
     if(local.kind==="product"&&missingDescription){
      const value=missingDescription.remote;
      if(value.length<=20000&&!/[<>]/.test(value)){
       try{
        let update=db.from("products").update({description:value}).eq("id",local.row.id).eq("article",offer).eq("is_active",true);
        update=local.row.description===null?update.is("description",null):update.eq("description",local.row.description);
        const rows=checked(await update.select("id"));
        if(rows.length===1)warnings.push("Пустое описание ERP заполнено; таблица сверки отражает состояние до импорта");
        else warnings.push("Описание ERP изменилось; пропущено");
       }catch(e){warnings.push("Описание ERP не заполнено: "+err(e));}
      }else warnings.push("Описание с разметкой или большой длины оставлено в карточке Ozon");
     }
    }
    return {offer,ok:true,saved,kind:local.kind,name:remote.name||attrs.name,images:images.length,fields,warnings,category:category.category_path};
   }catch(e){return {offer,ok:false,saved,error:err(e),warnings};}
  }));
  return reply({results,read_only_ozon:true});
 }catch(e){return reply({error:err(e)},502);}
});
