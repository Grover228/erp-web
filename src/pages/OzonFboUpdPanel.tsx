import {useEffect,useRef,useState} from "react";
import {isVerifiedReadyToSign,isVerifiedFinalUpd} from "./fboDocumentsStage.mjs";
import {eligibleNovTransfer,validateNovPart,combineNovParts} from "./novTransferProof.mjs";
import {edoInvokeErrorMessage} from "./edoInvokeError.mjs";
import {supabase} from "../supabase";
import {createEdoSnapshot} from "../integrations/edoBackgroundCore.mjs";
import {getCryptoProCertificates,signDocumentBytesWithCryptoPro,signChallengeWithCryptoPro,type CryptoProCertificateInfo} from "../integrations/cryptoproTest";

type Upd={id:string;selection_id:string;original_filename:string;filename:string;order_number:string;document_number:string;document_date:string;quantity:number;status:string;edo_id?:string;upstream_status?:number|null;last_error?:string;autoPrepareEligible?:boolean};
type ReviewEvidence={rowId:string;edoId:string;sourceSha256:string;returnedSha256:string;remoteStatus:number|null;approved:boolean;diagnosis:unknown};
type Reply={readOnly?:boolean;reviewEvidence?:ReviewEvidence;documents?:Upd[];document?:Upd;draftEnabled:boolean;importEnabled?:boolean;importSelectionIds?:string[];draftSelectionIds?:string[];prepareSigningEnabled?:boolean;autoPrepareEnabled?:boolean;autoPrepared?:boolean;authEnabled?:boolean;sendEnabled:boolean;diagnosticApproved?:boolean;diagnosis?:{marking?:{originalCount:number;returnedCount:number;missing:number;added:number};formattingOnlyCount?:number};remoteStatus?:number|null;remoteStatusError?:string|null;xmlBase64?:string;sha256?:string;authorized?:boolean;uuid?:string;challenge?:string};
type TransferProof={readOnly:true;documentNumber:string;orderNumber:string;total:number;checked:number;counts:{recipient:number;own:number;other:number;unknown:number};byStatus:Record<string,number>;allRecipient:boolean;complete:boolean;error:string|null;checkedAt:string};
function validateTransferProof(v:any):v is TransferProof{
 const counts=v?.counts,byStatus=v?.byStatus;
 return v?.readOnly===true&&v.documentNumber==="251226-1"&&v.orderNumber==="2000079645617"&&v.total===42&&Number.isInteger(v.checked)&&v.checked>=0&&v.checked<=42&&counts&&Object.keys(counts).length===4&&["recipient","own","other","unknown"].every(k=>Number.isInteger(counts[k])&&counts[k]>=0)&&Object.values(counts).reduce((a:number,b:any)=>a+b,0)===42&&byStatus&&Object.entries(byStatus).every(([k,n]:[string,any])=>["EMITTED","APPLIED","INTRODUCED","WRITTEN_OFF","RETIRED","DISAGGREGATION","unknown"].includes(k)&&Number.isInteger(n)&&n>=0)&&Object.values(byStatus).reduce((a:number,b:any)=>a+b,0)===42&&v.allRecipient===(counts.recipient===42&&v.checked===42)&&typeof v.complete==="boolean"&&Number.isFinite(Date.parse(v.checkedAt));
}
export const updStatusLabels:Record<string,string>={imported:"Проверен · готов к загрузке в ЭДО",uploading:"Загружается",draft_received:"Черновик загружен · проверяем XML",ready_to_sign:"На подпись",sending:"Отправляется",sent:"Отправлен",delivered_no_signature:"Доставлен · подпись не требуется",delivered_awaiting_recipient:"Доставлен · ждёт подписи",recipient_signed:"Подписан получателем",needs_review:"Нужна сверка",uncertain:"Ответ не подтверждён"};
export function describeUpdStatus(row:Upd){
 if((row.status==="ready_to_sign"&&!isVerifiedReadyToSign(row))||(["delivered_no_signature","recipient_signed"].includes(row.status)&&!isVerifiedFinalUpd(row)))return "Статус требует сверки";
 if(row.status==="needs_review"&&row.edo_id)return "Черновик создан · требуется сверка";
 return updStatusLabels[row.status]||"Статус уточняется";
}
const btn={border:"1px solid var(--border,#cbd5e1)",padding:"8px 12px",borderRadius:9,fontWeight:700,cursor:"pointer"} as const;
async function invoke(action:string,params:Record<string,unknown>={}):Promise<Reply>{
 const {data,error}=await supabase.functions.invoke("edo-lite-upd",{body:{action,...params}});
 if(error)throw Error(await edoInvokeErrorMessage(error));
 if(!data||data.error)throw Error(String(data?.error||"Ответ ЭДО не подтверждён"));
 return data;
}
// Dashboard and FBO share this feed. Server emits eligibility; never hard-code a document in UI.
const autoPreparations=new Map<string,Promise<Reply|null>>();
function automaticPreparation(row:Upd){
 if(row.autoPrepareEligible!==true||row.status!=="needs_review"||!row.edo_id)return Promise.resolve(null);
 const key=`erp:edo-auto-prepare:${row.id}:${row.edo_id}`;
 const existing=autoPreparations.get(key);if(existing)return existing;
 try{if(window.sessionStorage.getItem(key))return Promise.resolve(null);window.sessionStorage.setItem(key,"attempted")}catch{/* in-memory dedupe still applies */}
 const task=invoke("auto_prepare",{id:row.id,edoId:row.edo_id}).then(r=>{if(r.document?.status==="ready_to_sign")window.dispatchEvent(new Event("erp:edo-upd"));return r}).catch(()=>null);
 autoPreparations.set(key,task);return task;
}
const updSnapshot=createEdoSnapshot<Reply>();
supabase.auth.onAuthStateChange((event,session)=>{updSnapshot.scope(event==="SIGNED_OUT"?null:session?.user.id??null)});
async function loadOutgoing(force=false){
 const {data,error}=await supabase.auth.getSession();const owner=data.session?.user.id;
 if(error||!owner)return null;
 updSnapshot.scope(owner);
 return updSnapshot.read(async()=>{
  const r=await invoke("list");if(!Array.isArray(r.documents))throw Error("Список не подтверждён");
  if(r.autoPrepareEnabled===true){
   const initialized=await Promise.all(r.documents.filter(x=>x.autoPrepareEligible===true).map(automaticPreparation));
   const updates=new Map(initialized.filter(x=>x?.document).map(x=>[x!.document!.id,x!.document!]));
   if(updates.size)return {...r,documents:r.documents.map(x=>updates.get(x.id)||x)};
  }
  return r;
 },{force});
}
export function useUpdList(enabled=true,loadOnEntry=true){
 const [snapshot,setSnapshot]=useState(updSnapshot.get);
 useEffect(()=>{if(!enabled)return;const unsubscribe=updSnapshot.subscribe(setSnapshot);if(loadOnEntry)void loadOutgoing();return unsubscribe},[enabled,loadOnEntry]);
 const reload=()=>enabled?loadOutgoing(true):Promise.resolve(null);
 return {result:enabled?snapshot.result:null,error:enabled?snapshot.error:"",checkedAt:enabled?snapshot.checkedAt:null,reload};
}

