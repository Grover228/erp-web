import {useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import {getCryptoProCertificates,signDocumentBytesWithCryptoPro,signChallengeWithCryptoPro,type CryptoProCertificateInfo} from "../integrations/cryptoproTest";

type Upd={id:string;selection_id:string;original_filename:string;filename:string;order_number:string;document_number:string;document_date:string;quantity:number;status:string;edo_id?:string;last_error?:string};
type Reply={documents?:Upd[];document?:Upd;draftEnabled:boolean;sendEnabled:boolean;xmlBase64?:string;sha256?:string;authorized?:boolean;uuid?:string;challenge?:string};
const labels:Record<string,string>={imported:"Проверен · готов к загрузке в ЭДО",uploading:"Загружается",draft_received:"Черновик загружен · проверяем XML",ready_to_sign:"На подпись",sending:"Отправляется",sent:"Отправлен",delivered_no_signature:"Доставлен · подпись не требуется",delivered_awaiting_recipient:"Доставлен · ждёт подписи",recipient_signed:"Подписан получателем",needs_review:"Нужна сверка",uncertain:"Ответ не подтверждён"};
const btn={border:"1px solid var(--border,#cbd5e1)",padding:"8px 12px",borderRadius:9,fontWeight:700,cursor:"pointer"} as const;
async function invoke(action:string,params:Record<string,unknown>={}):Promise<Reply>{
 const {data,error}=await supabase.functions.invoke("edo-lite-upd",{body:{action,...params}});
 if(error){const r=(error as {context?:Response}).context;const info=await r?.json().catch(()=>null);throw Error(String(info?.error||error.message||"ЭДО Лайт недоступен"))}
 if(!data||data.error)throw Error(String(data?.error||"Ответ ЭДО не подтверждён"));
 return data;
}
function useUpdList(){
 const [result,setResult]=useState<Reply|null>(null),[error,setError]=useState("");
 async function reload(){try{const r=await invoke("list");if(!Array.isArray(r.documents))throw Error("Список не подтверждён");setResult(r);setError("");return r;}catch(e){setError(e instanceof Error?e.message:"ЭДО недоступен");return null}}
 useEffect(()=>{void reload();const refresh=()=>{void reload()};window.addEventListener("focus",refresh);window.addEventListener("erp:edo-upd",refresh);const timer=window.setInterval(refresh,60000);return()=>{window.removeEventListener("focus",refresh);window.removeEventListener("erp:edo-upd",refresh);window.clearInterval(timer)}},[]);
 return {result,error,reload};
}
function base64(bytes:Uint8Array){let s="";for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s)}
export function EdoUpdQueue(){
 const {result,error}=useUpdList();
 const pending=result?.documents?.filter(x=>x.status==="ready_to_sign")||[];
 return <div style={{padding:"7px 9px",display:"grid",gap:5}}>
   <small><b>УПД на подпись: {error||!result?"—":pending.length}</b></small>
   {error&&<small role="status">Статус ЭДО не подтверждён</small>}
   {pending.map(d=><a key={d.id} href={"/erp/?erp_screen=ozon&ozon_tab=fbo&erp_fbo_upd="+encodeURIComponent(d.selection_id)}>Поставка {d.order_number} · {d.quantity} шт. →</a>)}
  </div>;
}
export default function OzonFboUpdPanel({selectionId,completed}:{selectionId:string;completed:boolean}){
 const {result,error,reload}=useUpdList();
 const row=result?.documents?.find(x=>x.selection_id===selectionId);
 const [authorized,setAuthorized]=useState<boolean|null>(null);
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[confirmed,setConfirmed]=useState(false),[certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState("");
 const lock=useRef(false);
 useEffect(()=>{if(result?.draftEnabled)void invoke("auth_status").then(r=>setAuthorized(r.authorized===true)).catch(()=>setAuthorized(null))},[result?.draftEnabled]);
 async function work(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setNotice("");try{await fn();await reload();window.dispatchEvent(new Event("erp:edo-upd"))}catch(e){setNotice(e instanceof Error?e.message:"Не удалось выполнить операцию")}finally{lock.current=false;setBusy(false)}}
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
  if(!row||!confirmed||!thumb||!result?.sendEnabled)return;
  await work(async()=>{const p=await invoke("signing_payload",{id:row.id,confirmed:true});if(!p.xmlBase64||!p.sha256||p.document?.id!==row.id)throw Error("Документ не подтверждён");
    const signature=await signDocumentBytesWithCryptoPro(p.xmlBase64,thumb);
    const r=await invoke("send",{id:row.id,signature,sha256:p.sha256,confirmed:true});
    setNotice(r.document?.status==="sent"?"УПД отправлен. Ожидается подтверждение получателя.":"Проверьте обновлённый статус документа.");
    setConfirmed(false);
  });
 }
 return <div style={{borderTop:"1px solid #e2e8f0",paddingTop:8,display:"grid",gap:8,overflowWrap:"anywhere"}} aria-label="УПД ЭДО Лайт">
   <div><b>УПД · ЭДО Лайт</b> · {row?labels[row.status]||"Статус уточняется":error||!result?"Статус не подтверждён":"Документ ещё не получен"}</div>
   {error&&<small role="alert">{error}</small>}
   {result?.draftEnabled&&authorized!==true&&<><button style={btn} disabled={busy} onClick={()=>void authorize()}>Войти в ЭДО Лайт через УКЭП</button>
    {certs.length>1&&<select aria-label="Сертификат для входа в ЭДО" value={thumb} onChange={e=>setThumb(e.target.value)}><option value="">Выберите сертификат</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName}</option>)}</select>}</>}
   {notice&&<small role="status">{notice}</small>}
   {row?<><small>№ {row.document_number} от {row.document_date} · {row.quantity} шт.</small>
     {row.original_filename!==row.filename&&<small>Имя исправлено по ИдФайл исходного XML; содержимое сохранено без изменения.</small>}
     {row.last_error&&<small role="alert">{row.last_error}</small>}
     {row.status==="imported"&&<button style={btn} disabled={busy||!result?.draftEnabled||authorized!==true} onClick={()=>void work(async()=>{if(window.confirm("Загрузить проверенный УПД в ЭДО Лайт в качестве черновика?"))await invoke("create_draft",{id:row.id,confirmed:true})})}>Загрузить черновик в ЭДО</button>}
     {row.edo_id&&<button style={btn} disabled={busy} onClick={()=>void work(async()=>{await invoke("refresh",{id:row.id})})}>Проверить статус ЭДО</button>}
     {row.status==="ready_to_sign"&&<><button style={btn} disabled={busy||!result?.sendEnabled||authorized!==true} onClick={()=>void loadCerts()}>Выбрать сертификат УКЭП</button>
      {certs.length>0&&<select aria-label="Сертификат" value={thumb} onChange={e=>{setThumb(e.target.value);setConfirmed(false)}}><option value="">Выберите сертификат</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName}</option>)}</select>}
      <label><input type="checkbox" disabled={busy||!thumb||!result?.sendEnabled} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Подтверждаю подпись и отправку УПД в Ozon</label>
      <button style={btn} disabled={busy||!confirmed||!thumb||!result?.sendEnabled||authorized!==true} onClick={()=>void sign()}>Подписать и отправить</button></>}
     </>:completed&&result&&!error?<label style={{display:"grid",gap:4}}>Загрузить XML УПД из кабинета Ozon<input type="file" accept=".xml,application/xml,text/xml" disabled={busy} onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)void upload(f)}}/></label>:<small>Загрузка доступна после подтверждения приёмки поставки.</small>}
   {result&&!result.draftEnabled&&<small>Передача в ЭДО ещё не активирована.</small>}
   <button style={btn} disabled={busy} onClick={()=>void reload()}>Обновить</button>
  </div>;
}
