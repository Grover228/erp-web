import EdoBatchSigning from './EdoBatchSigning';
import DashboardEdoUpdQueue from "./DashboardEdoUpdQueue";
import type {SignaturePriorityFeed} from "./useSignaturePriority";
import {signatureUpdText} from "./signaturePriority.mjs";
import "./signature-priority.css";
import {useEffect,useId,useRef,useState} from "react";
import {useTaskDisclosure} from "./useTaskDisclosure";
import {Html5Qrcode,Html5QrcodeSupportedFormats} from "html5-qrcode";
import {supabase} from "../supabase";
import {getCryptoProCertificates,type CryptoProCertificateInfo} from "../integrations/cryptoproTest";

type Document={id:string;status:string;code_count:number;external_id?:string;upstream_status?:string;detail?:string;created_at:string};
type Reply={queued?:number;awaitingSignature?:number;documents?:Document[];writeEnabled?:boolean;prepareEnabled?:boolean;presaleEnabled?:boolean;prepareLimit?:number;signEnabled?:boolean;submitEnabled?:boolean;inserted?:number;existing?:number;alreadyIntroduced?:number;document?:Document|null;prepared?:number;cancelled?:boolean};
const btn={padding:"8px 12px",borderRadius:9,background:"#fff",border:"1px solid #cbd5e1",fontWeight:700,color:"#0f172a"};
const states:Record<string,string>={prepared:"Черновик не подписан",submitting:"Отправляется — не повторять",submitted:"Проверяется Честным ЗНАКом",confirmed:"В обороте",rejected:"Требуется сверка",uncertain:"Ответ не подтверждён",cancelled:"Возвращён в очередь"};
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
function QueueCamera({onCode,onError}:{onCode:(text:string)=>void;onError:(text:string)=>void}){
 const id="intro-queue-"+useId().replace(/[^a-zA-Z0-9_-]/g,"");
 const cRef=useRef(onCode),eRef=useRef(onError);cRef.current=onCode;eRef.current=onError;
 useEffect(()=>{
  let cancelled=false,found=false;
  const scanner=new Html5Qrcode(id,{formatsToSupport:[Html5QrcodeSupportedFormats.DATA_MATRIX],verbose:false});
  const p=scanner.start({facingMode:"environment"},{fps:8,qrbox:{width:220,height:220}},text=>{if(!cancelled&&!found){found=true;cRef.current(text);}},()=>{}).catch(()=>{if(!cancelled)eRef.current("Камера не открылась.");});
  return ()=>{cancelled=true;void p.then(async()=>{try{if(scanner.isScanning)await scanner.stop();}catch{}try{scanner.clear();}catch{}})};
 },[id]);
 return <div id={id} style={{width:"100%",maxWidth:350,margin:"0 auto",borderRadius:10,overflow:"hidden",background:"#0f172a"}}/>;
}
export default function DashboardChzSignatureQueue({priority,openRequest,onOpenIncomingEdo}:{priority:SignaturePriorityFeed;openRequest:number;onOpenIncomingEdo?:()=>void}){
 const data=priority.chz.data,[busy,setBusy]=useState(false),[operationFailed,setFailed]=useState(""),[notice,setNotice]=useState("");
 const failed=priority.chz.error||operationFailed;
 const {open,toggle}=useTaskDisclosure(priority.summary.important,typeof window!=="undefined"&&new URLSearchParams(window.location.search).get("erp_sign_queue")==="1");
 const lastRequest=useRef(0);
 useEffect(()=>{if(openRequest<=lastRequest.current)return;lastRequest.current=openRequest;if(!open)toggle();requestAnimationFrame(()=>document.getElementById("erp-signature-queue")?.scrollIntoView({block:"start"}));},[openRequest,open,toggle]);
 const [code,setCode]=useState(""),[physical,setPhysical]=useState(false),[camera,setCamera]=useState(false);
 const [certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState(""),[certificateDoc,setCertificateDoc]=useState("");
 const lock=useRef(false),mounted=useRef(true);
 async function list(){if(!await priority.chz.reload())throw Error("Счётчик очереди не подтверждён.");}
 async function work(fn:()=>Promise<void>){
  if(lock.current)return;lock.current=true;setBusy(true);setFailed("");
  try{await fn();}catch(e){if(mounted.current)setFailed(e instanceof Error?e.message:"Не удалось проверить очередь.");}finally{lock.current=false;if(mounted.current)setBusy(false);}
 }
 useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
 async function add(){
  if(!code||!physical||data?.presaleEnabled!==true)return;
  await work(async()=>{
   const r=await invokeChzIntroQueue("enqueue_single",{code,physicalConfirmed:true});
   setNotice("Добавлено: "+(r.inserted??0)+"; уже в очереди: "+(r.existing??0)+"; уже в обороте: "+(r.alreadyIntroduced??0)+".");
   setCode("");setPhysical(false);await list();
  });
 }
 async function prepare(){
  if(data?.prepareEnabled!==true||!data.queued)return;
  await work(async()=>{
   const count=Math.min(data.queued,data.prepareLimit??100);
   const r=await invokeChzIntroQueue("prepare",{count});
   setNotice(r.document?"Подготовлен черновик на "+r.document.code_count+" кодов; не подписан."+((r.alreadyIntroduced??0)>0?" Уже в обороте: "+r.alreadyIntroduced+".":""):"Все проверенные коды уже в обороте. Новый документ не создан.");
   await list();
  });
 }
 // Reading/choosing a certificate is not a signature, never transmitted to ERP.
 async function chooseCertificate(row:Document){
  if(row.status!=="prepared")return;
  setCertificateDoc(row.id);setThumb("");setCerts([]);
  await work(async()=>{
   const now=Date.now(),available=(await getCryptoProCertificates()).filter(c=>c.hasPrivateKey&&Date.parse(c.validFrom)<=now&&Date.parse(c.validTo)>now);
   if(!mounted.current)return;
   setCerts(available);if(!available.length)throw Error("Не найден действующий сертификат УКЭП.");
  });
 }
 const [batchEdoOpen,setBatchEdoOpen]=useState(false);
 const incomingReady=priority.incoming.data?.signable??[];
 const readyCount=incomingReady.length;
 const incomingCount=priority.summary.incomingCount;
 const reviewCount=incomingCount==null?null:Math.max(0,incomingCount-readyCount);
 const outgoingCount=priority.summary.updCount;
 const markingHasWork=!!data&&(data.awaitingSignature>0||data.queued>0||data.documents.some(row=>["prepared","submitting","submitted","uncertain","rejected"].includes(row.status)));
 const [markingOpen,setMarkingOpen]=useState(false);
 useEffect(()=>{if(markingHasWork)setMarkingOpen(true)},[markingHasWork]);
 const codeCount=priority.summary.codes;
 const readyLabel=(n:number)=>n===1?"1 документ":n>=2&&n<=4?n+" документа":n+" документов";
 return <section id="erp-signature-queue" className="production-fbs-tasks" aria-label="На подпись" style={{display:"grid",gap:open?9:0,padding:open?undefined:0}}>

  <button type="button" className="signature-priority-header signature-workbench-header" data-important={priority.summary.important} aria-expanded={open} onClick={()=>{toggle();if(!open&&!lock.current)void work(list);}}>
   <span className="signature-priority-count"><b>На подпись</b>{readyCount>0&&<span className="signature-workbench-count">Готово: {readyLabel(readyCount)}</span>}{reviewCount!==null&&reviewCount>0&&<small>{reviewCount} требуют проверки</small>}{outgoingCount>0&&<small>Исходящие УПД: {signatureUpdText(priority.summary)}</small>}{codeCount!==null&&codeCount>0&&<small>Маркировка: {codeCount} кодов</small>}{priority.summary.unknown&&<small>Часть статусов неизвестна</small>}{!priority.summary.important&&!priority.summary.unknown&&<small>Нет ожидающих документов</small>}</span>
   <span aria-hidden="true">{open?"⌃":"⌄"}</span>
  </button>
  {onOpenIncomingEdo&&(incomingCount!==0||open)&&<div className="signature-incoming-card" aria-label="Входящие ЭДО">
   {readyCount>0?<><div className="signature-incoming-card__intro"><b>Готово к проверке и подписи: {readyCount}</b><small>Сначала проверка, затем подтверждение Рутокеном.</small></div>
    <button type="button" className="signature-main-action" onClick={()=>setBatchEdoOpen(true)}>Подписать {readyLabel(readyCount)}</button>
   </>:incomingCount===0?<small>Входящие ЭДО: нет задач.</small>:<b>Входящие ЭДО: {incomingCount??"—"}</b>}
   <div className="signature-incoming-card__secondary"><small>{reviewCount===null?"Статус проверки не подтверждён":reviewCount>0?reviewCount+" документов нужно разобрать":"Все доступные документы сверены"}</small><button type="button" className="signature-secondary-action" onClick={onOpenIncomingEdo}>Все документы{incomingCount!=null?" ("+incomingCount+")":""} →</button></div>
   {priority.summary.incomingUnknown&&<small>Часть статусов ещё не подтверждена.</small>}
  </div>}
  <DashboardEdoUpdQueue feed={priority.edo}/>
  {batchEdoOpen&&<EdoBatchSigning candidates={incomingReady} initialSelected={incomingReady.map(c=>c.documentKey)} onClose={()=>{setBatchEdoOpen(false);void priority.incoming.reload()}}/>}
  {open&&<div className="signature-marking-card">
   <button className="signature-marking-toggle" aria-expanded={markingOpen} type="button" onClick={()=>{setMarkingOpen(x=>!x);if(!markingOpen&&!lock.current)void work(list)}}>
    <span><b>Ввод маркировки в оборот</b><small>{codeCount===null?"Статус неизвестен":codeCount+" кодов на подпись"}</small></span><span aria-hidden="true">{markingOpen?"⌃":"⌄"}</span>
   </button>
   {markingOpen&&<div className="signature-marking-body">
   {busy&&<small role="status">Проверяю…</small>}{failed&&<small role="alert" style={{color:"#9a3412"}}>Не подтверждено: {failed}</small>}{notice&&<small role="status">{notice}</small>}
   <button type="button" className="signature-secondary-action" disabled={busy} onClick={()=>void work(list)}>Обновить маркировку</button>
   {data&&<>
    <small>Нанесённый КИЗ вводим в оборот до выставления на продажу. Не добавляем товары только по остатку. APPLIED на уже полученном FBS-заказе — исправление пропущенного этапа; INTRODUCED повторно не оформляем.</small>
    {data.presaleEnabled===true&&<details><summary>Нанёс КИЗ на изделие до продажи</summary>
      <div style={{display:"grid",gap:8,marginTop:8}}>
       <button style={btn} disabled={busy||data.presaleEnabled!==true} onClick={()=>setCamera(x=>!x)}>{camera?"Закрыть камеру":"Сканировать"}</button>
       {camera&&<QueueCamera onCode={value=>{setCamera(false);setCode(value);setPhysical(false);}} onError={message=>{setCamera(false);setFailed(message);}}/>}
       <input type="password" value={code} autoComplete="off" spellCheck={false} aria-label="КИЗ" placeholder="Полный Data Matrix" onChange={e=>{setCode(e.target.value);setPhysical(false);}} disabled={busy||data.presaleEnabled!==true} style={{...btn,width:"100%",boxSizing:"border-box"}}/>
       <label><input type="checkbox" checked={physical} disabled={busy||!code||data.presaleEnabled!==true} onChange={e=>setPhysical(e.target.checked)}/> Изделие в наличии, КИЗ физически нанесён на него.</label>
       <button style={btn} disabled={busy||data.presaleEnabled!==true||!code||!physical} onClick={()=>void add()}>Проверить и добавить на подпись</button>
      </div>
    </details>}
    {data.prepareEnabled===true&&data.queued>0&&<button className="signature-secondary-action" disabled={busy} onClick={()=>void prepare()}>Сформировать документ на {Math.min(data.queued,data.prepareLimit??100)} кодов</button>}
    {data.queued>0&&data.prepareEnabled!==true&&<small role="status">Есть коды, формирование документа пока недоступно.</small>}
    {!data.submitEnabled&&data.documents.some(r=>r.status==="prepared")&&<small>Подпись и отправка документа маркировки пока недоступны.</small>}
    {data.documents.map(row=><div key={row.id} style={{display:"grid",gap:7,padding:9,border:"1px solid #e2e8f0",borderRadius:8}}>
      <b>{row.code_count} шт. · {states[row.status]||row.status}</b>
      <small>{new Date(row.created_at).toLocaleString("ru-RU")}{row.external_id?" · ЧЗ: "+row.external_id:""}</small>
      {row.detail&&<small>{row.detail}</small>}
      {row.status==="prepared"&&<>
       <button style={btn} disabled={busy||data.prepareEnabled!==true} onClick={()=>{if(window.confirm("Вернуть неподписанный черновик в очередь?"))void work(async()=>{await invokeChzIntroQueue("cancel_prepared",{id:row.id,confirmed:true});if(certificateDoc===row.id){setCertificateDoc("");setThumb("");setCerts([]);}await list();});}}>Вернуть неподписанный черновик в очередь</button>
       <button style={btn} disabled={busy} onClick={()=>void chooseCertificate(row)}>Выбрать сертификат УКЭП</button>
       {certificateDoc===row.id&&<>
        {certs.length>0&&<select aria-label="Выбор сертификата УКЭП" style={btn} value={thumb} onChange={e=>setThumb(e.target.value)}><option value="">Выберите УКЭП</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName||c.thumbprint} · до {new Date(c.validTo).toLocaleDateString("ru-RU")}</option>)}</select>}
        {thumb&&<small>Сертификат выбран. Подпись и отправка пока недоступны.</small>}
       </>}

      </>}
      {row.status==="submitted"&&<small>Проверьте статус в Честном ЗНАКЕ.</small>}
      {["submitting","uncertain","rejected"].includes(row.status)&&<small style={{color:"#9a3412"}}>Не повторяйте отправку. Нужна ручная сверка в Честном ЗНАКЕ.</small>}
    </div>)}
   </>}
  </div>}
  </div>}
 </section>;
}
