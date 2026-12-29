import { resolveSellerCredentials } from "../_shared/ozonSellerCredentials.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { draft, positive, categories, requiredMissing, buildItem, normalizeMarking, markingPatch } from "./logic.mjs";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Content-Type":"application/json"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS")return new Response(null,{headers});
  if(req.method!=="POST")return reply({error:"Method not allowed"},405);
  try{
    const ozonCredentials=await resolveSellerCredentials();
    const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),clientId=ozonCredentials.clientId,key=ozonCredentials.apiKey;
    if(!url||!anon||!clientId||!key)return reply({error:"Не заданы серверные настройки Ozon"},503);
    const db=createClient(url,anon,{global:{headers:{Authorization:req.headers.get("Authorization")||""}}});
    const {data:auth,error:authError}=await db.auth.getUser();
    if(authError||!auth.user)return reply({error:"Требуется вход в ERP"},401);
    const {data:employee,error:employeeError}=await db.from("employees").select("app_role,role").eq("auth_user_id",auth.user.id).maybeSingle();
    if(employeeError||(employee?.app_role||employee?.role)!=="admin")return reply({error:"Только администратор ERP"},403);
    const body=await req.json();
    const api=async(path:string,payload:unknown)=>{
      const res=await fetch("https://api-seller.ozon.ru"+path,{method:"POST",headers:{"Client-Id":clientId,"Api-Key":key,"Content-Type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
      const data=await res.json();
      if(!res.ok)throw Error("Ozon "+path+": HTTP "+res.status+" "+String(data?.message||"").slice(0,300));
      return data;
    };
    const recordLink=async(task:unknown,offer:string,barcode:string,productId:string)=>{
      const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if(!serviceKey||!Number.isSafeInteger(Number(task))||Number(task)<=0)return false;
      const admin=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
      const result=await admin.from("ozon_import_links").upsert({seller:clientId,task_id:task,offer_id:offer,barcode,product_id:productId},{onConflict:"seller,task_id,offer_id",ignoreDuplicates:true});
      return !result.error;
    };
    const getCategories=async()=>categories((await api("/v1/description-category/tree",{language:"DEFAULT"})).result);
    if(body.action==="sal5_preview"||body.action==="sal5_submit"){
      const offer="sal-005", source="sal-001";
      if(String(clientId)!=="2755428"||body.productId!=="f7499793-c7ae-47d0-aa3d-94569f7f92ee")
        return reply({error:"Карточка не относится к согласованному тесту"},400);
      const {data:local,error:localError}=await db.from("products").select("id,article,name,description,brand,default_price,barcode").eq("id",body.productId).eq("is_active",true).maybeSingle();
      if(localError||local?.article!==offer||local.brand!=="СТРИТСТРИМ"||Number(local.default_price)!==500||!local.description)
        return reply({error:"Проверьте карточку и цену sal-005 в ERP"},409);
      const barcode=String(local.barcode||"").trim();
      if(!/^\d{13}$/.test(barcode)||[...barcode].reduce((n,v,i)=>n+Number(v)*(i%2?3:1),0)%10!==0)
        return reply({error:"Нужен выделенный и корректный штрихкод EAN-13 у sal-005 в ERP"},409);
      const photo=String(body.cover||"");
      const storagePrefix=url.replace(/\/$/,"")+"/storage/v1/object/public/product-images/ozon/sal-005/";
      if(!photo.startsWith(storagePrefix)||!(/^[a-z0-9-]+[.]png$/i).test(photo.slice(storagePrefix.length)))return reply({error:"Загрузите зелёную обложку через ERP"},400);
      const existing=await api("/v3/product/list",{filter:{offer_id:[source,offer],visibility:"ALL"},last_id:"",limit:100});
      const entries=existing?.result?.items;
      if(!Array.isArray(entries)||entries.some((x:any)=>x.offer_id===offer)||entries.filter((x:any)=>x.offer_id===source&&String(x.product_id)==="7376136612").length!==1)
        return reply({error:"Пятёрка уже существует или исходный артикул не подтверждён"},409);
      const [detail,sourceAttrs,defs]=await Promise.all([
        api("/v3/product/info/list",{offer_id:[source]}),
        api("/v4/product/info/attributes",{filter:{offer_id:[source],visibility:"ALL"},limit:100}),
        api("/v1/description-category/attribute",{description_category_id:17028718,type_id:96018,language:"DEFAULT"}),
      ]);
      const info=detail?.items?.find((x:any)=>x.offer_id===source);
      const raw=sourceAttrs?.result?.find((x:any)=>x.offer_id===source);
      if(!info||String(info.id)!=="7376136612"||Number(info.description_category_id)!==17028718||Number(info.type_id)!==96018||!["0","0.00"].includes(String(info.vat))||!Array.isArray(raw?.attributes)||!Array.isArray(defs?.result))
        return reply({error:"Не подтверждены актуальная категория и настройки sal-001"},409);
      const attr=(id:number,value:string)=>({id,complex_id:0,values:[{value}]});
      const keep=new Set([85,10097,4067,10096,6383,22232,23536,8229]);
      const attrs=raw.attributes.filter((a:any)=>keep.has(a.id));
      if(!attrs.some((a:any)=>a.id===8229)){
        const d=defs.result.find((a:any)=>a.id===8229);
        if(d?.is_required&&d.dictionary_id>0){
          const values=await api("/v1/description-category/attribute/values/search",{description_category_id:17028718,type_id:96018,attribute_id:8229,limit:100,value:"Салфетки для уборки"});
          const matches=Array.isArray(values?.result)?values.result.filter((v:any)=>String(v.value).toLowerCase()==="салфетки для уборки"):[];
          if(matches.length===1)attrs.push({id:8229,complex_id:0,values:[{value:matches[0].value,dictionary_value_id:matches[0].id}]});
        }
      }
      const oldModel=raw.attributes.find((a:any)=>a.id===9048)?.values?.[0]?.value;
      const model=typeof oldModel==="string"&&oldModel.trim()?oldModel.trim():"СТРИТСТРИМ — марлевые салфетки 20×20 см, 4 слоя";
      attrs.push(attr(22126,"5"),attr(4191,local.description),attr(9048,model),attr(11650,"1"));
      const accepted=attrs.filter((a:any)=>defs.result.some((d:any)=>d.id===a.id));
      const missing=requiredMissing(defs.result,accepted);
      if(missing.length)return reply({error:"Ozon требует дополнительные характеристики",missing},409);
      if(!accepted.some((a:any)=>a.id===22126)||!accepted.some((a:any)=>a.id===9048))return reply({error:"Не подтверждены поля количества и общей модели"},409);
      const item=buildItem({offer_id:offer,name:local.name,barcode,price:"500",currency_code:"RUB",depth:300,width:200,height:10,dimension_unit:"mm",weight:60,weight_unit:"g"},
        {description_category_id:17028718,type_id:96018},normalizeMarking(accepted),[photo],"0");
      const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(item))))).map(x=>x.toString(16).padStart(2,"0")).join("");
      if(body.action==="sal5_preview")return reply({item,fingerprint,needsSourceGrouping:!oldModel,read_only:true});
      if(body.confirm!==offer||body.fingerprint!==fingerprint)return reply({error:"Предпросмотр изменился. Проверьте карточку ещё раз"},409);
      const result=await api("/v3/product/import",{items:[item]});
      const task_id=result?.result?.task_id;
      if(!task_id)return reply({error:"Ozon не подтвердил номер задания. Не повторяйте отправку, пока не проверите список товаров"},502);
      const link_queued=await recordLink(task_id,offer,barcode,local.id);
      return reply({task_id,offer_id:offer,needsSourceGrouping:!oldModel,stock_changed:false,link_queued,promotion_opt_out:link_queued?"pending_import_verification":"review_required"});
    }
    if(body.action==="categories"){
      const rows=await getCategories();
      return reply({draft,categories:rows.filter((r:any)=>/салфет|тряпк|ветош|уборк/i.test(r.label))});
    }
    if(body.action==="status"){
      const status=await api("/v1/product/import/info",{task_id:positive(body.task_id)});
      return reply({status});
    }
    if(body.action==="repair_marking"){
      if(body.confirm!==draft.offer_id)return reply({error:"Не подтвержден артикул"},400);
      if(!["true","false"].includes(body.value))return reply({error:"Выберите да или нет"},400);
      const existing=await api("/v3/product/list",{filter:{offer_id:[draft.offer_id],visibility:"ALL"},last_id:"",limit:100});
      const payload=markingPatch(draft.offer_id,existing?.result?.items,body.value);
      const result=await api("/v1/product/attributes/update",payload);
      const task_id=result?.task_id??result?.result?.task_id;
      if(!task_id)throw Error("Ozon не вернул идентификатор задания обновления");
      return reply({task_id,result,offer_id:draft.offer_id,updated_attribute:23536,stock_changed:false});
    }
    if(!["attributes","values","search_values","preview","create"].includes(body.action))return reply({error:"Неизвестное действие"},400);
    const category={description_category_id:positive(body.description_category_id),type_id:positive(body.type_id)};
    const params={...category,language:"DEFAULT"};
    const rows=await getCategories();
    if(!rows.some((r:any)=>r.description_category_id===category.description_category_id&&r.type_id===category.type_id))return reply({error:"Категория недоступна"},400);
    const attrs=(await api("/v1/description-category/attribute",params)).result;
    if(!Array.isArray(attrs))throw Error("Неизвестный формат атрибутов");
    if(body.action==="attributes")return reply({attributes:attrs,draft});
    if(body.action==="values"||body.action==="search_values"){
      const id=positive(body.attribute_id);
      if(!attrs.some((a:any)=>a.id===id))return reply({error:"Атрибут не относится к категории"},400);
      if(body.action==="search_values"){
        const value=typeof body.value==="string"?body.value.trim():"";
        if(value.length<2||value.length>200)return reply({error:"Поиск: от 2 до 200 символов"},400);
        const result=await api("/v1/description-category/attribute/values/search",{description_category_id:category.description_category_id,type_id:category.type_id,attribute_id:id,limit:100,value});
        if(!Array.isArray(result.result))throw Error("Неизвестный формат поиска Ozon");
        return reply(result);
      }
      return reply(await api("/v1/description-category/attribute/values",{...params,attribute_id:id,limit:100,last_value_id:body.last_value_id||0}));
    }
    const attributes=body.attributes;
    if(!Array.isArray(attributes)||attributes.some((a:any)=>!attrs.some((x:any)=>x.id===a.id)||!Array.isArray(a.values)||!a.values.length))return reply({error:"Некорректные атрибуты"},400);
    if(new Set(attributes.map((a:any)=>a.id)).size!==attributes.length)return reply({error:"Дубли атрибутов"},400);
    const missing=requiredMissing(attrs,attributes);
    if(missing.length)return reply({error:"Не заполнены обязательные характеристики",missing},400);
    const item=buildItem(draft,category,normalizeMarking(attributes),body.images,body.vat);
    if(body.action==="preview")return reply({item,read_only:true});
    if(body.confirm!==draft.offer_id)return reply({error:"Не подтверждено создание"},400);
    const existing=await api("/v3/product/list",{filter:{offer_id:[draft.offer_id],visibility:"ALL"},last_id:"",limit:100});
    if(!Array.isArray(existing?.result?.items))throw Error("Нельзя проверить уникальность артикула");
    if(existing.result.items.length)return reply({error:"Артикул уже существует; повторное создание остановлено"},409);
    const {data:local,error:localError}=await db.from("products").select("id,barcode").eq("article",draft.offer_id).eq("is_active",true).maybeSingle();
    if(localError||!local?.barcode||local.barcode!==item.barcode)return reply({error:"Нужен точный активный товар ERP и его штрихкод для проверки запрета акций после импорта"},409);
    const result=await api("/v3/product/import",{items:[item]});
    const task_id=result?.result?.task_id??null;
    const link_queued=task_id ? await recordLink(task_id,draft.offer_id,local.barcode,local.id) : false;
    return reply({task_id,result,stock_changed:false,link_queued,promotion_opt_out:link_queued?"pending_import_verification":"review_required"});
  }catch(e){return reply({error:e instanceof Error?e.message:"Ошибка Ozon"},502);}
});
