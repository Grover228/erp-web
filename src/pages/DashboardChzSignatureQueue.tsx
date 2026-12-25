import EdoBatchSigning from './EdoBatchSigning';
import DashboardEdoUpdQueue from "./DashboardEdoUpdQueue";
import type {SignaturePriorityFeed} from "./useSignaturePriority";
import {signatureUpdText} from "./signaturePriority.mjs";
import "./signature-priority.css";
import {useEffect,useId,useRef,useState} from "react";
import {useTaskDisclosure} from "./useTaskDisclosure";
import {Html5Qrcode,Html5QrcodeSupportedFormats} from "html5-qrcode";
import {supabase} from "../supabase";
import {getCryptoProCertificates,signChallengeWithCryptoPro,type CryptoProCertificateInfo} from "../integrations/cryptoproTest";

type Document={id:string;status:string;code_count:number;external_id?:string;upstream_status?:string;detail?:string;created_at:string};
type Queue={queued:number;awaitingSignature:number;documents:Document[];writeEnabled:boolean;submitEnabled:boolean};
type Reply={queued?:number;awaitingSignature?:number;documents?:Document[];writeEnabled?:boolean;submitEnabled?:boolean;inserted?:number;existing?:number;alreadyIntroduced?:number;document?:Document|null;documentText?:string;codeCount?:number};
const btn={padding:"8px 12px",borderRadius:9,background:"#fff",border:"1px solid #cbd5e1",fontWeight:700,color:"#0f172a"};
const primary={...btn,background:"#005bff",color:"#fff",borderColor:"#005bff"};
const states:Record<string,string>={prepared:"На подпись",submitting:"Отправляется — не повторять",submitted:"Проверяется Честным ЗНАКом",confirmed:"В обороте",rejected:"Требуется сверка",uncertain:"Ответ не подтверждён",cancelled:"Возвращён в очередь"};
export async function invokeChzIntroQueue(action:string,body:Record<string,unknown>={}):Promise<Reply>{
 const {data,error}=await supabase.functions.invoke("chz-intro-queue",{body:{...body,action}});
 if(error){
  const response=(error as {context?:Response}).context;
  const info=response&&typeof response.json==="function"?await response.json().catch(()=>null):null;
  throw Error(String(info?.error||error.message||"Очередь недоступна."));
 }
 if(!data||data.error)throw Error(String(data?.error||"Очередь не подтвердилась."));
 return data;
}
function QueueCamera({mode,onCode,onError}:{mode:"single"|"batch";onCode:(text:string)=>void;onError:(text:string)=>void}){
 const id="intro-queue-"+useId().replace(/[^a-zA-Z0-9_-]/g,"");
 const cRef=useRef(onCode),eRef=useRef(onError);cRef.current=onCode;eRef.current=onError;
 useEffect(()=>{
  let cancelled=false,found=false;
  const scanner=new Html5Qrcode(id,{formatsToSupport:[mode==="single"?Html5QrcodeSupportedFormats.DATA_MATRIX:Html5QrcodeSupportedFormats.QR_CODE],verbose:false});
  const p=scanner.start({facingMode:"environment"},{fps:8,qrbox:{width:220,height:220}},text=>{if(!cancelled&&!found){found=true;cRef.current(text);}},()=>{}).catch(()=>{if(!cancelled)eRef.current("Камера не открылась.");});
  return ()=>{cancelled=true;void p.then(async()=>{try{if(scanner.isScanning)await scanner.stop();}catch{}try{scanner.clear();}catch{}})};
 },[id,mode]);
 return <div id={id} style={{width:"100%",maxWidth:350,margin:"0 auto",borderRadius:10,overflow:"hidden",background:"#0f172a"}}/>;
}
export default function DashboardChzSignatureQueue({priority,openRequest,onOpenIncomingEdo}:{priority:SignaturePriorityFeed;openRequest:number;onOpenIncomingEdo?:()=>void}){
 const data=priority.chz.data,[busy,setBusy]=useState(false),[operationFailed,setFailed]=useState(""),[notice,setNotice]=useState("");
 const failed=priority.chz.error||operationFailed;
 const {open,toggle}=useTaskDisclosure(priority.summary.important,typeof window!=="undefined"&&new URLSearchParams(window.location.search).get("erp_sign_queue")==="1");
 const lastRequest=useRef(0);
 useEffect(()=>{if(openRequest<=lastRequest.current)return;lastRequest.current=openRequest;if(!open)toggle();requestAnimationFrame(()=>document.getElementById("erp-signature-queue")?.scrollIntoView({block:"start"}));},[openRequest,open,toggle]);
 const [mode,setMode]=useState<"single"|"batch">("single"),[code,setCode]=useState(""),[physical,setPhysical]=useState(false),[camera,setCamera]=useState(false);
 const [certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState(""),[signDoc,setSignDoc]=useState(""),[signConfirmed,setSignConfirmed]=useState(false);
 const lock=useRef(false),mounted=useRef(true);
 async function list(){if(!await priority.chz.reload())throw Error("Счётчик очереди не подтверждён.");}
 async function work(fn:()=>Promise<void>){
  if(lock.current)return;lock.current=true;setBusy(true);setFailed("");
  try{await fn();}catch(e){if(mounted.current)setFailed(e instanceof Error?e.message:"Не удалось проверить очередь.");}finally{lock.current=false;if(mounted.current)setBusy(false);}
 }
 useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
 async function add(){
  if(!code||!physical||!data?.writeEnabled)return;
  await work(async()=>{
   const r=await invokeChzIntroQueue(mode==="single"?"enqueue_single":"enqueue_batch",{code,physicalConfirmed:true,source:"single_scan"});
   setNotice("Добавлено: "+(r.inserted??0)+"; уже в очереди: "+(r.existing??0)+"; уже в обороте: "+(r.alreadyIntroduced??0)+".");
   setCode("");setPhysical(false);await list();
  });
 }
 async function prepare(){
  if(!data?.writeEnabled||!data.queued)return;
  await work(async()=>{
   const r=await invokeChzIntroQueue("prepare");
   setNotice(r.document?"Подготовлен документ на "+r.document.code_count+" кодов; не подписан.":"Все проверенные коды уже в обороте.");
   await list();
  });
 }
 async function sign(row:Document){
  if(!data?.submitEnabled||signDoc!==row.id||!signConfirmed)return;
  await work(async()=>{
   let choices=certs;if(!choices.length){
     const now=Date.now();choices=(await getCryptoProCertificates()).filter(c=>c.hasPrivateKey&&Date.parse(c.validFrom)<=now&&Date.parse(c.validTo)>now);setCerts(choices);
   }
   if(!choices.length)throw Error("На ноутбуке не найден действующий сертификат УКЭП.");
   const cert=choices.find(c=>c.thumbprint===thumb)||(choices.length===1?choices[0]:null);
   if(!cert){setNotice("Выберите сертификат и подтвердите подпись.");return;}
   const p=await invokeChzIntroQueue("signing_payload",{id:row.id,physicalConfirmed:true});
   if(!p.documentText||p.codeCount!==row.code_count)throw Error("Состав документа изменился.");
   // Existing CryptoPro/Rutoken detached signature flow; explicit user click only.
   const signature=await signChallengeWithCryptoPro(p.documentText,cert.thumbprint,true);
   try{
     const result=await invokeChzIntroQueue("submit",{id:row.id,documentText:p.documentText,signature,physicalConfirmed:true});
     if(result.document?.status==="submitted")setNotice("Документ передан на проверку Честного ЗНАКА. Дождитесь подтверждения.");
     else setNotice("Ответ не подтверждён. Не повторяйте документ; проверьте журнал.");
   }finally{setSignDoc("");setSignConfirmed(false);await list();}
  });
 }
 const [batchEdoOpen,setBatchEdoOpen]=useState(false);
 const incomingReady=priority.incoming.data?.signable??[];
 return <section id="erp-signature-queue" className="production-fbs-tasks" aria-label="На подпись" style={{display:"grid",gap:open?9:0,padding:open?undefined:0}}>
  <button type="button" className="signature-priority-header" data-important={priority.summary.important} aria-expanded={open} onClick={()=>{toggle();if(!open&&!lock.current)void work(list);}} style={{...btn,display:"flex",justifyContent:"space-between",alignItems:"center",width:"100%",textAlign:"left",flexWrap:"wrap",gap:8,background:"#fff",borderColor:"#cbd5e1",color:"#0f172a"}}>
   <span className="signature-priority-count"><b>На подпись: {priority.summary.codes===null?"—":priority.summary.codes+" кодов"}</b><small>Исходящие УПД: {signatureUpdText(priority.summary)} док.</small><small>Входящие ЭДО: {priority.summary.incomingCount??"—"}</small>{priority.summary.important&&<span className="signature-priority-marker">Важно</span>}</span><span>{open?"⌃":"Открыть документы ›"}</span>{priority.summary.unknown&&<small>Часть статусов не подтверждена</small>}
  </button>
  <DashboardEdoUpdQueue feed={priority.edo}/>
  {onOpenIncomingEdo&&(priority.summary.incomingCount!==0||open)&&<div className="dashboard-edo-upd" aria-label="Входящие ЭДО"><div className="dashboard-edo-upd-outcome"><b>Входящие ЭДО: {priority.summary.incomingCount??"—"} требуют внимания</b><button type="button" onClick={onOpenIncomingEdo}>Открыть ЭДО →</button>{incomingReady.length>0&&<button type="button" className="edo-archive__primary" onClick={()=>setBatchEdoOpen(true)}>Подписать ({incomingReady.length})</button>}</div>{priority.summary.incomingCount!==null&&<small>Сверено с учётом: {priority.summary.incomingReconciled??0} · Нужно разобрать: {priority.summary.incomingReview??0}</small>}{priority.summary.incomingUnknown&&<small>Часть статусов или сверка не подтверждены; это не разрешение на подпись.</small>}</div>}
  {batchEdoOpen&&<EdoBatchSigning candidates={incomingReady} initialSelected={incomingReady.map(c=>c.documentKey)} onClose={()=>{setBatchEdoOpen(false);void priority.incoming.reload()}}/>}
  {open&&<div style={{display:"grid",gap:9,background:"#fff",padding:12,border:"1px solid #e2e8f0",borderRadius:10}}>
   {busy&&<small role="status">Проверяю…</small>}{failed&&<small role="alert" style={{color:"#9a3412"}}>Не подтверждено: {failed}</small>}{notice&&<small role="status">{notice}</small>}
   <button type="button" style={btn} disabled={busy} onClick={()=>void work(list)}>Обновить</button>
   {data&&<>
    <small>Очередь только из физически проверенных маркированных изделий для продажи. Товар на полке автоматически не добавляется. Ввод в оборот подтверждаем до предложения покупателю.</small>
    {!data.writeEnabled&&<small>Пилот очереди ещё не включён. Никакие документы не изменяются.</small>}
    <details><summary>Добавить проверенное изделие или пачку до продажи</summary>
      <div style={{display:"grid",gap:8,marginTop:8}}>
       <div style={{display:"flex",gap:6}}><button style={mode==="single"?primary:btn} disabled={busy} onClick={()=>{setMode("single");setCode("");setPhysical(false);setCamera(false);}}>КИЗ изделия</button><button style={mode==="batch"?primary:btn} disabled={busy} onClick={()=>{setMode("batch");setCode("");setPhysical(false);setCamera(false);}}>QR готовой пачки</button></div>
       <button style={btn} disabled={busy||!data.writeEnabled} onClick={()=>setCamera(x=>!x)}>{camera?"Закрыть камеру":"Сканировать"}</button>
       {camera&&<QueueCamera mode={mode} onCode={value=>{setCamera(false);setCode(value);setPhysical(false);}} onError={message=>{setCamera(false);setFailed(message);}}/>}
       <input type={mode==="single"?"password":"text"} value={code} autoComplete="off" spellCheck={false} aria-label={mode==="single"?"КИЗ":"QR пачки"} placeholder={mode==="single"?"Полный Data Matrix":"PK-…"} onChange={e=>{setCode(e.target.value);setPhysical(false);}} disabled={busy||!data.writeEnabled} style={{...btn,width:"100%",boxSizing:"border-box"}}/>
       <label><input type="checkbox" checked={physical} disabled={busy||!code||!data.writeEnabled} onChange={e=>setPhysical(e.target.checked)}/> {mode==="batch"?"Пачка готова, все изделия в наличии, все КИЗ нанесены физически; проверил состав.":"Изделие в наличии, КИЗ физически нанесён."}</label>
       <button style={btn} disabled={busy||!data.writeEnabled||!code||!physical} onClick={()=>void add()}>Проверить и добавить на подпись</button>
      </div>
    </details>
    <button style={primary} disabled={busy||!data.writeEnabled||!data.queued} onClick={()=>void prepare()}>Сформировать документ · {Math.min(data.queued,1000)} шт.</button>
    {!data.submitEnabled&&<small>Отправка с Рутокеном ещё не включена.</small>}
    {data.documents.map(row=><div key={row.id} style={{display:"grid",gap:7,padding:9,border:"1px solid #e2e8f0",borderRadius:8}}>
      <b>{row.code_count} шт. · {states[row.status]||row.status}</b>
      <small>{new Date(row.created_at).toLocaleString("ru-RU")}{row.external_id?" · ЧЗ: "+row.external_id:""}</small>
      {row.detail&&<small>{row.detail}</small>}
      {row.status==="prepared"&&<>
       <button style={btn} disabled={busy||!data.writeEnabled} onClick={()=>{if(window.confirm("Вернуть неподписанный черновик в очередь?"))void work(async()=>{await invokeChzIntroQueue("cancel_prepared",{id:row.id,confirmed:true});if(signDoc===row.id){setSignDoc("");setSignConfirmed(false);}await list();});}}>Вернуть неподписанный черновик в очередь</button>
       <button style={btn} disabled={busy||!data.submitEnabled} onClick={()=>{setSignDoc(row.id);setSignConfirmed(false);setThumb("");}}>Подпись Рутокеном</button>
       {signDoc===row.id&&<>
        {certs.length>1&&<select style={btn} value={thumb} onChange={e=>setThumb(e.target.value)}><option value="">Выберите УКЭП</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName||c.thumbprint}</option>)}</select>}
        <label><input type="checkbox" checked={signConfirmed} onChange={e=>setSignConfirmed(e.target.checked)}/> Подтверждаю нанесение всех {row.code_count} КИЗ и отправку документа на ввод в оборот.</label>
        <button style={primary} disabled={busy||!data.submitEnabled||!signConfirmed} onClick={()=>void sign(row)}>Подписать и отправить {row.code_count} шт.</button>
       </>}
      </>}
      {row.status==="submitted"&&<button type="button" style={btn} disabled={busy||!data.writeEnabled} onClick={()=>void work(async()=>{await invokeChzIntroQueue("refresh",{id:row.id});await list();})}>Проверить статус ЧЗ</button>}
      {["submitting","uncertain","rejected"].includes(row.status)&&<small style={{color:"#9a3412"}}>Не повторяйте отправку. Нужна ручная сверка в Честном ЗНАКЕ.</small>}
    </div>)}
   </>}
  </div>}
 </section>;
}
