import {createClient} from "npm:@supabase/supabase-js@2";
import {NOV,handleNov,isNovAction} from "../_shared/edoNovosibirsk.mjs";
import {acceptedPilotDiagnosis} from "../_shared/edoPilotApproval.mjs";
import {diagnoseXml} from "../_shared/edoXmlDiagnostic.mjs";
import {DOMParser} from "npm:@xmldom/xmldom@0.9.12";
import {canonicalFilename,createEdoClient,fromBase64,mapEdoStatus,sha256,toBase64} from "../_shared/edoLiteCore.mjs";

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
  const authHeader=req.headers.get("Authorization")||"";
  const jwt=authHeader.match(/^Bearer\s+(\S+)$/i)?.[1];
  if(!jwt)return json({error:"Войдите в ERP"},401);
  const {data:{user},error:authError}=await db.auth.getUser(jwt);
  if(authError||!user)return json({error:"Войдите в ERP"},401);
  const employee=requireData(await db.from("employees").select("app_role,is_active").eq("auth_user_id",user.id).maybeSingle(),"Не удалось проверить права");
  if(employee?.app_role!=="admin"||employee.is_active!==true)return json({error:"Только администратор"},403);
  const body=await req.json();const action=String(body.action||"");
  // Private, narrowly scoped pilot. These literal switches may only be changed after distinct explicit owner authorization.
  const PREPARE_SIGNING_APPROVED=true; // Owner authorized automatic non-legal routing of this exact verified draft.
  const SEND_APPROVED=true; // Owner explicitly authorized this one manual signature/send. No other documents.
  const PILOT_OWNER="0cca287c-499b-4bd9-95da-9d21dedb36c3";
  const PILOT_ID="732e8bb2-589c-42e1-955b-cd47a4e8d698";
  const PILOT_SELECTION="fab659dd-fd5f-455a-b09b-8edcce5bafc1";
  const PILOT_EDO_ID="56ad52f4-1687-480b-ad63-756353ec72b3";
  const PILOT_SOURCE_HASH="697a24642c884f511d1f8eb4414008f1a59d51585c6d22b970baec500059904c";
  const owner=user.id===PILOT_OWNER;
  const draftEnabled=owner,importEnabled=owner; // UI receives exact approved scope below; backend still checks the original XML and the owner.
  const prepareSigningEnabled=PREPARE_SIGNING_APPROVED&&owner;
  const sendEnabled=SEND_APPROVED&&prepareSigningEnabled;
  const authEnabled=owner; // Owner-authorized session renewal only; upload remains disabled.
  const read=["list","get","auth_status","refresh","diagnose_xml"];
  const allowed=read.includes(action)||(authEnabled&&["auth_challenge","auth_signin"].includes(action))||(prepareSigningEnabled&&action==="auto_prepare")||(sendEnabled&&["signing_payload","send"].includes(action));
  const novAction=isNovAction(action,body,PILOT_ID);
  if(novAction&&!owner)return json({error:"Только владелец может подготовить согласованный УПД Новосибирска"},403);
  if(!allowed&&!novAction)return json({error:"Подготовка подписи, подписание и отправка пока не разрешены. Черновик сохранён."},403);
  if(!novAction&&["refresh","diagnose_xml","auto_prepare","signing_payload","send"].includes(action)&&body.id!==PILOT_ID)return json({error:"Действие разрешено только для согласованного УПД Москвы."},403);
  // The dedicated pilot uses the production adapter; document signing and sending remain disabled.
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
   // Authorizing a session is still permitted; upload is disabled.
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
   assert(body.confirmed===true&&uuid.test(body.uuid),"Авторизация не подтверждена");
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
   const row=requireData(await db.from(TABLE).update({...values,checked_at:now()}).eq("id",id).eq("edo_id",PILOT_EDO_ID).eq("status",expected).eq("signing_actor",PILOT_OWNER).select("id").maybeSingle(),"Не удалось сохранить статус");
   assert(row,"Статус изменился. Обновите карточку.");
  }
  const flags={draftEnabled,importEnabled,prepareSigningEnabled,autoPrepareEnabled:prepareSigningEnabled,sendEnabled,authEnabled,importSelectionIds:owner?[NOV.selection]:[],draftSelectionIds:owner?[NOV.selection]:[]};
  if(novAction)return json(await handleNov({db,user,body,action,parseXml,client,publicRow,flags}));
  if(action==="list"){
   const rows=requireData(await db.from(TABLE).select(SAFE_FIELDS).order("created_at",{ascending:false}).limit(500),"Список УПД недоступен");
   // Read-only initializer hint. Clients do not know the private policy IDs. No calls or writes on list.
   const candidate=prepareSigningEnabled&&rows.some((x:any)=>x.id===PILOT_ID&&x.selection_id===PILOT_SELECTION&&x.edo_id===PILOT_EDO_ID&&x.status==="needs_review");
   let authValid=false;
   if(candidate){const state=await authState();authValid=!!state?.unified_token&&Date.parse(state.expires_at)>Date.now();}
   const documents=rows.map((x:any)=>({...x,autoPrepareEligible:authValid&&x.id===PILOT_ID&&x.selection_id===PILOT_SELECTION&&x.edo_id===PILOT_EDO_ID&&x.status==="needs_review"}));
   return json({documents,...flags});
  }
  assert(uuid.test(body.id),"Не выбран УПД");
  const row=requireData(await db.from(TABLE).select("*").eq("id",body.id).single(),"УПД не найден");
  if(action==="get")return json({document:await publicRow(row.id),...flags});
  assert(row.id===PILOT_ID&&row.selection_id===PILOT_SELECTION&&row.edo_id===PILOT_EDO_ID&&row.order_number==="2000079645617"&&row.document_number==="251226-1"&&row.quantity===42&&row.recipient_inn===OzonINN&&row.file_hash===PILOT_SOURCE_HASH,"Документ не соответствует согласованному пилоту Москвы");
  async function inspectCurrent(edo:any){
   const original=fromBase64(row.xml_base64);
   assert(await sha256(original)===PILOT_SOURCE_HASH&&canonicalFilename(original,parseXml)===row.filename,"Исходный файл ERP изменился");
   const bytes=await edo.content(PILOT_EDO_ID);
   const diagnosis=await diagnoseXml(original,bytes,parseXml);
   let remoteStatus:number|null=null,remoteStatusError:string|null=null;
   try{const st=await edo.status(PILOT_EDO_ID,{recipientInn:row.recipient_inn,createdFrom:0});remoteStatus=st?.code??null;}catch(e){remoteStatusError=e instanceof Error&&/^ЭДО Лайт HTTP \d{3}$/.test(e.message)?e.message:"Не удалось подтвердить статус";}
   return {bytes,hash:await sha256(bytes),diagnosis,remoteStatus,remoteStatusError,diagnosticApproved:acceptedPilotDiagnosis(diagnosis,remoteStatus)};
  }
  const eligible=()=>prepareSigningEnabled&&row.status==="needs_review"&&!row.returned_hash&&!row.returned_xml_base64&&!row.signing_actor&&!row.signing_requested_at;
  async function promoteVerifiedDraft(x:any){
   // Reusable pattern: verify exact remote-approved bytes/status and only then pin/CAS. This policy is scoped to the authorized pilot.
   assert(eligible()&&x.diagnosticApproved,"Черновик не соответствует согласованной сверке");
   const claim=requireData(await db.from(TABLE).update({status:"ready_to_sign",returned_xml_base64:toBase64(x.bytes),returned_hash:x.hash,upstream_status:0,last_error:null,checked_at:now()}).eq("id",PILOT_ID).eq("edo_id",PILOT_EDO_ID).eq("status","needs_review").eq("file_hash",PILOT_SOURCE_HASH).is("returned_hash",null).is("returned_xml_base64",null).is("signing_actor",null).is("signing_requested_at",null).select("id").maybeSingle(),"Не удалось закрепить проверенный черновик");
   if(!claim){
    const current=requireData(await db.from(TABLE).select("status,edo_id,returned_hash,upstream_status,signing_actor,signing_requested_at").eq("id",PILOT_ID).single(),"Не удалось проверить параллельную подготовку");
    assert(current?.status==="ready_to_sign"&&current.edo_id===PILOT_EDO_ID&&current.returned_hash===x.hash&&current.upstream_status===0&&!current.signing_actor&&!current.signing_requested_at,"Документ изменился. Подготовка не выполнена.");
   }
   return await publicRow(row.id);
  }
  // Only monotonic, confirmed remote delivery statuses after this owner's actual local send attempt.
  function canRefreshSentStatus(code:number){
   if(row.signing_actor!==PILOT_OWNER||!row.signing_requested_at||!Number.isFinite(Date.parse(row.signing_requested_at))||typeof row.returned_hash!=="string"||!/^[0-9a-f]{64}$/.test(row.returned_hash)||!row.returned_xml_base64)return false;
   const transitions:Record<string,number[]>={uncertain:[1,2,3,4],sent:[1,2,3,4],delivered_awaiting_recipient:[3,4],delivered_no_signature:[2],recipient_signed:[4]};
   return transitions[row.status]?.includes(code)===true;
  }
  if(action==="diagnose_xml"||action==="refresh"||action==="auto_prepare"){
   if(action==="auto_prepare"){
    assert(prepareSigningEnabled&&body.edoId===PILOT_EDO_ID,"Автоматическая подготовка не разрешена для этого черновика");
    if(row.status==="ready_to_sign"){
     assert(row.upstream_status===0&&typeof row.returned_hash==="string"&&/^[0-9a-f]{64}$/.test(row.returned_hash)&&row.returned_xml_base64&&!row.signing_actor&&!row.signing_requested_at&&await sha256(fromBase64(row.returned_xml_base64))===row.returned_hash,"Подготовленный документ требует сверки");
     return json({document:await publicRow(row.id),autoPrepared:true,alreadyPrepared:true,...flags});
    }
    assert(eligible(),"Черновик не готов к автоматической подготовке");
   }
   const edo=await client();
   if(!["needs_review","ready_to_sign"].includes(row.status)){
    const st=await edo.status(PILOT_EDO_ID,{recipientInn:row.recipient_inn,createdFrom:0});
    let statusUpdated=false;
    // Refresh never retries or sends. A verified upstream 1–4 can only confirm an existing local attempt.
    if(action==="refresh"&&owner&&st&&canRefreshSentStatus(st.code)&&await sha256(fromBase64(row.returned_xml_base64))===row.returned_hash){
     const next=mapEdoStatus(st.code);
     if(next!==row.status||row.upstream_status!==st.code||row.last_error){
      const claim=requireData(await db.from(TABLE).update({status:next,upstream_status:st.code,last_error:null,checked_at:now()}).eq("id",PILOT_ID).eq("edo_id",PILOT_EDO_ID).eq("status",row.status).eq("file_hash",PILOT_SOURCE_HASH).eq("returned_hash",row.returned_hash).eq("signing_actor",PILOT_OWNER).eq("signing_requested_at",row.signing_requested_at).select("id").maybeSingle(),"Не удалось сохранить подтверждённый статус");
      statusUpdated=!!claim;
     }
    }
    return json({document:await publicRow(row.id),remoteStatus:st?.code??null,statusUpdated,...flags});
   }
   const x=await inspectCurrent(edo);
   // diagnose_xml remains read-only. Normal refresh/initializer routes only after live verification.
   const autoPrepared=action!=="diagnose_xml"&&eligible()&&x.diagnosticApproved;
   const document=autoPrepared?await promoteVerifiedDraft(x):await publicRow(row.id);
   return json({document,diagnosis:x.diagnosis,remoteStatus:x.remoteStatus,remoteStatusError:x.remoteStatusError,diagnosticApproved:x.diagnosticApproved,autoPrepared,...flags});
  }
  assert(owner&&body.confirmed===true&&body.edoId===PILOT_EDO_ID&&!row.signing_actor&&!row.signing_requested_at,"Подтверждение владельца и точный черновик обязательны");
  const edo=await client();
  assert(sendEnabled&&row.status==="ready_to_sign"&&row.upstream_status===0&&typeof row.returned_hash==="string"&&/^[0-9a-f]{64}$/.test(row.returned_hash)&&row.returned_xml_base64,"Подпись и отправка не разрешены или документ ещё не подготовлен");
  assert(await sha256(fromBase64(row.returned_xml_base64))===row.returned_hash,"Закреплённый XML изменился. Нужна сверка.");
  const current=await inspectCurrent(edo);
  assert(current.diagnosticApproved&&current.hash===row.returned_hash,"Черновик изменился после подготовки. Подпись заблокирована.");
  if(action==="signing_payload")return json({document:await publicRow(row.id),xmlBase64:toBase64(current.bytes),sha256:current.hash,...flags});
  if(action==="send"){
   assert(body.sha256===row.returned_hash&&typeof body.signature==="string"&&body.signature.length>0&&body.signature.length<200000&&body.signature.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(body.signature),"Подпись или проверенная контрольная сумма не подтверждены");
   // Claim exactly once before the only legal-state-changing request. Never automatically retry.
   const claim=requireData(await db.from(TABLE).update({status:"sending",signing_actor:user.id,signing_requested_at:now(),checked_at:now(),last_error:null}).eq("id",PILOT_ID).eq("edo_id",PILOT_EDO_ID).eq("status","ready_to_sign").eq("file_hash",PILOT_SOURCE_HASH).eq("returned_hash",row.returned_hash).eq("upstream_status",0).is("signing_actor",null).is("signing_requested_at",null).select("id").maybeSingle(),"Не удалось закрепить отправку");
   assert(claim,"Отправка уже начата либо документ изменился. Повтор заблокирован.");
   try{
    await edo.sign(PILOT_EDO_ID,body.signature,{confirmed:true,sendEnabled});
    const st=await edo.status(PILOT_EDO_ID,{recipientInn:row.recipient_inn,createdFrom:0});
    if(st&&[1,2,3,4].includes(st.code))await change(row.id,"sending",{status:mapEdoStatus(st.code),upstream_status:st.code,last_error:null});
    else await change(row.id,"sending",{status:"uncertain",last_error:"Подпись передана, итоговый статус не подтверждён. Повторная отправка заблокирована."});
   }catch(e){await change(row.id,"sending",{status:"uncertain",last_error:safeError(e)});}
   return json({document:await publicRow(row.id),...flags});
  }
  return json({error:"Неизвестная операция"},400);
 }catch(e){return json({error:e instanceof Error?e.message:"Не удалось выполнить операцию"},400)}
});
