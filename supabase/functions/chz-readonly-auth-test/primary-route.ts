import {handleReadOnlyAuth,maskConfiguration,TestError} from "./logic.mjs";

const allowed = new Set(["https://streetstream.ru","https://www.streetstream.ru"]);
function headers(req:Request) {
  const origin=req.headers.get("origin")||"";
  return {
    ...(allowed.has(origin)?{"Access-Control-Allow-Origin":origin}:{}),
    "Access-Control-Allow-Methods":"POST, OPTIONS",
    "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type",
    "Content-Type":"application/json",
    "Cache-Control":"no-store","Vary":"Origin",
  };
}
function json(req:Request,body:unknown,status=200) {
  return new Response(JSON.stringify(body),{status,headers:headers(req)});
}
async function checkAdmin(req:Request) {
  const auth=req.headers.get("authorization")||"";
  if(!/^Bearer \S+$/i.test(auth))throw new TestError("Войдите в ERP.",401);
  const url=Deno.env.get("SUPABASE_URL")||"";
  const anon=Deno.env.get("SUPABASE_ANON_KEY")||"";
  const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
  if(!url||!anon||!service)throw new TestError("Параметры проверки ERP не заданы.",503);
  const userRes=await fetch(url+"/auth/v1/user",{headers:{Authorization:auth,apikey:anon},redirect:"error"});
  if(!userRes.ok)throw new TestError("Войдите в ERP.",401);
  const user=await userRes.json();
  if(!user?.id)throw new TestError("Войдите в ERP.",401);
  const employee=await fetch(url+"/rest/v1/employees?auth_user_id=eq."+encodeURIComponent(user.id)+"&select=app_role,is_active&limit=2",{
    headers:{Authorization:"Bearer "+service,apikey:service},redirect:"error",
  });
  if(!employee.ok)throw new TestError("Не удалось подтвердить доступ.",403);
  const rows=await employee.json();
  if(!Array.isArray(rows)||rows.length!==1||rows[0].app_role!=="admin"||rows[0].is_active===false)
    throw new TestError("Тестовый вход доступен только администратору ERP.",403);
}
async function readExistingConfig(){
  const url=Deno.env.get("SUPABASE_URL")||"";
  const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
  const response=await fetch(url+"/rest/v1/chz_integration_state?key=eq.default&select=oms_id,oms_connection,expires_at,gis_expires_at&limit=1",{
    headers:{Authorization:"Bearer "+service,apikey:service},redirect:"error",
  });
  if(!response.ok)throw new TestError("Не удалось прочитать настройки рабочего ЧЗ.",503);
  const rows=await response.json();
  if(!Array.isArray(rows))throw new TestError("Настройки рабочего ЧЗ недоступны.",503);
  return maskConfiguration(rows[0]||null);
}
export default async(req:Request)=>{
  const origin=req.headers.get("origin")||"";
  if(origin&&!allowed.has(origin))return json(req,{error:"Источник запроса не разрешён."},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:headers(req)});
  if(req.method!=="POST")return json(req,{error:"Метод не разрешён."},405);
  try {
    await checkAdmin(req);
    const raw=await req.text();
    if(raw.length>280000)throw new TestError("Слишком большой запрос.");
    let body;
    try {body=JSON.parse(raw);}catch{throw new TestError("Некорректный JSON.");}
    if(body?.action==="config_status")return json(req,await readExistingConfig());
    return json(req,await handleReadOnlyAuth(body,fetch));
  } catch(e) {
    return e instanceof TestError?json(req,{error:e.message},e.status):json(req,{error:"Не удалось выполнить тестовый вход."},502);
  }
}
