import {historicalManualProfile} from './edoNightReview.mjs';
import {lazy,Suspense,useEffect,useRef,useState} from "react";
const EdoHistoricalOutgoingReview=lazy(()=>import("./EdoHistoricalOutgoingReview"));
import {supabase} from "../supabase";
import {edoInvokeErrorMessage} from "./edoInvokeError.mjs";
import {archiveCompleteness,nextArchiveOffsets,validArchiveReport} from "./edoArchiveView.mjs";
import "./edo-archive.css";
import EdoNightSourceReview from "./EdoNightSourceReview";
import EdoNightPackage from "./EdoNightPackage";
import {nightMatch,validNightFeed} from "./edoNightReview.mjs";
import EdoPdfReview from "./EdoPdfReview";
import EdoExactSourceReview from "./EdoExactSourceReview";
import EdoFineFitSourceReview from "./EdoFineFitSourceReview";
import {classifyPending} from "./edoTriage.mjs";
import {sharedTitleReplies} from "./edoCurrentTitle.mjs";
import {signableCandidates,readyTitleCandidates,preparationOnlyKeys,signatureOnlyKeys} from "./edoSigningProfiles.mjs";
import EdoBatchSigning from "./EdoBatchSigning";
import {EdoConnection} from "./ConnectionsCenter";
type TypeShape={kind:string;length?:number;numericTrimmed?:number|null};
type Marker={kiz?:number;package?:number;transport?:number;volumetric?:number;gtin?:number;media?:number;stateSystems?:number;accountingUnits?:number};
type Doc={direction:string;party:string;businessName?:string|null;typeDiagnostic?:{entry?:TypeShape;groupSameDocument?:boolean;groupKnownCode?:number|null};type:number|null;status:number|null;typeLabel:string;statusLabel:string;date:string|null;createdDate:string|null;number:string|null;needsOurSignature:boolean;documentKey?:string;totalPriceSource?:string|null;totalVatSource?:string|null;closedPackage?:boolean;titleSigned?:boolean};
type Group=Doc&{count:number};
type Part={startOffset:number;nextOffset:number|null;complete:boolean;issue:string|null;pages:number;chains:number};
type Report={readOnly:true;complete:boolean;wholeHistory:boolean;total:number;ozon:number;needsOurSignature:number;results:Record<string,Part>;documents:Doc[];groups:Group[]};
type Detail={readOnly:true;metadata:Doc;content:null|{number:string|null;numberCheck?:"exact"|"normalized"|"group_exact"|"group_normalized"|"mismatch";identityVerified?:boolean;reviewOnly?:boolean;date:string;function:string;currency:string|null;totalAmount:string|null;vatAmount:string|null;goodsCount:number;goods:Array<{name:string;quantity:string|null;unitPrice:string|null;total:string|null;markingCount:number;marking?:Marker;nameRedacted?:boolean}>;markingCount:number;markingAggregate?:Marker;operation:string|null;bases:Array<{name:string|null;number:string|null;date:string|null}>};reason:string|null;integrityStop?:boolean;archiveMetadata?:{fileTypes?:Record<string,number>;entryCount?:number}};
const typeReason=(d:Doc)=>{
 if(d.type!==null)return "";
 const x=d.typeDiagnostic?.entry;
 return !x?"Код типа не подтверждён":x.kind==="absent"?"Тип не передан в списке":x.kind==="null"?"Тип не указан оператором":x.numericTrimmed!=null?"Получено нестандартное числовое поле типа":"Формат типа не распознан";
};
function Marking({value,fallback}:{value?:Marker;fallback:number}){return value?<small>КИЗ: {value.kiz??"—"} · Упаковки: {value.package??"—"} · Транспортные: {value.transport??"—"} · Объёмный учёт: {value.volumetric??"—"} · GTIN: {value.gtin??"—"}</small>:<small>КИЗ: {fallback} · Другие виды маркировки не проверены</small>}
const fileTypeLabels:Record<string,string>={sellerTitle:"Титул продавца",buyerTitle:"Титул покупателя",correction:"Корректировочный XML",receipt:"Квитанции",otherXml:"Другой XML",pdf:"PDF",signature:"Файлы подписей",other:"Другие файлы"};
const hasKey=(d:Doc)=>typeof d.documentKey==="string"&&/^[0-9a-f]{64}$/.test(d.documentKey);
const available=(d:Doc)=>d.direction==="incoming"&&d.needsOurSignature&&hasKey(d);
const dir=(d:string)=>d==="incoming"?"Входящие":d==="outgoing"?"Исходящие":"Неизвестное направление";
export default function EdoArchivePanel({autoLoad=false,authEnabled=null}:{autoLoad?:boolean;authEnabled?:boolean|null}={}){
 const [report,setReport]=useState<Report|null>(null),[busy,setBusy]=useState(false),[err,setErr]=useState(""),[filter,setFilter]=useState("all"),[direction,setDirection]=useState("all"),[statusFilter,setStatusFilter]=useState("all"),[search,setSearch]=useState(""),[sort,setSort]=useState<{key:string;asc:boolean}>({key:"date",asc:false});
 const lock=useRef(false),generation=useRef(0),renewAfterLock=useRef(false),dialogRef=useRef<HTMLDialogElement|null>(null);
 const [signatureBusy,setSignatureBusy]=useState(false),[authBusy,setAuthBusy]=useState(false),[authStatusRequest,setAuthStatusRequest]=useState(0),[archiveAuthorized,setArchiveAuthorized]=useState<boolean|null>(null);
 const [batchOpen,setBatchOpen]=useState(false),[batchKeys,setBatchKeys]=useState<string[]>([]);
 const [triage,setTriage]=useState<unknown>(null);
 const [nightFeed,setNightFeed]=useState<unknown>(null),[nightIssue,setNightIssue]=useState("");
 const [confirmedTitle,setConfirmedTitle]=useState<string|null>(null);
 const [reviews,setReviews]=useState<Record<string,Detail>>({}),[selected,setSelected]=useState<string[]>([]),[opened,setOpened]=useState<string|null>(null),[stop,setStop]=useState(false),[progress,setProgress]=useState("");
 useEffect(()=>()=>{generation.current++;},[]);
 async function load(offsets?:Record<string,number>){
  if(lock.current)return;
  const n=++generation.current;lock.current=true;setBusy(true);setErr("");
  try{
   const {data,error}=await supabase.functions.invoke("edo-lite-archive",{body:{action:"metadata",...(offsets?{offsets}:{})}});
   if(error)throw Error(await edoInvokeErrorMessage(error));
   if(!validArchiveReport(data))throw Error("Ответ архива не подтверждён");
   if(n===generation.current){setReport(data);setReviews({});setSelected([]);setOpened(null);setStop(false);setTriage(null);setNightFeed(null);setNightIssue("");setConfirmedTitle(null);}
   if(data.wholeHistory){try{const response=await supabase.functions.invoke("edo-audit-review-feed",{body:{action:"audit_feed"}});if(n===generation.current){if(!response.error&&validNightFeed(response.data))setNightFeed(response.data);else setNightIssue("Аудиторская сверка пока недоступна.");}}catch{if(n===generation.current)setNightIssue("Аудиторская сверка пока недоступна.");}}
   if(data.wholeHistory){const result=await supabase.functions.invoke("edo-crpt-november-review",{body:{action:"triage"}});if(n===generation.current&&!result.error)setTriage(result.data);}
   if(data.wholeHistory){const signed=data.documents.filter((d:Doc)=>d.direction==="incoming"&&d.type===524&&d.date==="2026-11-30"&&/ОПЕРАТОР-ЦРПТ/i.test(d.businessName||"")&&[4,61].includes(d.status??-1)&&typeof d.documentKey==="string");
    if(signed.length===1){const r=await supabase.functions.invoke("edo-crpt-november-pilot",{body:{action:"status",documentKey:signed[0].documentKey}});if(n===generation.current&&!r.error&&["provider_confirmed","provider_confirmed_archive","provider_signed_archive"].includes(r.data?.status))setConfirmedTitle(r.data.status==="provider_signed_archive"?"УПД Б2793354 подписан в ЭДО · титул дополнительно сверяется":"УПД Б2793354 подписан в ЭДО · подтверждено");}
   }
  }catch(e){if(n===generation.current){setErr(e instanceof Error?e.message:"Архив недоступен");setAuthStatusRequest(x=>x+1)}}
  finally{lock.current=false;if(n===generation.current){setBusy(false);if(renewAfterLock.current){renewAfterLock.current=false;void load()}}}
 }
 async function reloadAfterAuth(){window.dispatchEvent(new Event("erp:signature-updated"));if(lock.current){renewAfterLock.current=true;return}await load()}
 useEffect(()=>{if(!autoLoad)return;const timer=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(timer)},[autoLoad]);
 const show=(x:Doc)=>(filter==="all"||x.party===filter)&&(direction==="all"||x.direction===direction);
 const pending=(report?.documents||[]).filter(available).sort((a,b)=>Number(b.party==="Ozon")-Number(a.party==="Ozon"));
 const groups=classifyPending(report?.documents||[],triage);
 const routes=signableCandidates(groups,report?.wholeHistory?report.documents:[],nightFeed);
 const signable=readyTitleCandidates(routes,sharedTitleReplies(nightFeed));
 const prepKeys=report?.wholeHistory?preparationOnlyKeys(report.documents,nightFeed):[];
 const manualKeys=report?.wholeHistory?signatureOnlyKeys(report.documents,nightFeed):[];
 const titleRefreshKeys=new Set<string>(); // Route eligibility cannot establish expiry or renewability.
 const triageRows=new Map([...groups.reconciled,...groups.hold].map(x=>[x.doc.documentKey,x]));
 const signableKeys=new Set(signable.map(x=>x.documentKey));
 const currentReadiness=archiveAuthorized===true&&!err&&!stop&&!busy;
 const visualReady=(d:Doc|undefined|null)=>!!d&&currentReadiness&&signableKeys.has(d.documentKey||"")&&[3,13].includes(d.status??-1)&&d.closedPackage!==true&&d.titleSigned!==true;
 const numberOf=(d:Doc)=>reviews[d.documentKey||""]?.content?.number||signable.find(c=>c.documentKey===d.documentKey)?.number||triageRows.get(d.documentKey)?.reason.match(/УПД (\d+)/)?.[1]||d.number||"";
 const valueOf=(d:Doc,key:string):string|number=>key==="number"?numberOf(d):key==="party"?d.businessName||d.party:key==="amount"?([520,524].includes(d.type??-1)&&/^\d+$/.test(d.totalPriceSource||"")?Number(d.totalPriceSource):0):key==="type"?d.typeLabel:key==="status"?d.statusLabel:key==="direction"?d.direction:d.date||d.createdDate||"";
 const visible=(report?.documents||[]).filter(d=>show(d)&&(statusFilter==="all"||statusFilter==="pending"&&d.needsOurSignature||statusFilter==="ready"&&signableKeys.has(d.documentKey||"")||statusFilter==="signed"&&[4,61].includes(d.status??-1)||statusFilter==="hold"&&d.needsOurSignature&&!signableKeys.has(d.documentKey||""))&&(!search.trim()||[numberOf(d),d.businessName,d.typeLabel,d.date,triageRows.get(d.documentKey)?.reason].some(v=>String(v||"").toLocaleLowerCase("ru").includes(search.trim().toLocaleLowerCase("ru"))))).sort((a,b)=>{const x=valueOf(a,sort.key),y=valueOf(b,sort.key);const result=typeof x==="number"&&typeof y==="number"?x-y:String(x).localeCompare(String(y),"ru",{numeric:true});return sort.asc?result:-result});
 function sortBy(key:string){setSort(p=>({key,asc:p.key===key?!p.asc:key!=="date"&&key!=="amount"}))}
 const sortHead=(key:string,title:string)=><button type="button" className="edo-archive__sort" onClick={()=>sortBy(key)}>{title}{sort.key===key?(sort.asc?" ↑":" ↓"):""}</button>;
 const selectedReady=signable.filter(c=>selected.includes(c.documentKey));
 function openBatch(keys:string[]){if(authBusy||!signable.length)return;setBatchKeys(keys);setBatchOpen(true)}
 function statusText(d:Doc){const audit=report?.wholeHistory?nightMatch(d,report.documents,nightFeed):null;return visualReady(d)?"Готов к подписи":manualKeys.includes(d.documentKey||"")?"Титул подготовлен · проверить":prepKeys.includes(d.documentKey||"")?"Доступна подготовка титула":audit?.journalProjection?.readOnly===true&&audit.journalProjection.state==="uncertain"?"Статус не определён · нужна сверка":titleRefreshKeys.has(d.documentKey||"")?"Требуется обновить титул":signableKeys.has(d.documentKey||"")?"Требуется проверка":audit?.sourceKind==="act"&&d.needsOurSignature?"Подписание отдельно":d.needsOurSignature?"Требуется проверка":d.statusLabel}

 const closeDocument=()=>{if(!signatureBusy)setOpened(null)};
 useEffect(()=>{const d=dialogRef.current;if(opened&&d&&!d.open)d.showModal();else if(!opened&&d?.open)d.close();},[opened]);
 const reviewLabel=(x:Detail)=>!x.content?"Содержание не получено":x.content.identityVerified===true?"Содержание получено · номер совпал":"Содержание получено · номер требует сверки";
 async function review(keys:string[]){
  if(lock.current||authBusy||stop||!keys.length)return;
  const actual=[...new Set(keys)].filter(k=>report?.documents.some(d=>d.documentKey===k&&d.direction==="incoming"));
  if(!actual.length)return;
  if(actual.length===1)setOpened(actual[0]);
  const n=++generation.current;lock.current=true;setBusy(true);setErr("");
  try{
   for(let i=0;i<actual.length;i++){
    if(n!==generation.current)break;
    const key=actual[i];setProgress("Проверка "+(i+1)+" из "+actual.length);
    const {data,error}=await supabase.functions.invoke("edo-lite-archive",{body:{action:"detail",documentKey:key}});
    if(error)throw Error(await edoInvokeErrorMessage(error));
    if(data?.readOnly!==true||data?.metadata?.documentKey!==key||typeof data?.metadata?.needsOurSignature!=="boolean"||!(data.content===null||typeof data.content==="object"))throw Error("Ответ выбранного документа не подтверждён");
    if(n!==generation.current)break;
    setReviews(prev=>({...prev,[key]:data}));
    if(data.integrityStop===true){setStop(true);setErr(data.reason||"Проверка остановлена");break;}
    if(i<actual.length-1)await new Promise(resolve=>window.setTimeout(resolve,800));
   }
  }catch(e){if(n===generation.current){setStop(true);setErr(e instanceof Error?e.message:"Проверка остановлена");setAuthStatusRequest(x=>x+1)}}
  finally{lock.current=false;if(n===generation.current){setBusy(false);setProgress("");if(renewAfterLock.current){renewAfterLock.current=false;void load()}}}
 }
 function openDocument(key:string){if(lock.current||signatureBusy||authBusy)return;setOpened(key);if(!reviews[key]&&report?.documents.find(d=>d.documentKey===key)?.direction==="incoming")void review([key]);}
 function toggle(key:string){setSelected(prev=>prev.includes(key)?prev.filter(x=>x!==key):[...prev,key])}
 function actions(d:Doc){const k=d.documentKey;if(!hasKey(d)||!k)return null;return <button type="button" disabled={busy||signatureBusy||authBusy} onClick={()=>openDocument(k)}>Открыть</button>}
 function selection(d:Doc){const k=d.documentKey;return available(d)&&k?<input aria-label={"Выбрать документ "+(numberOf(d)||d.date||"")} type="checkbox" disabled={busy||stop||authBusy} checked={selected.includes(k)} onChange={()=>toggle(k)}/>:null}
 const current=opened?reviews[opened]:null;
 const selectedMeta=opened?report?.documents.find(d=>d.documentKey===opened):null;
 const verdict=opened?[...groups.reconciled,...groups.hold].find(x=>x.doc.documentKey===opened):null;
 const isReconciled=!!opened&&groups.reconciled.some(x=>x.doc.documentKey===opened);
 const next=nextArchiveOffsets(report);
 const night=report?.wholeHistory&&selectedMeta?nightMatch(selectedMeta,report.documents,nightFeed,current?.content?.number):null;
 return <section className="edo-archive" aria-label="Архив ЭДО Лайт">
  <div className="edo-archive__head"><div><h2>Архив ЭДО Лайт</h2><p>Входящие и исходящие документы. Подпись доступна после сверки оригинала.</p></div>
   <button type="button" disabled={busy||authBusy} onClick={()=>void load()}>{busy?"Загрузка…":report?"Обновить историю":"Загрузить историю"}</button></div>
  <EdoConnection compact authEnabled={authEnabled} disabled={busy||signatureBusy||batchOpen||!!opened} refreshRequest={authStatusRequest} onBusyChange={setAuthBusy} onStatusChange={setArchiveAuthorized} onRenewed={reloadAfterAuth}/>
  <Suspense fallback={null}><EdoHistoricalOutgoingReview disabled={busy||authBusy||signatureBusy||batchOpen||!!opened}/></Suspense>
  {err&&<p role="alert" className="edo-archive__warn">{err}{report?" · На экране предыдущий результат.":""}</p>}
  {!report&&<p role="status">{busy?"Получаем историю из ЭДО Лайт…":"Нажмите «Загрузить историю», чтобы получить список."}</p>}
  {report&&<>
   <p role="status" className={report.wholeHistory?"":"edo-archive__warn"}>{archiveCompleteness(report)}. {report.wholeHistory?"Всего":"В этой части"}: {report.total}, Ozon: {report.ozon}. Входящие со статусом «требуется подпись»: {report.needsOurSignature}. Это не проверка готовности к подписи.</p>
   {nightIssue&&<small>{nightIssue}</small>}
   <EdoNightPackage report={report} feed={nightFeed} disabled={busy||authBusy||signatureBusy||batchOpen||!!opened||stop} onOpenArchive={openDocument} signableKeys={signable.map(c=>c.documentKey)} titleRefreshKeys={[...titleRefreshKeys]} preparationKeys={prepKeys} manualSignatureKeys={manualKeys} current={currentReadiness} onOpenSigning={openBatch}/>
   {confirmedTitle&&<p role="status" className="edo-archive__signed-confirmation">✓ {confirmedTitle}</p>}
   {Object.entries(report.results).map(([d,p])=><small key={d}>{dir(d)}: {p.chains} цепочек · {p.complete?"конец списка":p.issue||"есть ещё страницы"}</small>)}
   <div className="edo-archive__filters"><label>Контрагент<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="Ozon">Ozon</option><option value="all">Все контрагенты</option><option value="Другой контрагент">Другие</option><option value="Не определён">Не определён</option></select></label>
    <label>Направление<select value={direction} onChange={e=>setDirection(e.target.value)}><option value="all">Все</option><option value="incoming">Входящие</option><option value="outgoing">Исходящие</option></select></label></div>
   <div className="edo-archive__toolbar"><label>Статус<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">Все документы</option><option value="pending">На подпись ({pending.length})</option><option value="ready">Готовы к подписи ({signable.length})</option><option value="hold">Требуют проверки ({pending.length-signable.length})</option><option value="signed">Подписанные</option></select></label><label>Поиск<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Номер, контрагент, вид" /></label><label className="edo-archive__mobile-sort">Сортировка<select value={sort.key} onChange={e=>sortBy(e.target.value)}><option value="date">Дата</option><option value="number">Номер</option><option value="party">Контрагент</option><option value="type">Тип</option><option value="amount">Сумма</option><option value="status">Статус</option></select></label><button type="button" onClick={()=>setSort(p=>({...p,asc:!p.asc}))}>{sort.asc?"↑":"↓"}</button></div>
   {pending.length>0&&<div className="edo-archive__table-actions"><button type="button" disabled={busy||authBusy||!signable.length} className="edo-archive__primary" onClick={()=>openBatch(signable.map(c=>c.documentKey))}>Подписать готовые ({signable.length})</button><button type="button" disabled={busy||authBusy||!selectedReady.length} onClick={()=>openBatch(selectedReady.map(c=>c.documentKey))}>Подписать выбранные ({selectedReady.length})</button><button type="button" disabled={busy||authBusy||!selected.length} onClick={()=>void review(selected)}>Проверить выбранные ({selected.length})</button><button type="button" disabled={busy||authBusy||!selected.length} onClick={()=>setSelected([])}>Снять выбор</button>{progress&&<small role="status">{progress}</small>}{stop&&<small role="alert">Проверка остановлена. Обновите историю.</small>}</div>}
   {opened&&<dialog ref={dialogRef} className="edo-archive__modal" aria-labelledby="edo-document-modal-title" onCancel={e=>{e.preventDefault();closeDocument()}} onClick={e=>{if(e.target===e.currentTarget)closeDocument()}}><div className="edo-archive__modal-shell"><header className="edo-archive__modal-header"><div><small>{selectedMeta?.direction==="outgoing"?"Исходящий":"Входящий"} документ · {selectedMeta?.date||"Дата неизвестна"}</small><h2 id="edo-document-modal-title">{current?.content?.number?(selectedMeta?.type===524||selectedMeta?.type===520?"УПД № ":"Документ № ")+current.content.number:selectedMeta?.typeLabel||"Документ ЭДО"}</h2><b>{selectedMeta?.businessName||selectedMeta?.party}</b></div><button aria-label="Закрыть документ" type="button" disabled={signatureBusy} onClick={closeDocument}>✕</button></header><div className="edo-archive__modal-body">{verdict&&<div className={"edo-archive__verdict "+(visualReady(selectedMeta)?"edo-archive__verdict--ok":"edo-archive__verdict--hold")}><b>{visualReady(selectedMeta)?"Готов к подписи":selectedMeta?statusText(selectedMeta):"Требуется проверка"}</b>{isReconciled&&<small>Начисления сверены</small>}<p>{verdict.reason}</p></div>}{!current?<div role="status" className="edo-archive__detail">{selectedMeta?.direction==="outgoing"?<><b>{selectedMeta.typeLabel} · {selectedMeta.statusLabel}</b><p>№ {numberOf(selectedMeta)||"не передан оператором"}</p>{selectedMeta.party==="Ozon"&&selectedMeta.type===520&&selectedMeta.status===13&&selectedMeta.date==="2026-09-10"&&selectedMeta.totalPriceSource==="20490000"&&selectedMeta.documentKey?<EdoPdfReview key={"outgoing-"+selectedMeta.documentKey} action="outgoing_exact" documentKey={selectedMeta.documentKey} disabled={busy||stop} begin={()=>{if(lock.current||stop)return false;lock.current=true;setBusy(true);return true}} end={()=>{lock.current=false;setBusy(false)}} onIntegrityStop={message=>{setStop(true);setErr(message)}}/>:<small>Исходящий документ. Содержимое пока доступно только в карточке ЭДО.</small>}</>:<>{busy?"Получаем содержание документа…":err||"Содержание недоступно."}{!busy&&<button type="button" onClick={()=>void review([opened])}>Повторить чтение</button>}</>}</div>:<section className="edo-archive__detail" aria-label="Разбор документа"><div className="edo-archive__meta"><p>Статус: {current.metadata.statusLabel}</p><p>{current.metadata.date||"Дата неизвестна"}</p></div>{typeReason(current.metadata)&&<p className="edo-archive__warn">{typeReason(current.metadata)}</p>}{current.content&&<p className={current.content.identityVerified===true?"":"edo-archive__warn"} role="status">{isReconciled&&current.content.number?"Номер из оригинала: "+current.content.number+". Сверка исходного файла выполняется отдельно.":manualKeys.includes(current.metadata.documentKey||"")&&night&&historicalManualProfile(night)?"Номер списка отличается; исходный УПД № "+historicalManualProfile(night)!.number+" подтверждён отдельной сверкой. Общая проверка номера списка остаётся несогласованной; юридическую готовность проверяет защищённый маршрут ниже.":reviewLabel(current)+(current.reason?" · "+current.reason:"")}</p>}
   {!current.content?<><p>Сумма из списка (единица не подтверждена): {current.metadata.totalPriceSource||"—"}; НДС: {current.metadata.totalVatSource||"—"}</p><p>{current.reason||"Содержание не подтверждено"}</p>{current.archiveMetadata?.fileTypes&&<div><b>Состав архива ({current.archiveMetadata.entryCount??"—"})</b>{Object.entries(current.archiveMetadata.fileTypes).filter(([,n])=>n>0).map(([k,n])=><p key={k}>{fileTypeLabels[k]||"Другой файл"}: {n}</p>)}<small>Файл не распознан как поддерживаемый УПД. Никакой подписи.</small></div>}</>:<><div className="edo-archive__amount"><small>Итого по документу</small><strong>{current.content.totalAmount||"—"} {current.content.currency==="643"?"₽":current.content.currency||""}</strong><small>Включая НДС: {current.content.vatAmount||"—"}</small></div><Marking value={current.content.markingAggregate} fallback={current.content.markingCount}/><p>Операция: {current.content.operation||"не указана"}</p>{current.content.bases.map((b,i)=><p key={i}>Основание: {[b.name,b.number,b.date].filter(Boolean).join(" · ")||"не указано"}</p>)}<div className="edo-archive__goods">{current.content.goods.map((g,i)=><div key={i}><b>{g.name}</b><small>Количество: {g.quantity||"—"} · Цена: {g.unitPrice||"—"} · Сумма: {g.total||"—"}</small><Marking value={g.marking} fallback={g.markingCount}/>{g.nameRedacted&&<small>Название частично скрыто; показана категория, не точное наименование.</small>}</div>)}</div></>}
   {current.metadata.documentKey&&groups.reconciled.some(x=>x.doc.documentKey===current.metadata.documentKey&&x.signatureFlow==="crpt_november")&&<EdoExactSourceReview key={"source-"+current.metadata.documentKey} documentKey={current.metadata.documentKey} disabled={busy||stop} onBusyChange={setSignatureBusy}/>}
   {current.metadata.documentKey&&current.content?.number==="149488821"&&groups.reconciled.some(x=>x.doc.documentKey===current.metadata.documentKey&&x.signatureFlow==="ozon_fine_fit")&&<EdoExactSourceReview flow="ozon_november" key={"source-ozon-"+current.metadata.documentKey} documentKey={current.metadata.documentKey} disabled={busy||stop} onBusyChange={setSignatureBusy}/>}
   {current.metadata.documentKey&&current.content?.number==="127081057"&&groups.reconciled.some(x=>x.doc.documentKey===current.metadata.documentKey&&x.signatureFlow==="ozon_fine_fit")&&<EdoExactSourceReview flow="ozon_october" key={"source-oct-"+current.metadata.documentKey} documentKey={current.metadata.documentKey} disabled={busy||stop} onBusyChange={setSignatureBusy}/>}
   {current.metadata.documentKey&&current.content?.number==="149406170"&&routes.some(x=>x.documentKey===current.metadata.documentKey&&x.profile==="shop_november")&&<EdoExactSourceReview flow="shop_november" key={"source-shop-nov-"+current.metadata.documentKey} documentKey={current.metadata.documentKey} disabled={busy||stop} onBusyChange={setSignatureBusy}/>}
   {current.metadata.documentKey&&current.content?.number==="126840101"&&routes.some(x=>x.documentKey===current.metadata.documentKey&&x.profile==="shop_october")&&<EdoExactSourceReview flow="shop_october" key={"source-shop-oct-"+current.metadata.documentKey} documentKey={current.metadata.documentKey} disabled={busy||stop} onBusyChange={setSignatureBusy}/>}
   {current.metadata.documentKey&&current.content?.number&&["149406170","126840101"].includes(current.content.number)&&groups.reconciled.some(x=>x.doc.documentKey===current.metadata.documentKey&&x.signatureFlow==="ozon_shop_joy")&&<EdoFineFitSourceReview key={"shop-joy-"+current.metadata.documentKey} number={current.content.number} documentKey={current.metadata.documentKey} disabled={busy||stop}/>}
   {night?.sourceKind==="return"&&!visualReady(current.metadata)&&<p role="status" className="edo-archive__warn">Актуальность титула требует проверки. Возвраты обрабатываются только целой подтверждённой группой; индивидуальное обновление и подпись недоступны до подключения общего маршрута. Оригиналы можно проверить отдельно.</p>}
   {night&&historicalManualProfile(night)&&current.metadata.documentKey&&<EdoExactSourceReview key={'historical-'+current.metadata.documentKey} documentKey={current.metadata.documentKey} historicalProfile={historicalManualProfile(night)!} preparationScopeAllowed={prepKeys.includes(current.metadata.documentKey)} signatureScopeAllowed={manualKeys.includes(current.metadata.documentKey)} disabled={busy||stop} onBusyChange={setSignatureBusy}/>}
   {night&&current.metadata.documentKey&&<EdoNightSourceReview key={"night-"+current.metadata.documentKey} row={night} documentKey={current.metadata.documentKey} disabled={busy||stop}/>}
   <small>Разбор не означает согласие с поставкой и не подтверждает юридическую готовность к подписи.</small>{current.metadata.documentKey&&<EdoPdfReview key={"pdf-"+current.metadata.documentKey} documentKey={current.metadata.documentKey} disabled={busy||stop} begin={()=>{if(lock.current||stop)return false;lock.current=true;setBusy(true);return true}} end={()=>{lock.current=false;setBusy(false)}} onIntegrityStop={message=>{setStop(true);setErr(message)}}/>}</section>}</div><footer className="edo-archive__modal-footer"><small>{signatureBusy?"Действие с электронной подписью выполняется…":"Подпись — только после подтверждения владельцем."}</small><button type="button" disabled={signatureBusy} onClick={closeDocument}>Закрыть</button></footer></div></dialog>}
   <div className="edo-archive__list-head"><b>Документы ({visible.length} из {report.total})</b><small>Нажмите заголовок столбца для сортировки.</small></div>
   {!visible.length?<p>По выбранным фильтрам документов нет.</p>:<><div className="edo-archive__table-scroll"><table className="edo-archive__table"><thead><tr><th><input type="checkbox" aria-label="Выбрать все видимые готовые к подписи" checked={visible.some(d=>signableKeys.has(d.documentKey||""))&&visible.filter(d=>signableKeys.has(d.documentKey||"")).every(d=>selected.includes(d.documentKey!))} onChange={e=>{const ks=visible.filter(d=>signableKeys.has(d.documentKey||"")).map(d=>d.documentKey!);setSelected(p=>e.target.checked?[...new Set([...p,...ks])]:p.filter(k=>!ks.includes(k)))}}/></th><th>{sortHead("direction","Направление")}</th><th>{sortHead("date","Дата")}</th><th>{sortHead("number","Номер")}</th><th>{sortHead("type","Тип")}</th><th>{sortHead("party","Контрагент")}</th><th>{sortHead("amount","Сумма по ЭДО")}</th><th>{sortHead("status","Статус")}</th><th>Действие</th></tr></thead><tbody>{visible.map((d,i)=><tr key={d.documentKey||i}><td>{selection(d)}</td><td>{dir(d.direction)}</td><td>{d.date||d.createdDate||"—"}</td><td>{numberOf(d)||"—"}</td><td>{d.typeLabel}</td><td>{d.businessName||d.party}</td><td>{[520,524].includes(d.type??-1)&&/^\d+$/.test(d.totalPriceSource||"")?(Number(d.totalPriceSource)/100).toLocaleString("ru-RU",{minimumFractionDigits:2})+" ₽":"—"}</td><td><span className={"edo-archive__status "+(visualReady(d)?"edo-archive__status--ready":d.needsOurSignature?"edo-archive__status--hold":"")}>{statusText(d)}</span></td><td>{actions(d)}</td></tr>)}</tbody></table></div><div className="edo-archive__docs">{visible.map((d,i)=><article key={d.documentKey||i} data-tone={visualReady(d)?"ok":d.needsOurSignature?"hold":"neutral"}><div className="edo-archive__mobile-row">{selection(d)}<b>{d.typeLabel} {numberOf(d)?"№ "+numberOf(d):""}</b>{actions(d)}</div><span>{d.date||d.createdDate||"Дата неизвестна"} · {d.businessName||d.party}</span><small>{dir(d.direction)} · {statusText(d)}</small></article>)}</div></>}
   {next&&<button type="button" disabled={busy||authBusy} onClick={()=>void load(next)}>{busy?"Загрузка…":"Следующая часть истории"}</button>}
   <p><small>При открытии запрашивается безопасный разбор документа. Сырые КИЗ, подписи и персональные данные не отображаются. Подписание доступно только у заранее проверенных документов, после вашего подтверждения.</small></p>
  </>}
  {batchOpen&&signable.length>0&&<EdoBatchSigning candidates={signable} initialSelected={batchKeys} onClose={()=>{setBatchOpen(false);void load()}}/>}
 </section>
}
