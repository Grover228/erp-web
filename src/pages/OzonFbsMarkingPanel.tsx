import {useEffect,useId,useRef,useState} from "react";
import {Html5Qrcode,Html5QrcodeSupportedFormats} from "html5-qrcode";
import {supabase} from "../supabase";
import {invalidateFbsBackground} from "../integrations/fbsBackgroundRefresh";
import type {FbsMarkingTask} from "./useFbsMarkingTasks";

type ChzCheck={status:string;documentPrepared:boolean;documentType?:string;documentText?:string;reason:string};
type Result={eligible:boolean;noLabelConfirmed?:boolean;postingNumber?:string;sku?:string;reason:string;writeEnabled?:boolean;queueWriteEnabled?:boolean;admission?:{inserted:number;existing:number;alreadyIntroduced:number};status?:string;taskRequiredConfirmed?:boolean;journalConfirmed?:boolean|null;errorCodes?:string[];chz?:ChzCheck};
const button={background:"#fff",border:"1px solid #cbd5e1",color:"#0f172a",padding:"8px 12px",borderRadius:9,fontWeight:700};
const primary={...button,background:"#005bff",borderColor:"#005bff",color:"#fff"};

async function invoke(action:string,postingNumber:string,code?:string,confirmed?:boolean):Promise<Result>{
  const {data,error}=await supabase.functions.invoke("ozon-fbs-marking-readonly",{body:{action,postingNumber,...(code!==undefined?{code}:{}),...(confirmed?(action==="marking_enqueue_confirmed"?{physicalConfirmed:true}:{confirmed:true}):{})}});
  if(error){
    const response=(error as {context?:Response}).context;
    const body=response&&typeof response.json==="function"?await response.json().catch(()=>null):null;
    throw Error(String(body?.error||error.message||"Операция не подтверждена."));
  }
  if(!data||data.error||typeof data.eligible!=="boolean")throw Error(String(data?.error||"Ozon не подтвердил результат."));
  if(data.postingNumber&&data.postingNumber!==postingNumber)throw Error("Ozon вернул другое отправление; нужна сверка.");
  return data;
}

function DataMatrixCamera({onCode,onError}:{onCode:(text:string)=>void;onError:(text:string)=>void}){
  const id="fbs-mark-"+useId().replace(/[^a-zA-Z0-9_-]/g,"");
  const codeRef=useRef(onCode),errRef=useRef(onError);
  codeRef.current=onCode;errRef.current=onError;
  useEffect(()=>{
    let cancelled=false,found=false;
    const scanner=new Html5Qrcode(id,{formatsToSupport:[Html5QrcodeSupportedFormats.DATA_MATRIX],verbose:false});
    const started=scanner.start({facingMode:"environment"},{fps:8,qrbox:{width:220,height:220}},text=>{
      if(cancelled||found)return;found=true;codeRef.current(text);
    },()=>{}).catch(()=>{if(!cancelled)errRef.current("Камера не открылась. Можно вставить код из сканера.");});
    return ()=>{cancelled=true;void started.then(async()=>{try{if(scanner.isScanning)await scanner.stop();}catch{}try{scanner.clear();}catch{}})};
  },[id]);
  return <div id={id} style={{width:"100%",maxWidth:360,margin:"0 auto",overflow:"hidden",borderRadius:10,background:"#0f172a"}}/>;
}

