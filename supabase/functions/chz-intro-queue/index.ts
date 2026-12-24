import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2.104.0";
const uuid=(x:unknown)=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const allowed=new Set(["https://streetstream.ru","https://www.streetstream.ru"]);
const qTable="chz_intro_queue",dTable="chz_intro_queue_documents";
const docSafe="id,status,code_count,external_id,upstream_status,detail,created_at,updated_at";
const qColumns="code_id,cis,batch_id,article,gtin,status,document_id";
function json(req:Request,value:unknown,status=200){
 const origin=req.headers.get("origin")||"";
 return new Response(JSON.stringify(value),{status,headers:{...(allowed.has(origin)?{"Access-Control-Allow-Origin":origin}:{}),
  "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type",
  "Cache-Control":"no-store","Content-Type":"application/json",Vary:"Origin"}});
}
function env(){
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!anon||!service)throw Error("Нет настройки ERP.");
 return {url,anon,service};
}
async function admin(req:Request){
 const {url,anon,service}=env(),auth=req.headers.get("authorization")||"";
 if(!/^Bearer \S+$/i.test(auth))throw Error("Войдите в ERP.");
 const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data,error}=await userClient.auth.getUser();
 if(error||!uuid(data.user?.id))throw Error("Войдите в ERP.");
 const server=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const emp=await server.from("employees").select("app_role,role,is_active").eq("auth_user_id",data.user!.id).limit(2);
 if(emp.error||emp.data?.length!==1||(emp.data[0].app_role||emp.data[0].role)!=="admin"||emp.data[0].is_active===false)throw Error("Доступ только администратору.");
 return {server,actor:data.user!.id};
}
async function read(query:any){const {data,error}=await query;if(error||!Array.isArray(data))throw Error("ERP не подтвердила данные очереди.");return data;}
async function list(server:any){
 const [total,unsigned,guard]=await Promise.all([server.from(qTable).select("code_id",{count:"exact",head:true}).eq("status","queued"),server.from(qTable).select("code_id",{count:"exact",head:true}).in("status",["queued","prepared"]),server.rpc("chz_intro_queue_guard_ready",{})]);
 if(total.error||unsigned.error||guard.error||typeof guard.data!=="boolean"||!Number.isSafeInteger(total.count)||!Number.isSafeInteger(unsigned.count))throw Error("ERP не подтвердила количество очереди.");
 const [rows,documents]=await Promise.all([
   read(server.from(qTable).select("article").eq("status","queued").order("physically_confirmed_at").limit(1000)),
   read(server.from(dTable).select(docSafe).order("created_at",{ascending:false}).limit(20))
 ]);
 const groups=new Map<string,number>();
 for(const row of rows)groups.set(row.article,(groups.get(row.article)||0)+1);
 return {queued:total.count,awaitingSignature:unsigned.count,groupedCount:rows.length,groups:[...groups.entries()].map(([article,quantity])=>({article,quantity})),documents,
   writeEnabled:false,submitEnabled:false};
}

Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:json(req,{}).headers});
 if(req.method!=="POST")return json(req,{error:"Метод не поддерживается."},405);
 let context;try{context=await admin(req);}catch{return json(req,{error:"Требуется действующая администраторская сессия ERP."},403);}
 const body=await req.json().catch(()=>({}));
 if(body?.action!=="list")return json(req,{error:"Очередь пока доступна только для просмотра."},409);
 try{return json(req,await list(context.server));}catch{return json(req,{error:"ERP не подтвердила количество очереди."},503);}
});
