import {handleWorkingConnection,ConnectionError as TestError} from "./logic.mjs";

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
// Service access is scoped to one existing state row. No INSERT, deletion or migration.
function env(){
 const url=Deno.env.get("SUPABASE_URL")||"", service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
 if(!url||!service)throw new TestError("Серверные параметры ERP не заданы.",503);
 return {url,service};
}
async function stateRequest(filters:URLSearchParams,patch?:Record<string,unknown>){
 const {url,service}=env();
 const r=await fetch(url+"/rest/v1/chz_integration_state?"+filters.toString(),{
  method:patch?"PATCH":"GET",headers:{Authorization:"Bearer "+service,apikey:service,...(patch?{"Content-Type":"application/json",Prefer:"return=representation"}:{})},
  ...(patch?{body:JSON.stringify(patch)}:{}),redirect:"error",signal:AbortSignal.timeout(12000),
 });
 if(!r.ok)throw new TestError("Не удалось безопасно прочитать или сохранить подключение ERP.",503);
 const rows=await r.json();
 if(!Array.isArray(rows))throw new TestError("Некорректный ответ ERP.",503);
 return rows;
}
const stateColumns="id,oms_id,oms_connection,client_token,expires_at,gis_token,gis_expires_at,last_ping_at,last_ping_ok,last_ping_message";
async function readState(){
 const rows=await stateRequest(new URLSearchParams({key:"eq.default",select:stateColumns,limit:"1"})); return rows[0]||null;
}
const isEq=(v:unknown)=>v==null?"is.null":"eq."+String(v);
function filters(s:any,extra:Record<string,string>){
 return new URLSearchParams({key:"eq.default",id:"eq."+String(s.id),oms_id:"eq."+String(s.oms_id),oms_connection:"eq."+String(s.oms_connection),...extra,select:"id"});
}
async function onlyPatch(s:any,extra:Record<string,string>,patch:Record<string,unknown>){
 const rows=await stateRequest(filters(s,extra),patch);
 if(rows.length!==1)throw new TestError("Подключение было изменено параллельно. Обновите экран и проверьте статус.",409);
}
const leaseMessage="Обновление авторизации СУЗ";
async function claimSuz(s:any,now:number){
 if(s.last_ping_message===leaseMessage&&Date.parse(s.last_ping_at)>now-75000)throw new TestError("Обновление СУЗ уже выполняется, подождите.",409);
 const at=new Date(now).toISOString();
 await onlyPatch(s,{expires_at:isEq(s.expires_at),last_ping_at:isEq(s.last_ping_at)},{
  last_ping_at:at,last_ping_ok:null,last_ping_message:leaseMessage,
 });
 return {s,at};
}
async function finishSuz({s,at}:any,patch:Record<string,unknown>){
 await onlyPatch(s,{expires_at:isEq(s.expires_at),last_ping_at:"eq."+at,last_ping_message:"eq."+leaseMessage},{...patch,updated_at:new Date().toISOString()});
}
async function failSuz({s,at}:any){
 await onlyPatch(s,{expires_at:isEq(s.expires_at),last_ping_at:"eq."+at,last_ping_message:"eq."+leaseMessage},{last_ping_ok:false,last_ping_message:"Обновление СУЗ не подтверждено"});
}
async function saveGis(s:any,patch:Record<string,unknown>){
 await onlyPatch(s,{gis_expires_at:isEq(s.gis_expires_at)},{...patch,updated_at:new Date().toISOString()});
}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin")||"";
 if(origin&&!allowed.has(origin))return json(req,{error:"Источник запроса не разрешён."},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:headers(req)});
 if(req.method!=="POST")return json(req,{error:"Метод не разрешён."},405);
 try{
  await checkAdmin(req);
  const raw=await req.text();if(raw.length>280000)throw new TestError("Слишком большой запрос.");
  let body;try{body=JSON.parse(raw);}catch{throw new TestError("Некорректный JSON.");}
  return json(req,await handleWorkingConnection(body,{fetcher:fetch,readState,claimSuz,finishSuz,failSuz,saveGis}));
 }catch(e){return e instanceof TestError?json(req,{error:e.message},e.status):json(req,{error:"Не удалось выполнить обновление подключения."},502);}
});