export default function OzonFbsMarkingPanel({postingNumber,confirmed,onConfirmed,onClose,onTaskResult}:{postingNumber:string;confirmed:boolean;onConfirmed:(yes:boolean)=>void;onClose:()=>void;onTaskResult?:(task:FbsMarkingTask)=>void}){
  const [code,setCode]=useState("");
  const [result,setResult]=useState<Result|null>(null);
  const [eligible,setEligible]=useState(false);
  const [writeEnabled,setWriteEnabled]=useState(false);
  const [queueWriteEnabled,setQueueWriteEnabled]=useState(false);
  const [chz,setChz]=useState<ChzCheck|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [camera,setCamera]=useState(false);
  const [queueNotice,setQueueNotice]=useState("");
  const [physical,setPhysical]=useState(false);
  const lock=useRef(false),mounted=useRef(true),currentPosting=useRef(postingNumber);currentPosting.current=postingNumber;
  async function work(fn:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError("");
    try{await fn()}catch(cause){if(mounted.current)setError(cause instanceof Error?cause.message:"Не подтверждено.");}
    finally{lock.current=false;if(mounted.current)setBusy(false);}
  }
  async function precheck(){
    await work(async()=>{
      const next=await invoke("marking_check",postingNumber);
      if(!mounted.current||currentPosting.current!==postingNumber)return;
      setResult(next);setEligible(next.eligible);setWriteEnabled(next.writeEnabled===true);setQueueWriteEnabled(next.queueWriteEnabled===true);
      if(!next.eligible)onConfirmed(false);
    });
  }
  useEffect(()=>{mounted.current=true;setCode("");setChz(null);setResult(null);setEligible(false);setQueueWriteEnabled(false);setWriteEnabled(false);setPhysical(false);setQueueNotice("");setCamera(false);void precheck();return ()=>{mounted.current=false;};},[postingNumber]);
  function edit(value:string){
    setCode(value);setChz(null);setResult(null);setPhysical(false);setQueueNotice("");
    // Never keep an old shipping exemption after changing the scanned code.
    if(confirmed)onConfirmed(false);
  }
  async function checkCode(value=code){
    if(!value||!eligible||lock.current)return;
    setChz(null);setResult(null);
    await work(async()=>{
      const next=await invoke("marking_chz_check",postingNumber,value);
      if(!mounted.current||currentPosting.current!==postingNumber)return;
      setResult(next);setEligible(next.eligible);setWriteEnabled(next.writeEnabled===true);setQueueWriteEnabled(next.queueWriteEnabled===true);setChz(next.chz??null);
      if(!next.eligible)onConfirmed(false);
    });
  }
  async function enqueue(value=code){
    if(chz?.status!=="APPLIED"||!value||!queueWriteEnabled||lock.current)return;
    await work(async()=>{
      const next=await invoke("marking_enqueue_confirmed",postingNumber,value,true);const r=next.admission;
      if(!r)throw Error("ERP не подтвердила очередь.");
      invalidateFbsBackground("ozon-fbs-marking-readonly");window.dispatchEvent(new Event("erp:signature-updated"));
      if(mounted.current&&currentPosting.current===postingNumber){setQueueNotice("На подпись: добавлено "+r.inserted+", уже в очереди "+r.existing+", уже в обороте "+r.alreadyIntroduced+".");setPhysical(true);}
    });
  }
  async function bind(){
    if(!eligible||!writeEnabled||!code||chz?.status!=="INTRODUCED"||lock.current)return;
    onConfirmed(false);
    await work(async()=>{
      const next=await invoke("marking_scan",postingNumber,code,true);
      if(!mounted.current||currentPosting.current!==postingNumber)return;
      setResult(next);setEligible(next.eligible);
      onConfirmed(next.noLabelConfirmed===true);
      if(next.noLabelConfirmed===true)onTaskResult?.({postingNumber,state:"ready",requiresMark:true,verifiedAt:new Date().toISOString()});
      else if(next.status==="MARK_REQUIRED"&&next.taskRequiredConfirmed===true)onTaskResult?.({postingNumber,state:"required",requiresMark:true});
      if(next.status==="CHZ_REQUIRED")setChz(null);
    });
  }
  async function unbind(){
    if(!confirmed||!writeEnabled||lock.current)return;
    if(!window.confirm("Отвязать КИЗ от отправления "+postingNumber+"? Без повторной подтверждённой привязки сдавать его без этикетки нельзя."))return;
    onConfirmed(false);
    await work(async()=>{const next=await invoke("marking_unbind",postingNumber,undefined,true);if(mounted.current){setResult(next);setChz(null);setCode("");if(next.status==="UNBOUND")onTaskResult?.({postingNumber,state:"required",requiresMark:true});}});
  }
  return <div style={{border:"1px solid #bfdbfe",background:"#f8fbff",borderRadius:12,padding:12,display:"grid",gap:9}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8}}><b>КИЗ · {postingNumber}</b><button style={button} disabled={busy} onClick={onClose}>Позже</button></div>
    <small>Сначала сверьте КИЗ с Честным ЗНАКом, затем подтвердите привязку в Ozon. Без подтверждения транспортную этикетку не отменяем.</small>
    {busy&&<div role="status">Проверяю…</div>}
    {result&&<div role="status" style={{padding:9,borderRadius:8,background:result.noLabelConfirmed?"#dcfce7":"#fff",color:result.noLabelConfirmed?"#166534":"#334155"}}>{result.reason}{result.errorCodes?.length? <div>Код ответа: {result.errorCodes.join(", ")}</div>:null}</div>}
    {result?.journalConfirmed===false&&<small role="status">Ozon подтвердил действие; обновление статуса ERP пока не подтверждено.</small>}
    {error&&<div role="alert" style={{background:"#fff7ed",color:"#9a3412",borderRadius:8,padding:9}}>{error} Без подтверждения не сдавайте товар без этикетки.</div>}
    {!eligible&&!busy&&<button style={button} onClick={()=>void precheck()}>Повторить проверку отправления</button>}
    {eligible&&<>
      {!writeEnabled&&<small style={{color:"#9a3412"}}>Привязка КИЗ в Ozon пока не включена.</small>}
      <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
        <button type="button" style={button} disabled={busy||confirmed} onClick={()=>setCamera(x=>!x)}>{camera?"Остановить камеру":"Сканировать Data Matrix"}</button>
      </div>
      {camera&&<DataMatrixCamera onCode={value=>{setCamera(false);edit(value);void checkCode(value);}} onError={message=>{setCamera(false);setError(message);}}/>}
      <form onSubmit={event=>{event.preventDefault();void checkCode();}} style={{display:"grid",gap:7}}>
        <label>КИЗ (Data Matrix)<input autoComplete="off" spellCheck={false} type="password" aria-label="КИЗ" value={code} disabled={busy||confirmed} onChange={e=>edit(e.target.value)} placeholder="Отсканируйте или вставьте полный код" style={{...button,width:"100%",boxSizing:"border-box"}}/></label>
        <button type="submit" style={button} disabled={busy||!code||confirmed}>Проверить КИЗ в Честном ЗНАКЕ</button>
      </form>
      {chz&&<div role="status" style={{background:chz.status==="INTRODUCED"?"#dcfce7":"#fff7ed",padding:9,borderRadius:8}}>
        {chz.status==="APPLIED"?"КИЗ нанесён, но ввод в оборот не подтверждён. Ввод должен быть до предложения товара покупателю. Для исправления добавьте КИЗ в «На подпись», после подтверждения повторите проверку.":chz.reason}
        {chz.status==="APPLIED"&&<div style={{display:"grid",gap:6,marginTop:8}}>
          <button style={primary} disabled={busy||!queueWriteEnabled||!code||physical} onClick={()=>void enqueue()}>Подтверждаю: КИЗ нанесён. Добавить на подпись</button>
          {!queueWriteEnabled&&<small>Добавление в очередь пока не включено.</small>}
          {queueNotice&&<small role="status">{queueNotice}</small>}
        </div>}
      </div>}
      {!confirmed&&<button style={primary} disabled={busy||!code||!writeEnabled||chz?.status!=="INTRODUCED"} onClick={()=>void bind()}>{result?.status==="PROCESSING"?"Повторно проверить привязку КИЗ":"Привязать код к отправлению"}</button>}
      {confirmed&&<><div style={{background:"#dcfce7",padding:10,borderRadius:8,color:"#166534",fontWeight:850}}>Ozon подтвердил КИЗ. Можно без транспортной этикетки, если маркировка считывается с упаковки.</div><button style={button} disabled={busy||!writeEnabled} onClick={()=>void unbind()}>Отвязать КИЗ</button></>}
    </>}
    <small>Отгрузкой, разделением, настройками, остатками и подписью документов этот экран не управляет.</small>
  </div>;
}