function base64(bytes:Uint8Array){let s="";for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s)}
export function EdoUpdQueue(){
 const {result,error}=useUpdList();
 const pending=error?[]:result?.documents?.filter(isVerifiedReadyToSign)||[];
 return <div style={{padding:"7px 9px",display:"grid",gap:5}}>
   <small><b>УПД на подпись: {error||!result?"—":pending.length}</b></small>
   {error&&<small role="status">Статус ЭДО не подтверждён</small>}
   {pending.map(d=><a key={d.id} href={"/erp/?erp_screen=ozon&ozon_tab=fbo&erp_fbo_upd="+encodeURIComponent(d.selection_id)}>Поставка {d.order_number} · {d.quantity} шт. →</a>)}
  </div>;
}
export default function OzonFboUpdPanel({selectionId,completed,feed}:{selectionId:string;completed:boolean;feed:ReturnType<typeof useUpdList>}){
 const {result,error,reload}=feed;
 const row=result?.documents?.find(x=>x.selection_id===selectionId);
 const importAllowed=result?.importEnabled===true&&Array.isArray(result.importSelectionIds)&&result.importSelectionIds.includes(selectionId);
 const draftAllowed=result?.draftEnabled===true&&Array.isArray(result.draftSelectionIds)&&result.draftSelectionIds.includes(selectionId);
 const [authorized,setAuthorized]=useState<boolean|null>(null);
 const [diagnostic,setDiagnostic]=useState<Reply|null>(null);
 const [reviewEvidence,setReviewEvidence]=useState<ReviewEvidence|null>(null);
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[confirmed,setConfirmed]=useState(false),[certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState("");
 const lock=useRef(false);
 const [transferProof,setTransferProof]=useState<TransferProof|null>(null),[transferError,setTransferError]=useState("");
 const transferGeneration=useRef(0);
 const [novTransfer,setNovTransfer]=useState<any>(null),[novProgress,setNovProgress]=useState(""),[novTransferError,setNovTransferError]=useState("");
 const novEligible=eligibleNovTransfer(row);
 function downloadNovReport(){if(!novTransfer)return;const file=new Blob([JSON.stringify(novTransfer,null,2)],{type:"application/json"}),url=URL.createObjectURL(file);const a=document.createElement("a");a.href=url;a.download="UPD-311226-1-ownership-"+novTransfer.runId+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
 async function verifyNovTransfer(){
  if(!novEligible||lock.current)return;const generation=++transferGeneration.current;lock.current=true;setBusy(true);setNovTransfer(null);setNovTransferError("");setNovProgress("Проверяю первую группу 42 КИЗ…");
  const runId=crypto.randomUUID(),parts:any[]=[];let problem:string|null=null;
  try{
   for(const part of [0,1]){
    if(generation!==transferGeneration.current)return;
    if(part===1)setNovProgress("Проверяю вторую группу 42 КИЗ…");
    const {data,error}=await supabase.functions.invoke("chz-moscow-upd-transfer-proof",{body:{action:"verify_transfer_novosibirsk",runId,part}});
    if(error||!validateNovPart(data,runId,part)){problem="Ответ ГИС МТ не подтверждён, проверьте авторизацию и повторите проверку позже.";break}
    parts.push(data);
   }
   const proof=await combineNovParts(parts,runId,problem);
   if(generation===transferGeneration.current){setNovTransfer(proof);if(problem)setNovTransferError(problem)}
  }catch(e){if(generation===transferGeneration.current)setNovTransferError(e instanceof Error?e.message:"Не удалось подтвердить проверку")}
  finally{lock.current=false;if(generation===transferGeneration.current){setBusy(false);setNovProgress("")}}
 }

 const reviewEligible=selectionId==="baa2830c-6eee-4c25-a6f0-4fadcd4ade6e"&&row?.id==="14f5da43-9f4f-4875-b4f4-aba621424bfa"&&row.edo_id==="cf2b05e3-6509-48fa-a7d3-41a57820e7f8"&&row.status==="needs_review"&&row.upstream_status===0&&authorized===true;
 async function reviewEvidenceOnly(){if(!reviewEligible||!row||lock.current)return;lock.current=true;setBusy(true);setReviewEvidence(null);setNotice("");try{
  const r=await invoke("diagnose_xml",{id:row.id,edoId:row.edo_id,reviewEvidence:true}),e=r.reviewEvidence;
  if(r.readOnly!==true||!e||e.rowId!==row.id||e.edoId!==row.edo_id||!(/^[a-f0-9]{64}$/).test(e.sourceSha256)||!(/^[a-f0-9]{64}$/).test(e.returnedSha256)||typeof e.approved!=="boolean"||!e.diagnosis)throw Error("Диагностика не подтверждена");
  setReviewEvidence(e);
 }catch(e){setNotice(e instanceof Error?e.message:"Диагностика не подтверждена")}finally{lock.current=false;setBusy(false)}}
 const transferEligible=result?.authEnabled===true&&row?.order_number==="2000079645617"&&row?.document_number==="251226-1"&&row?.quantity===42&&!!row.edo_id&&["sent","delivered_awaiting_recipient","delivered_no_signature","recipient_signed"].includes(row.status);
 async function verifyTransfer(){if(!transferEligible||lock.current)return;const generation=++transferGeneration.current;lock.current=true;setBusy(true);setTransferProof(null);setTransferError("");try{const {data,error}=await supabase.functions.invoke("chz-moscow-upd-transfer-proof",{body:{action:"verify_transfer"}});if(error||!validateTransferProof(data))throw Error("Не удалось подтвердить владельца кодов в ГИС МТ. Кодам не присваивался новый статус.");if(generation===transferGeneration.current)setTransferProof(data)}catch(e){if(generation===transferGeneration.current)setTransferError(e instanceof Error?e.message:"Проверка не подтверждена")}finally{lock.current=false;setBusy(false)}}
 useEffect(()=>{setDiagnostic(null);setReviewEvidence(null);setNotice("");setConfirmed(false);setTransferProof(null);setTransferError("");setNovTransfer(null);setNovTransferError("");setNovProgress("");transferGeneration.current++;},[selectionId]);
 useEffect(()=>{if(row?.id||result?.authEnabled||result?.draftEnabled)void invoke("auth_status").then(r=>setAuthorized(r.authorized===true)).catch(()=>setAuthorized(null))},[row?.id,result?.authEnabled,result?.draftEnabled]);
 async function refreshDraft(){await work(async()=>{if(!row?.edo_id)return;setDiagnostic(null);const r=await invoke("refresh",{id:row.id});setDiagnostic(r);setNotice(r.autoPrepared===true?"Сверка пройдена. УПД автоматически перемещён в «На подпись». Отправки не было.":r.diagnosticApproved===true?"Сверка пройдена. Черновик остаётся неподписанным.":r.remoteStatus===0?"Черновик найден. Проверьте результаты сверки.":"Статус ЭДО получен; проверьте результаты.")})}

 async function work(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setNotice("");try{await fn();await reload()}catch(e){setNotice(e instanceof Error?e.message:"Не удалось выполнить операцию")}finally{lock.current=false;setBusy(false)}}
 async function upload(file:File){await work(async()=>{if(file.size>2*1024*1024)throw Error("XML больше 2 МБ");const r=await invoke("import",{selectionId,filename:file.name,xmlBase64:base64(new Uint8Array(await file.arrayBuffer()))});setNotice(r.document?"УПД проверен и сохранён":"Сохранение не подтверждено")})}
 async function loadCerts(){await work(async()=>{const now=Date.now(),valid=(await getCryptoProCertificates()).filter(c=>c.hasPrivateKey&&Date.parse(c.validFrom)<=now&&Date.parse(c.validTo)>now);setCerts(valid);setThumb(valid.length===1?valid[0].thumbprint:"");if(!valid.length)throw Error("Нет действующего сертификата УКЭП")})}
 async function authorize(){
  await work(async()=>{
   let chosen=thumb;
   if(!chosen){const now=Date.now(),valid=(await getCryptoProCertificates()).filter(c=>c.hasPrivateKey&&Date.parse(c.validFrom)<=now&&Date.parse(c.validTo)>now);setCerts(valid);if(valid.length!==1){setNotice("Выберите сертификат для входа в ЭДО.");return}chosen=valid[0].thumbprint;setThumb(chosen)}
   const r=await invoke("auth_challenge");if(r.authorized){setAuthorized(true);return}
   if(!r.challenge||!r.uuid)throw Error("Не получен запрос авторизации");
   const signature=await signChallengeWithCryptoPro(r.challenge,chosen,false);
   const reply=await invoke("auth_signin",{uuid:r.uuid,signature,confirmed:true});
   setAuthorized(reply.authorized===true);setNotice(reply.authorized?"Авторизация ЭДО подтверждена":"Авторизация не подтверждена");
  });
 }
 async function sign(){
  if(!row?.edo_id||!isVerifiedReadyToSign(row)||error||!confirmed||!thumb||!result?.sendEnabled||authorized!==true)return;
  await work(async()=>{if(!window.confirm("Подписать эту версию УПД своей УКЭП и отправить получателю Ozon?"))return;const p=await invoke("signing_payload",{id:row.id,edoId:row.edo_id,confirmed:true});if(!p.xmlBase64||!p.sha256||p.document?.id!==row.id||p.document?.edo_id!==row.edo_id)throw Error("Документ не подтверждён");
    const signature=await signDocumentBytesWithCryptoPro(p.xmlBase64,thumb);
    const r=await invoke("send",{id:row.id,edoId:row.edo_id,signature,sha256:p.sha256,confirmed:true});
    setNotice(r.document?.status==="sent"?"УПД отправлен. Ожидается подтверждение получателя.":"Проверьте обновлённый статус документа.");
    setConfirmed(false);
  });
 }
 return <div style={{borderTop:"1px solid #e2e8f0",paddingTop:8,display:"grid",gap:8,overflowWrap:"anywhere"}} aria-label="УПД ЭДО Лайт">
   <div><b>УПД · ЭДО Лайт</b> · {row?describeUpdStatus(row):error||!result?"Статус не подтверждён":"Документ ещё не получен"}</div>
   {error&&<small role="alert">{error}</small>}
   {(result?.authEnabled||result?.draftEnabled)&&authorized!==true&&<><button style={btn} disabled={busy} onClick={()=>void authorize()}>Войти в ЭДО Лайт через УКЭП</button>
    {certs.length>1&&<select aria-label="Сертификат для входа в ЭДО" value={thumb} onChange={e=>setThumb(e.target.value)}><option value="">Выберите сертификат</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName}</option>)}</select>}</>}
   {notice&&<small role="status">{notice}</small>}
   {row?<><small>№ {row.document_number} от {row.document_date} · {row.quantity} шт.</small>
     {row.original_filename!==row.filename&&<small>Имя исправлено по ИдФайл исходного XML; содержимое сохранено без изменения.</small>}
     {row.last_error&&diagnostic?.diagnosticApproved!==true&&<small role="alert">{row.last_error}</small>}
     {row.edo_id&&<div style={{border:"1px solid var(--border,#cbd5e1)",borderRadius:10,padding:10,display:"grid",gap:6}}>
       <b>{diagnostic?.diagnosticApproved===true?"Черновик проверен":"Черновик в ЭДО Лайт"}</b>
       <small>{diagnostic?.remoteStatus===0?"Статус ЭДО: черновик, не подписан":"Статус ЭДО проверяется по кнопке ниже"}</small>
       {diagnostic?.diagnosis?.marking&&<small>Маркировка: {diagnostic.diagnosis.marking.returnedCount} из {diagnostic.diagnosis.marking.originalCount} кодов · отсутствует {diagnostic.diagnosis.marking.missing} · добавлено {diagnostic.diagnosis.marking.added}</small>}
       {diagnostic?.diagnosticApproved===true&&<><small>Документ и товары совпадают. Пробелы: {diagnostic.diagnosis?.formattingOnlyCount??0}{["2000079645617","2000079657570"].includes(row.order_number)?"; способ подтверждения полномочий исправлен на данные УКЭП.":"."}</small><small>Подпись и отправка не выполнены.</small></>}
       {diagnostic?.remoteStatusError&&<small role="alert">{diagnostic.remoteStatusError}</small>}
       {diagnostic?.diagnosis&&diagnostic.diagnosticApproved!==true&&<small role="alert">Изменения требуют повторной проверки.</small>}
       {row.status==="needs_review"&&<small>{result?.autoPrepareEnabled&&row.autoPrepareEligible?"После подтверждённой сверки УПД автоматически попадёт в «На подпись».":"Для автоматического переноса требуется подтверждённая сверка черновика."}</small>}
       {row.status==="ready_to_sign"&&<small>УПД автоматически размещён в «На подпись». Документ не подписан и не отправлен.</small>}
       {!result?.sendEnabled&&<small>Подписание и отправка пока отключены.</small>}
      </div>}
     {row.status==="imported"&&<button style={btn} disabled={busy||!draftAllowed||authorized!==true} onClick={()=>void work(async()=>{if(window.confirm("Загрузить проверенный УПД в ЭДО Лайт в качестве черновика?"))await invoke("create_draft",{id:row.id,confirmed:true})})}>Загрузить черновик в ЭДО</button>}
     {row.edo_id&&<button style={btn} disabled={busy} onClick={()=>void refreshDraft()}>Проверить черновик в ЭДО</button>}
     {reviewEligible&&<button style={btn} disabled={busy} onClick={()=>void reviewEvidenceOnly()}>Показать диагностику XML (только чтение)</button>}
     {reviewEligible&&reviewEvidence&&<label style={{display:"grid",gap:6}}>Диагностика полей и контрольные суммы (без содержимого XML)
       <textarea aria-label="Диагностика XML" readOnly style={{width:"100%",minHeight:260,fontFamily:"monospace",fontSize:12,boxSizing:"border-box"}} value={JSON.stringify(reviewEvidence,null,2)}/>
     </label>}

     {novEligible&&<><button style={btn} disabled={busy} onClick={()=>void verifyNovTransfer()}>Проверить передачу 84 КИЗ в ГИС МТ</button>
      {novProgress&&<small role="status">{novProgress}</small>}
      {novTransferError&&<small role="alert">{novTransferError}</small>}
      {novTransfer&&<div role="status" style={{border:"1px solid #cbd5e1",borderRadius:10,padding:10,display:"grid",gap:6}}>
       <b>{novTransfer.allRecipient?"ГИС МТ: все 84 кода у получателя Ozon":"ГИС МТ: переход всех 84 кодов не подтверждён"}</b>
       <small>У Ozon: {novTransfer.counts.recipient} · у нас: {novTransfer.counts.own} · другой владелец: {novTransfer.counts.other} · не подтверждено: {novTransfer.counts.unknown}</small>
       <small>Ответы {novTransfer.checked} из 84 · {novTransfer.checkedAt?new Date(novTransfer.checkedAt).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"}):"время не подтверждено"} МСК</small>
       <small>{novTransfer.complete?"Все текущие владельцы установлены":"Частичная проверка; неизвестные коды не считаются переданными."}</small>
       {novTransfer.parts.map((part:any)=><small key={part.part}>Группа {part.part+1}: Ozon {part.counts.recipient}, у нас {part.counts.own}, другой {part.counts.other}, неизвестно {part.counts.unknown}</small>)}
       <small>Статусы: {Object.entries(novTransfer.byStatus).map(([k,v])=>k+": "+v).join(" · ")}</small>
       <small>Текущий владелец по ГИС МТ, не история операции. Статус ЭДО сам по себе не доказывает передачу. Данные КИЗ не изменены.</small>
       <button style={btn} type="button" onClick={downloadNovReport}>Скачать отчёт проверки (JSON)</button>
       <details><summary>Доказательство для сверки</summary><textarea readOnly aria-label="Отчёт передачи 84 КИЗ" style={{width:"100%",minHeight:220,boxSizing:"border-box",fontFamily:"monospace",fontSize:12}} value={JSON.stringify(novTransfer,null,2)}/></details>
      </div>}</>}
     {transferEligible&&<><button style={btn} disabled={busy} onClick={()=>void verifyTransfer()}>Проверить передачу 42 КИЗ в ГИС МТ</button>
      {transferError&&<small role="alert">{transferError}</small>}
      {transferProof&&<div role="status" style={{border:"1px solid var(--border,#cbd5e1)",borderRadius:9,padding:8,display:"grid",gap:5}}><b>{transferProof.allRecipient?"ГИС МТ: все 42 кода у получателя Ozon":"ГИС МТ: переход всех 42 кодов не подтверждён"}</b><small>У Ozon: {transferProof.counts.recipient} · у нас: {transferProof.counts.own} · другой владелец: {transferProof.counts.other} · не подтверждено: {transferProof.counts.unknown}</small><small>Ответы: {transferProof.checked} из 42 · {new Date(transferProof.checkedAt).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} МСК</small><small>Статусы: {Object.entries(transferProof.byStatus).map(([key,count])=>key+": "+count).join(" · ")}</small><small>Проверен текущий владелец кодов, не история перехода. Данные не изменены.</small></div>}</>}
     {isVerifiedReadyToSign(row)&&<><button style={btn} disabled={busy||!result?.sendEnabled||authorized!==true} onClick={()=>void loadCerts()}>Выбрать сертификат УКЭП</button>
      {certs.length>0&&<select aria-label="Сертификат" value={thumb} onChange={e=>{setThumb(e.target.value);setConfirmed(false)}}><option value="">Выберите сертификат</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName}</option>)}</select>}
      <label><input type="checkbox" disabled={busy||!thumb||!result?.sendEnabled} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Подтверждаю подпись и отправку УПД в Ozon</label>
      <button style={btn} disabled={busy||!confirmed||!thumb||!result?.sendEnabled||authorized!==true} onClick={()=>void sign()}>Подписать и отправить</button></>}
     </>:completed&&result&&!error?<label style={{display:"grid",gap:4}}>Загрузить XML УПД из кабинета Ozon<input type="file" accept=".xml,application/xml,text/xml" disabled={busy||!importAllowed} onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)void upload(f)}}/></label>:<small>Загрузка доступна после подтверждения приёмки поставки.</small>}
   {row&&!row.edo_id&&result&&!draftAllowed&&<small>Создание новых черновиков отключено.</small>}
   {!row&&completed&&result&&!importAllowed&&<small>Загрузка новых УПД пока отключена.</small>}
   <button style={btn} disabled={busy} onClick={()=>void reload()}>Обновить</button>
  </div>;
}
