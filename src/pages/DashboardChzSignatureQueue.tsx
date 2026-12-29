import HistoricalWithdrawalReview from './HistoricalWithdrawalReview';
import EdoIncomingQueueSummary from './EdoIncomingQueueSummary';
import EdoReturnGroupInspection from './EdoReturnGroupInspection';
import EdoBatchSigning from './EdoBatchSigning';
import DashboardEdoUpdQueue from "./DashboardEdoUpdQueue";
import type {SignaturePriorityFeed} from "./useSignaturePriority";
import {signatureUpdText} from "./signaturePriority.mjs";
import "./signature-priority.css";
import {useEffect,useRef,useState} from "react";
import {useTaskDisclosure} from "./useTaskDisclosure";
import QueueCamera from "./SignatureQueueCamera";
import {PilotHatModal,callPilotTaskList,type PilotReply} from "./FbsHatPilotTask";
import {pilotTaskLabel} from "./fbsHatPilot.mjs";
import "./fbs-hat-pilot.css";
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
export default function DashboardChzSignatureQueue({priority,openRequest,onOpenIncomingEdo}:{priority:SignaturePriorityFeed;openRequest:number;onOpenIncomingEdo?:()=>void}){
 const data=priority.chz.data,[busy,setBusy]=useState(false),[operationFailed,setFailed]=useState(""),[notice,setNotice]=useState("");
 const failed=priority.chz.error||operationFailed;
 const pilotTasks=priority.fbsPilot.tasks,[pilotOpen,setPilotOpen]=useState(""),[pilotProof,setPilotProof]=useState<Record<string,PilotReply|null>>({});
 const pilotKey=(pilotTasks??[]).filter(t=>t.needsSignature).map(t=>t.postingNumber).join("|");
 useEffect(()=>{if(!pilotKey)return;let ignore=false;const numbers=pilotKey.split("|");const refresh=()=>void callPilotTaskList(numbers).then(next=>{if(!ignore)setPilotProof(old=>({...old,...next}))}).catch(()=>{if(!ignore)setPilotProof(old=>({...old,...Object.fromEntries(numbers.map(n=>[n,null]))}))});refresh();window.addEventListener("erp:signature-updated",refresh);return()=>{ignore=true;window.removeEventListener("erp:signature-updated",refresh)}},[pilotKey]);
 const {open,toggle}=useTaskDisclosure(priority.summary.important,typeof window!=="undefined"&&new URLSearchParams(window.location.search).get("erp_sign_queue")==="1");
 const lastRequest=useRef(0);
 const reloadEdo=()=>{void priority.edo.reload();void priority.incoming.reload();};
 const direct=useRef(false);useEffect(()=>{if(!direct.current&&new URLSearchParams(window.location.search).get("erp_sign_queue")==="1"){direct.current=true;reloadEdo()}},[]);
 useEffect(()=>{if(openRequest<=lastRequest.current)return;lastRequest.current=openRequest;reloadEdo();if(!open)toggle();requestAnimationFrame(()=>document.getElementById("erp-signature-queue")?.scrollIntoView({block:"start"}));},[openRequest,open,toggle]);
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
 const incomingReady=priority.incoming.failed?[]:priority.incoming.data?.signable??[];
 const readyCount=incomingReady.length;
 const matrix=priority.incoming.failed?null:priority.incoming.data?.matrix;
 const incomingCount=priority.summary.incomingCount;
 const reviewCount=incomingCount==null?null:Math.max(0,incomingCount-readyCount);
 const outgoingCount=priority.summary.updCount;
 const markingHasWork=!!data&&(data.awaitingSignature>0||data.queued>0||data.documents.some(row=>["prepared","submitting","submitted","uncertain","rejected"].includes(row.status)));
 const [markingOpen,setMarkingOpen]=useState(false);
 useEffect(()=>{if(markingHasWork)setMarkingOpen(true)},[markingHasWork]);
 const codeCount=priority.summary.codes;
 const readyLabel=(n:number)=>n===1?"1 документ":n>=2&&n<=4?n+" документа":n+" документов";
 return <section id="erp-signature-queue" className="production-fbs-tasks" aria-label="На подпись" style={{display:"grid",gap:open?9:0,padding:open?undefined:0}}>

  <button type="button" className="signature-priority-header signature-workbench-header" data-important={priority.summary.important} aria-expanded={open} onClick={()=>{toggle();if(!open&&!lock.current){void work(list);reloadEdo();}}}>
   <span className="signature-priority-count"><b>На подпись</b>{readyCount>0&&<span className="signature-workbench-count">К проверке: {readyLabel(readyCount)}</span>}{reviewCount!==null&&reviewCount>0&&<small>{reviewCount} требуют проверки</small>}{outgoingCount>0&&<small>Исходящие УПД: {signatureUpdText(priority.summary)}</small>}{codeCount!==null&&codeCount>0&&<small>Маркировка: {codeCount} кодов</small>}{pilotTasks!==null&&pilotTasks.filter(t=>t.needsSignature).length>0&&<small>Маркированные FBS: {pilotTasks.filter(t=>t.needsSignature).length} требуют подготовки</small>}{pilotTasks===null&&<small>Заказы FBS: проверка не завершена</small>}{priority.summary.unknown&&<small>Часть статусов неизвестна</small>}{!priority.summary.important&&!priority.summary.unknown&&<small>По последней проверке нет ожидающих документов</small>}<small>ЭДО: входящие {priority.incoming.checkedAt?new Date(priority.incoming.checkedAt).toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}):"—"} · исходящие {priority.edo.checkedAt?new Date(priority.edo.checkedAt).toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}):"по запросу"}</small></span>
   <span aria-hidden="true">{open?"−":"+"}</span>
  </button>
  {open&&pilotTasks!==null&&pilotTasks.length>0&&<div className="signature-incoming-card" aria-label="Маркировка заказов FBS">
   <b>Маркировка заказов FBS</b>{pilotTasks.map(t=><div key={t.postingNumber} style={{borderBottom:"1px solid var(--border,#dbe2ea)",padding:"8px 0"}}><b>{t.postingNumber} · {t.article}</b><small style={{display:"block"}}>{t.needsSignature?"Требует проверки маркировки и подписи перед отгрузкой.":"Несколько изделий: обычная отгрузка с этикеткой."}</small>{t.needsSignature&&<button type="button" className="fbs-hat-pilot-order__action" onClick={()=>setPilotOpen(t.postingNumber)}>{pilotTaskLabel(pilotProof[t.postingNumber])}</button>}<a href="/erp/?erp_screen=ozon&ozon_tab=fbs">Перейти к заказу FBS</a></div>)}
  </div>}
  {pilotOpen&&pilotTasks?.some(t=>t.postingNumber===pilotOpen&&t.needsSignature)&&<PilotHatModal key={pilotOpen} postingNumber={pilotOpen} onClose={()=>setPilotOpen("")} onState={next=>setPilotProof(old=>({...old,[pilotOpen]:next}))}/>}
  {open&&onOpenIncomingEdo&&<div className="signature-incoming-card" aria-label="Входящие ЭДО">
   <small>ЭДО: входящие {priority.incoming.checkedAt?new Date(priority.incoming.checkedAt).toLocaleString("ru-RU"):"не проверены"} · исходящие {priority.edo.checkedAt?new Date(priority.edo.checkedAt).toLocaleString("ru-RU"):"не проверены"}. {priority.summary.edoCheckFailed?"Последняя проверка не подтверждена. ":""}Проверка документов: {priority.incoming.reviewedAt?new Date(priority.incoming.reviewedAt).toLocaleString("ru-RU"):"по запросу"}.</small><button type="button" className="signature-secondary-action" disabled={priority.incoming.loading} onClick={reloadEdo}>Обновить ЭДО</button>
   {readyCount>0?<><div className="signature-incoming-card__intro"><b>Готовы к подписи: {readyCount}</b><small>Сначала проверка, затем подтверждение Рутокеном.</small></div>
    <button type="button" className="signature-main-action" onClick={()=>setBatchEdoOpen(true)}>Подписать {readyLabel(readyCount)}</button>
   </>:incomingCount===0?<small>Входящие ЭДО: нет задач.</small>:<b>Входящие ЭДО: {incomingCount??"—"}</b>}
   {matrix&&<div style={{display:"grid",gap:5}}>
    {matrix.returns>0&&<b>Возвраты Ozon: {matrix.returns}</b>}

    {matrix.ungroupedReturns>0&&<small>Возвраты без подтверждённой группы: {matrix.ungroupedReturns}</small>}
    {matrix.acts>0&&<details><summary>Акты PDF: {matrix.acts} · сверено {matrix.actHandoffs.filter(a=>a.status==='matched').length}</summary>
     <div style={{display:'grid',gap:6,paddingTop:6,minWidth:0}}>
      <small>Подписание только лично в официальном кабинете. Сверка оборотов не означает юридическую готовность.</small>
      {(['matched','owner_accepted','hold'] as const).map(state=>{const acts=matrix.actHandoffs.filter(a=>a.status===state);return acts.length>0&&<div key={state} style={{display:'grid',gap:4}}><b>{state==='matched'?'Сверено по учёту':state==='owner_accepted'?'Сальдо подтверждено владельцем; не независимо':'Требуется уточнение'} · {acts.length}</b>{acts.map(a=><div key={a.key} style={{padding:'5px 0',borderBottom:'1px solid var(--border,#dbe2ea)',overflowWrap:'anywhere'}}><small>{a.label} · {a.date} · сальдо {(a.balanceMinor/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})} ₽</small><small style={{display:'block'}}>{a.difference}</small><small style={{display:'block'}}>{a.cabinet}</small></div>)}</div>})}
      {matrix.actHandoffs.length!==matrix.acts&&<small>Часть актов не подтверждена для перехода.</small>}
      <a href="https://markirovka.crpt.ru/login-kep" target="_blank" rel="noopener noreferrer">Открыть официальный кабинет →</a>
      <button type="button" className="signature-secondary-action" onClick={()=>void priority.incoming.reload()}>Обновить статусы после подписи в кабинете</button>
     </div></details>}
    {matrix.services>0&&<small>УПД услуг: {matrix.services}{matrix.serviceUncertain>0?" · неопределённый статус: "+matrix.serviceUncertain:" · требуют проверки"}</small>}
    {matrix.unmapped>0&&<small>Вне проверенного пакета: {matrix.unmapped} · нужна сверка источника</small>}
   </div>}
   <EdoReturnGroupInspection groups={matrix?.groups??[]} disabled={busy} allowSignature/>
   <div className="signature-incoming-card__secondary"><small>{reviewCount===null?"Статус проверки не подтверждён":reviewCount>0?"Требуется проверка: "+reviewCount:"Все доступные документы сверены"}</small><button type="button" className="signature-secondary-action" onClick={onOpenIncomingEdo}>Все документы{incomingCount!=null?" ("+incomingCount+")":""} →</button></div>
   {priority.summary.incomingUnknown&&<small>Часть статусов ещё не подтверждена.</small>}
  </div>}
  {open&&<>
  <DashboardEdoUpdQueue feed={priority.edo}/>
  <HistoricalWithdrawalReview/>
  <EdoIncomingQueueSummary queue={priority.unified} loading={priority.incoming.loading} preflighting={priority.incoming.preflighting} onOpenIncoming={onOpenIncomingEdo}/>
  </>}
  {batchEdoOpen&&incomingReady.length>0&&<EdoBatchSigning candidates={incomingReady} initialSelected={incomingReady.map(c=>c.documentKey)} onClose={()=>{setBatchEdoOpen(false);void priority.incoming.reload()}}/>}
  {open&&<div className="signature-marking-card">
   <button className="signature-marking-toggle" aria-expanded={markingOpen} type="button" onClick={()=>{setMarkingOpen(x=>!x);if(!markingOpen&&!lock.current)void work(list)}}>
    <span><b>Ввод маркировки в оборот</b><small>{codeCount===null?"Статус неизвестен":codeCount+" кодов на подпись"}</small></span><span aria-hidden="true">{markingOpen?"⌃":"⌄"}</span>
   </button>
   {markingOpen&&<div className="signature-marking-body">
   {busy&&<small role="status">Проверяю…</small>}{failed&&<small role="alert" style={{color:"#9a3412"}}>Не подтверждено: {failed}</small>}{notice&&<small role="status">{notice}</small>}
   <button type="button" className="signature-secondary-action" disabled={busy} onClick={()=>void work(list)}>Обновить маркировку</button>
   {data&&<>
    {!data.writeEnabled&&<small>Ввод маркировки из ERP пока не включён.</small>}
    {data.writeEnabled&&<details><summary>Добавить проверенное изделие или пачку до продажи</summary>
      <div style={{display:"grid",gap:8,marginTop:8}}>
       <div style={{display:"flex",gap:6}}><button style={mode==="single"?primary:btn} disabled={busy} onClick={()=>{setMode("single");setCode("");setPhysical(false);setCamera(false);}}>КИЗ изделия</button><button style={mode==="batch"?primary:btn} disabled={busy} onClick={()=>{setMode("batch");setCode("");setPhysical(false);setCamera(false);}}>QR готовой пачки</button></div>
       <button style={btn} disabled={busy||!data.writeEnabled} onClick={()=>setCamera(x=>!x)}>{camera?"Закрыть камеру":"Сканировать"}</button>
       {camera&&<QueueCamera mode={mode} onCode={value=>{setCamera(false);setCode(value);setPhysical(false);}} onError={message=>{setCamera(false);setFailed(message);}}/>}
       <input type={mode==="single"?"password":"text"} value={code} autoComplete="off" spellCheck={false} aria-label={mode==="single"?"КИЗ":"QR пачки"} placeholder={mode==="single"?"Полный Data Matrix":"PK-…"} onChange={e=>{setCode(e.target.value);setPhysical(false);}} disabled={busy||!data.writeEnabled} style={{...btn,width:"100%",boxSizing:"border-box"}}/>
       <label><input type="checkbox" checked={physical} disabled={busy||!code||!data.writeEnabled} onChange={e=>setPhysical(e.target.checked)}/> {mode==="batch"?"Пачка готова, все изделия в наличии, все КИЗ нанесены физически; проверил состав.":"Изделие в наличии, КИЗ физически нанесён."}</label>
       <button style={btn} disabled={busy||!data.writeEnabled||!code||!physical} onClick={()=>void add()}>Проверить и добавить на подпись</button>
      </div>
    </details>}
    {data.writeEnabled&&data.queued>0&&<button className="signature-secondary-action" disabled={busy} onClick={()=>void prepare()}>Сформировать документ на {Math.min(data.queued,1000)} кодов</button>}
    {data.queued>0&&!data.writeEnabled&&<small role="status">Есть коды, формирование документа пока недоступно.</small>}
    {!data.submitEnabled&&data.documents.some(r=>r.status==="prepared")&&<small>Подпись документа маркировки пока недоступна.</small>}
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
  </div>}
 </section>;
}
