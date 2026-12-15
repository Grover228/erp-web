import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { draft, positive, categories, requiredMissing, buildItem, normalizeMarking, markingPatch } from "./logic.mjs";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Content-Type":"application/json"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS")return new Response(null,{headers});
  if(req.method!=="POST")return reply({error:"Method not allowed"},405);
  try{
    const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),clientId=Deno.env.get("OZON_CLIENT_ID"),key=Deno.env.get("OZON_API_KEY");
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
    const getCategories=async()=>categories((await api("/v1/description-category/tree",{language:"DEFAULT"})).result);
    if(body.action==="lookup_exact"){
      const readArticle=(value:unknown)=>{
        if(typeof value!=="string"||!value.trim()||value.trim().length>200||/[\r\n]/.test(value))
          throw Error("Укажи точный артикул");
        return value.trim();
      };
      const erpArticle=readArticle(body.erp_article), offer=readArticle(body.offer_id);
      const [{data:products,error:productsError},{data:items,error:itemsError}, response]=await Promise.all([
        db.from("products").select("id,article,name").eq("article",erpArticle).limit(2),
        db.from("items").select("id,article,name,item_type,source_id").eq("article",erpArticle).limit(3),
        api("/v3/product/list",{filter:{offer_id:[offer],visibility:"ALL"},last_id:"",limit:100})
      ]);
      if(productsError||itemsError)throw Error("Не удалось проверить артикул ERP");
      const own=products||[], stock=items||[];
      const unmatched=stock.filter(i=>!own.some(p=>p.id===i.source_id));
      const local=[...own.map(p=>({id:p.id,article:p.article,name:p.name,kind:"product"})),...unmatched.filter(i=>i.item_type==="resale_product").map(i=>({id:i.id,article:i.article,name:i.name,kind:"resale"}))];
      if(local.length!==1||stock.length>=3)return reply({error:local.length?"Артикул ERP неоднозначен":"Товар с таким артикулом не найден в ERP"},400);
      const entries=response?.result?.items;
      if(!Array.isArray(entries)||entries.some((item:any)=>item?.offer_id!==offer)||entries.length>1)
        throw Error("Не удалось однозначно проверить карточку на Ozon");
      const remote=entries[0];
      if(remote&&!Number.isSafeInteger(remote.product_id))throw Error("Ozon не подтвердил идентификатор карточки");
      return reply({local:local[0],ozon:remote?{offer_id:offer,product_id:remote.product_id,archived:remote.archived??null}:null,read_only:true});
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
    const result=await api("/v3/product/import",{items:[item]});
    return reply({task_id:result?.result?.task_id??null,result,stock_changed:false});
  }catch(e){return reply({error:e instanceof Error?e.message:"Ошибка Ozon"},502);}
});
