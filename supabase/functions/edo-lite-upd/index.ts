import {createClient} from "npm:@supabase/supabase-js@2";
import {DOMParser} from "npm:@xmldom/xmldom@0.9.12";
import {canonicalFilename,confirmSupply,createEdoClient,fromBase64,inspectUpd,sha256,toBase64} from "../_shared/edoLiteCore.mjs";

const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const TABLE="edo_lite_supply_upd";
const SAFE_FIELDS="id,selection_id,original_filename,filename,order_number,document_number,document_date,quantity,status,edo_id,upstream_status,last_error,created_at,checked_at";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OzonINN="7704217370";
const assert=(ok:unknown,message:string)=>{if(!ok)throw Error(message)};
const parseXml=(source:string)=>new DOMParser({onError:(level:string)=>{if(level!=="warning")throw Error("Некорректный XML");}}).parseFromString(source,"application/xml");
const safeError=(e:unknown)=>e instanceof Error&&/^ЭДО Лайт HTTP \d{3}$/.test(e.message)?e.message:"Ответ операции не подтверждён. Не повторяйте отправку вслепую.";
const now=()=>new Date().toISOString();
const requireData=(result:any,message:string)=>{if(result.error)throw Error(message);return result.data};
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"Метод не поддерживается"},405);
 try{
  const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
  const jwt=(req.headers.get("Authorization")||"").replace(/^Bearer /i,"");
  const {data:{user},error:authError}=await db.auth.getUser(jwt);
  if(authError||!user)return json({error:"Войдите в ERP"},401);
  const employee=requireData(await db.from("employees").select("app_role").eq("auth_user_id",user.id).limit(1).maybeSingle(),"Не удалось проверить права");
  if(employee?.app_role!=="admin")return json({error:"Только администратор"},403);
  const body=await req.json();const action=String(body.action||"");
  const draftEnabled=Deno.env.get("EDO_LITE_DRAFT_ENABLED")==="true";
  const sendEnabled=Deno.env.get("EDO_LITE_SEND_ENABLED")==="true"&&draftEnabled;
  // Production adapter intentionally disabled until separately configured.
  const mode="production";
  const AUTH_TABLE="edo_lite_auth_state",TRUE_BASE="https://markirovka.crpt.ru/api/v3/true-api";
  async function authState(){return requireData(await db.from(AUTH_TABLE).select("unified_token,expires_at,challenge_id,challenge_expires_at").eq("user_id",user.id).maybeSingle(),"Не удалось прочитать авторизацию ЭДО")}
  async function client(){
   const state=await authState();
   assert(state?.unified_token&&Date.parse(state.expires_at)>Date.now(),"Авторизуйтесь в ЭДО Лайт через УКЭП");
   return createEdoClient({mode,token:state.unified_token});
  }
  if(action==="auth_status"){
   const s=await authState();
   return json({authorized:!!s?.unified_token&&Date.parse(s.expires_at)>Date.now(),expiresAt:s?.expires_at||null});
  }
  if(action==="auth_challenge"){
   assert(draftEnabled,"Авторизация ЭДО ещё не активирована");
   const current=await authState();
   if(current?.unified_token&&Date.parse(current.expires_at)>Date.now())return json({authorized:true});
   const r=await fetch(TRUE_BASE+"/auth/key",{headers:{Accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(20000)});
   assert(r.ok,"Не удалось получить запрос авторизации ЭДО");
   const challenge=await r.json();
   assert(uuid.test(challenge.uuid)&&typeof challenge.data==="string"&&challenge.data.length>0&&challenge.data.length<10000,"Неполный запрос авторизации");
   requireData(await db.from(AUTH_TABLE).upsert({user_id:user.id,challenge_id:challenge.uuid,challenge_expires_at:new Date(Date.now()+5*60*1000).toISOString(),updated_at:now()}),"Не удалось сохранить запрос авторизации");
   return json({uuid:challenge.uuid,challenge:challenge.data});
  }
  if(action==="auth_signin"){
   assert(draftEnabled&&body.confirmed===true&&uuid.test(body.uuid),"Авторизация не подтверждена");
   assert(typeof body.signature==="string"&&body.signature.length<200000&&/^[A-Za-z0-9+/]+={0,2}$/.test(body.signature),"Некорректная подпись авторизации");
   const state=await authState();
   assert(state?.challenge_id===body.uuid&&Date.parse(state.challenge_expires_at)>Date.now(),"Запрос авторизации устарел");
   const claim=requireData(await db.from(AUTH_TABLE).update({challenge_id:null,challenge_expires_at:null}).eq("user_id",user.id).eq("challenge_id",body.uuid).select("user_id").maybeSingle(),"Не удалось подтвердить запрос");
   assert(claim,"Запрос уже использован");
   const r=await fetch(TRUE_BASE+"/auth/simpleSignIn",{method:"POST",headers:{Accept:"application/json","Content-Type":"application/json"},body:JSON.stringify({uuid:body.uuid,data:body.signature,unitedToken:true}),redirect:"error",signal:AbortSignal.timeout(20000)});
   assert(r.ok,"ЭДО не подтвердил авторизацию");
   const data=await r.json(),expiry=Date.parse(data.expireDate);
   assert(uuid.test(data.uuidToken)&&Number.isFinite(expiry)&&expiry>Date.now(),"ЭДО не вернул действующий единый токен");
   requireData(await db.from(AUTH_TABLE).update({unified_token:data.uuidToken,expires_at:new Date(Math.min(expiry,Date.now()+10*60*60*1000)).toISOString(),updated_at:now()}).eq("user_id",user.id),"Не удалось сохранить авторизацию ЭДО");
   return json({authorized:true});
  }
  async function publicRow(id:string){return requireData(await db.from(TABLE).select(SAFE_FIELDS).eq("id",id).single(),"Не удалось прочитать статус УПД")}
  async function change(id:string,expected:string,values:Record<string,unknown>){
   const row=requireData(await db.from(TABLE).update({...values,checked_at:now()}).eq("id",id).eq("status",expected).select("id").maybeSingle(),"Не удалось сохранить статус");
   assert(row,"Статус изменился. Обновите карточку.");
  }
  const flags={draftEnabled,sendEnabled};
  if(action==="list"){
   const rows=requireData(await db.from(TABLE).select(SAFE_FIELDS).order("created_at",{ascending:false}).limit(500),"Список УПД недоступен");
   return json({documents:rows,...flags});
  }
  if(action==="import"){
   assert(uuid.test(body.selectionId),"Не выбрана поставка");
   assert(typeof body.filename==="string"&&body.filename.length<=255&&!/[\\/\u0000-\u001f]/.test(body.filename),"Некорректное имя исходного файла");
   const bytes=fromBase64(body.xmlBase64);
   const filename=canonicalFilename(bytes,parseXml);
   const meta=await inspectUpd(bytes,filename,parseXml);
   const supply=requireData(await db.from("chz_fbo_intro_documents").select("id,status,summary,document_text").eq("id",body.selectionId).single(),"Поставка не найдена");
   const summary=supply.summary,ext=summary?.externalPvz;
   const original=typeof supply.document_text==="string"?JSON.parse(supply.document_text):supply.document_text;
   await confirmSupply(meta,{orderNumber:ext?.orderNumber,quantity:summary?.total,expectedCodes:original?.products?.map((x:any)=>x.uit_code),sellerInn:String(original?.owner_inn||""),recipientInn:OzonINN,completed:supply.status==="confirmed"&&ext?.apiState==="COMPLETED"&&ext?.verifiedItems===true});
   const existing=requireData(await db.from(TABLE).select("id,file_hash").eq("selection_id",supply.id).maybeSingle(),"Не удалось проверить повтор");
   if(existing){assert(existing.file_hash===meta.sha256,"Для поставки уже существует другой УПД. Требуется сверка.");return json({document:await publicRow(existing.id),...flags})}
   const row=requireData(await db.from(TABLE).insert({selection_id:supply.id,original_filename:body.filename,filename,xml_base64:toBase64(bytes),file_hash:meta.sha256,order_number:meta.orderNumber,document_number:meta.number,document_date:meta.date,quantity:meta.quantity,codes_hash:meta.codesHash,seller_inn:meta.sellerInn,recipient_inn:meta.recipientInn}).select("id").single(),"Не удалось сохранить УПД; проверьте, не был ли он уже добавлен");
   return json({document:await publicRow(row.id),...flags});
  }
  assert(uuid.test(body.id),"Не выбран УПД");
  const row=requireData(await db.from(TABLE).select("*").eq("id",body.id).single(),"УПД не найден");
  if(action==="get")return json({document:await publicRow(row.id),...flags});
  async function validateRemote(edo:any,expectedStatus:string){
   const bytes=await edo.content(row.edo_id);
   // No implicit rewrite: require byte-for-byte match before signing.
   const remoteHash=await sha256(bytes);
   const m=await inspectUpd(bytes,row.filename,parseXml);
   if(remoteHash!==row.file_hash||m.codesHash!==row.codes_hash||m.orderNumber!==row.order_number||m.quantity!==row.quantity){
    await change(row.id,expectedStatus,{status:"needs_review",last_error:"ЭДО вернул изменённый XML. Нужна сверка перед подписью."});return;
   }
   await change(row.id,expectedStatus,{status:"ready_to_sign",returned_xml_base64:toBase64(bytes),returned_hash:remoteHash,last_error:null,upstream_status:0});
  }
  if(action==="create_draft"){
   assert(draftEnabled,"Создание черновиков ещё не включено");
   assert(body.confirmed===true,"Подтвердите создание черновика");
   assert(row.status==="imported","Документ уже обработан или требует сверки");
   const edo=await client();
   await change(row.id,"imported",{status:"uploading",last_error:null});
   try{
    const id=await edo.createDraft({filename:row.filename,bytes:fromBase64(row.xml_base64)});
    await change(row.id,"uploading",{status:"draft_received",edo_id:id});
    row.edo_id=id;
    await validateRemote(edo,"draft_received");
   }catch(e){
    // A draft ID may already exist: never create a second request on timeout.
    const current=await publicRow(row.id);
    if(current.status==="uploading"||current.status==="draft_received")
     await change(row.id,current.status,{status:current.edo_id?"draft_received":"uncertain",last_error:safeError(e)});
   }
  }else if(action==="signing_payload"){
   assert(sendEnabled&&row.status==="ready_to_sign"&&body.confirmed===true,"Подпись недоступна");
   const edo=await client();
   const b=await edo.content(row.edo_id),hash=await sha256(b);
   assert(hash===row.returned_hash&&hash===row.file_hash,"Содержимое документа изменилось. Нужна сверка.");
   return json({xmlBase64:toBase64(b),sha256:hash,document:await publicRow(row.id),...flags});
  }else if(action==="send"){
   assert(sendEnabled&&body.confirmed===true&&row.status==="ready_to_sign"&&body.sha256===row.returned_hash,"Подпись не подтверждена");
   const edo=await client(),bytes=await edo.content(row.edo_id);
   assert(await sha256(bytes)===row.returned_hash&&row.returned_hash===row.file_hash,"Содержимое изменилось");
   await change(row.id,"ready_to_sign",{status:"sending",signing_actor:user.id,signing_requested_at:now()});
   try{
    await edo.sign(row.edo_id,body.signature,{confirmed:true,sendEnabled});
    await change(row.id,"sending",{status:"sent",last_error:null});
   }catch(e){await change(row.id,"sending",{status:"uncertain",last_error:safeError(e)})}
  }else if(action==="refresh"){
   assert(row.edo_id,"ID черновика отсутствует. Требуется сверка в ЭДО Лайт.");
   const edo=await client();
   if(row.status==="draft_received"){try{await validateRemote(edo,"draft_received")}catch(e){await change(row.id,"draft_received",{last_error:safeError(e)})}}
   else{
    assert(!["uploading","sending"].includes(row.status),"Операция в процессе");
    const result=await edo.status(row.edo_id,{recipientInn:row.recipient_inn,createdFrom:Math.floor(Date.parse(row.created_at)/1000)-86400});
    assert(result,"ЭДО не вернул статус этого документа");
    if(result.code===0&&row.status!=="ready_to_sign"){
     // Never reopen an ambiguously sent draft by status alone.
     assert(false,"ЭДО показывает черновик после предыдущей операции. Проверьте вручную.");
    }
    await change(row.id,row.status,{status:result.status,upstream_status:result.code,last_error:null});
   }
  }else return json({error:"Неизвестная операция"},400);
  return json({document:await publicRow(row.id),...flags});
 }catch(e){return json({error:e instanceof Error?e.message:"Не удалось выполнить операцию"},400)}
});
