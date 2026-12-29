import type {SignaturePriorityFeed} from "./useSignaturePriority";
import {useEffect,useRef,useState} from "react";
import QueueCamera from "./SignatureQueueCamera";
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
export default function ChzIntroQueuePanel({priority,activeOnly=false,onBusyChange}:{priority:SignaturePriorityFeed;activeOnly?:boolean;onBusyChange?:(busy:boolean)=>void}){
 const data=priority.chz.data,[busy,setBusy]=useState(false),[operationFailed,setFailed]=useState(""),[notice,setNotice]=useState("");
 const failed=priority.chz.error||operationFailed;
 const rows=activeOnly?priority.active.chzDocs:data?.documents??[];
 const [mode,setMode]=useState<"single"|"batch">("single"),[code,setCode]=useState(""),[physical,setPhysical]=useState(false),[camera,setCamera]=useState(false);
 const [certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState(""),[signDoc,setSignDoc]=useState(""),[signConfirmed,setSignConfirmed]=useState(false);
 const lock=useRef(false),mounted=useRef(true);
 async function list(){if(!await priority.chz.reload())throw Error("Счётчик очереди не подтверждён.");}
 async function work(fn:()=>Promise<void>){
  if(lock.current)return;lock.current=true;setBusy(true);onBusyChange?.(true);setFailed("");
  try{await fn();}catch(e){if(mounted.current)setFailed(e instanceof Error?e.message:"Не удалось проверить очередь.");}finally{lock.current=false;onBusyChange?.(false);if(mounted.current)setBusy(false);}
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

 if(activeOnly&&!rows.length&&!busy)return null;
 return <div className="signature-marking-card" aria-label={activeOnly?"Готовые документы ввода маркировки":"Рабочий журнал ввода маркировки"}>
 <b>{activeOnly?"Ввод маркировки · готовые документы":"Ввод маркировки · формирование и журнал"}</b>
 <div className="signature-marking-body">
 {busy&&<small role="status">Проверяю…</small>}{failed&&<small role="alert" style={{color:"#9a3412"}}>Не подтверждено: {failed}</small>}{notice&&<small role="status">{notice}</small>}
 {!activeOnly&&<button type="button" className="signature-secondary-action" disabled={busy} onClick={()=>void work(list)}>Обновить маркировку</button>}
    {data&&<>
    {!activeOnly&&!data.writeEnabled&&<small>Ввод маркировки из ERP пока не включён.</small>}
    {!activeOnly&&data.writeEnabled&&<details><summary>Добавить проверенное изделие или пачку до продажи</summary>
      <div style={{display:"grid",gap:8,marginTop:8}}>
       <div style={{display:"flex",gap:6}}><button style={mode==="single"?primary:btn} disabled={busy} onClick={()=>{setMode("single");setCode("");setPhysical(false);setCamera(false);}}>КИЗ изделия</button><button style={mode==="batch"?primary:btn} disabled={busy} onClick={()=>{setMode("batch");setCode("");setPhysical(false);setCamera(false);}}>QR готовой пачки</button></div>
       <button style={btn} disabled={busy||!data.writeEnabled} onClick={()=>setCamera(x=>!x)}>{camera?"Закрыть камеру":"Сканировать"}</button>
       {camera&&<QueueCamera mode={mode} onCode={value=>{setCamera(false);setCode(value);setPhysical(false);}} onError={message=>{setCamera(false);setFailed(message);}}/>}
       <input type={mode==="single"?"password":"text"} value={code} autoComplete="off" spellCheck={false} aria-label={mode==="single"?"КИЗ":"QR пачки"} placeholder={mode==="single"?"Полный Data Matrix":"PK-…"} onChange={e=>{setCode(e.target.value);setPhysical(false);}} disabled={busy||!data.writeEnabled} style={{...btn,width:"100%",boxSizing:"border-box"}}/>
       <label><input type="checkbox" checked={physical} disabled={busy||!code||!data.writeEnabled} onChange={e=>setPhysical(e.target.checked)}/> {mode==="batch"?"Пачка готова, все изделия в наличии, все КИЗ нанесены физически; проверил состав.":"Изделие в наличии, КИЗ физически нанесён."}</label>
       <button style={btn} disabled={busy||!data.writeEnabled||!code||!physical} onClick={()=>void add()}>Проверить и добавить на подпись</button>
      </div>
    </details>}
    {!activeOnly&&data.writeEnabled&&data.queued>0&&<button className="signature-secondary-action" disabled={busy} onClick={()=>void prepare()}>Сформировать документ на {Math.min(data.queued,1000)} кодов</button>}
    {!activeOnly&&data.queued>0&&!data.writeEnabled&&<small role="status">Есть коды, формирование документа пока недоступно.</small>}
    {!activeOnly&&!data.submitEnabled&&data.documents.some(r=>r.status==="prepared")&&<small>Подпись документа маркировки пока недоступна.</small>}
    {rows.map(row=><div key={row.id} style={{display:"grid",gap:7,padding:9,border:"1px solid #e2e8f0",borderRadius:8}}>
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
 </div></div>
}
