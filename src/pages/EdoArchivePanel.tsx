import {useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import {edoInvokeErrorMessage} from "./edoInvokeError.mjs";
import {archiveCompleteness,nextArchiveOffsets,validArchiveReport} from "./edoArchiveView.mjs";
import "./edo-archive.css";
import EdoPdfReview from "./EdoPdfReview";
import EdoExactSourceReview from "./EdoExactSourceReview";
import EdoFineFitSourceReview from "./EdoFineFitSourceReview";
import {classifyPending} from "./edoTriage.mjs";
type TypeShape={kind:string;length?:number;numericTrimmed?:number|null};
type Marker={kiz?:number;package?:number;transport?:number;volumetric?:number;gtin?:number;media?:number;stateSystems?:number;accountingUnits?:number};
type Doc={direction:string;party:string;businessName?:string|null;typeDiagnostic?:{entry?:TypeShape;groupSameDocument?:boolean;groupKnownCode?:number|null};type:number|null;status:number|null;typeLabel:string;statusLabel:string;date:string|null;createdDate:string|null;number:string|null;needsOurSignature:boolean;documentKey?:string;totalPriceSource?:string|null;totalVatSource?:string|null;closedPackage?:boolean};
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
const available=(d:Doc)=>d.direction==="incoming"&&d.needsOurSignature&&typeof d.documentKey==="string"&&/^[0-9a-f]{64}$/.test(d.documentKey);
const dir=(d:string)=>d==="incoming"?"Входящие":d==="outgoing"?"Исходящие":"Неизвестное направление";
export default function EdoArchivePanel({autoLoad=false}:{autoLoad?:boolean}={}){
 const [report,setReport]=useState<Report|null>(null),[busy,setBusy]=useState(false),[err,setErr]=useState(""),[filter,setFilter]=useState("all"),[direction,setDirection]=useState("all");
 const lock=useRef(false),generation=useRef(0),dialogRef=useRef<HTMLDialogElement|null>(null);
 const [signatureBusy,setSignatureBusy]=useState(false);
 const [triage,setTriage]=useState<unknown>(null);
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
   if(n===generation.current){setReport(data);setReviews({});setSelected([]);setOpened(null);setStop(false);setTriage(null);setConfirmedTitle(null);}
   if(data.wholeHistory){const result=await supabase.functions.invoke("edo-crpt-november-review",{body:{action:"triage"}});if(n===generation.current&&!result.error)setTriage(result.data);}
   if(data.wholeHistory){const signed=data.documents.filter((d:Doc)=>d.direction==="incoming"&&d.type===524&&d.date==="2026-11-30"&&/ОПЕРАТОР-ЦРПТ/i.test(d.businessName||"")&&[4,61].includes(d.status??-1)&&typeof d.documentKey==="string");
    if(signed.length===1){const r=await supabase.functions.invoke("edo-crpt-november-pilot",{body:{action:"status",documentKey:signed[0].documentKey}});if(n===generation.current&&!r.error&&["provider_confirmed","provider_confirmed_archive","provider_signed_archive"].includes(r.data?.status))setConfirmedTitle(r.data.status==="provider_signed_archive"?"УПД Б2793354 подписан в ЭДО · титул дополнительно сверяется":"УПД Б2793354 подписан в ЭДО · подтверждено");}
   }
  }catch(e){if(n===generation.current)setErr(e instanceof Error?e.message:"Архив недоступен");}
  finally{lock.current=false;if(n===generation.current)setBusy(false)}
 }
 useEffect(()=>{if(!autoLoad)return;const timer=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(timer)},[autoLoad]);
 const show=(x:Doc)=>(filter==="all"||x.party===filter)&&(direction==="all"||x.direction===direction);
 const pending=(report?.documents||[]).filter(available).sort((a,b)=>Number(b.party==="Ozon")-Number(a.party==="Ozon"));
 const groups=classifyPending(report?.documents||[],triage);
 const reviewStats=Object.values(reviews).reduce((a,x)=>{if(!x.content)a.unread++;else if(x.content.identityVerified===true)a.matched++;else a.mismatch++;return a;},{matched:0,mismatch:0,unread:0});
 const closeDocument=()=>{if(!signatureBusy)setOpened(null)};
 useEffect(()=>{const d=dialogRef.current;if(opened&&d&&!d.open)d.showModal();else if(!opened&&d?.open)d.close();},[opened]);
 const reviewLabel=(x:Detail)=>!x.content?"Содержание не получено":x.content.identityVerified===true?"Содержание получено · номер совпал":"Содержание получено · номер требует сверки";
 async function review(keys:string[]){
  if(lock.current||stop||!keys.length)return;
  const actual=[...new Set(keys)].filter(k=>pending.some(d=>d.documentKey===k));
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
  }catch(e){if(n===generation.current){setStop(true);setErr(e instanceof Error?e.message:"Проверка остановлена");}}
  finally{lock.current=false;if(n===generation.current){setBusy(false);setProgress("");}}
 }
 function openDocument(key:string){if(lock.current||signatureBusy)return;setOpened(key);if(!reviews[key])void review([key]);}
 function toggle(key:string){setSelected(prev=>prev.includes(key)?prev.filter(x=>x!==key):[...prev,key])}
 function actions(d:Doc){const k=d.documentKey;if(!available(d)||!k)return null;return <div className="edo-archive__review-actions"><label><input type="checkbox" disabled={busy||stop} checked={selected.includes(k)} onChange={()=>toggle(k)}/> Выбрать</label><button type="button" disabled={busy||stop} onClick={()=>openDocument(k)}>Открыть</button>{reviews[k]&&<small className={reviews[k].content?.identityVerified===true?"":"edo-archive__warn"}>{reviewLabel(reviews[k])}</small>}</div>}
 const current=opened?reviews[opened]:null;
 const selectedMeta=opened?pending.find(d=>d.documentKey===opened):null;
 const verdict=opened?[...groups.reconciled,...groups.hold].find(x=>x.doc.documentKey===opened):null;
 const isReconciled=!!opened&&groups.reconciled.some(x=>x.doc.documentKey===opened);
 const next=nextArchiveOffsets(report);
 return <section className="edo-archive" aria-label="Архив ЭДО Лайт">
  <div className="edo-archive__head"><div><h2>Архив ЭДО Лайт</h2><p>Входящие и исходящие документы. Подпись доступна после сверки оригинала.</p></div>
   <button type="button" disabled={busy} onClick={()=>void load()}>{busy?"Загрузка…":report?"Обновить историю":"Загрузить историю"}</button></div>
  {err&&<p role="alert" className="edo-archive__warn">{err}{report?" · На экране предыдущий результат.":""}</p>}
  {!report&&<p role="status">{busy?"Получаем историю из ЭДО Лайт…":"Нажмите «Загрузить историю», чтобы получить список."}</p>}
  {report&&<>
   <p role="status" className={report.wholeHistory?"":"edo-archive__warn"}>{archiveCompleteness(report)}. {report.wholeHistory?"Всего":"В этой части"}: {report.total}, Ozon: {report.ozon}. Входящие со статусом «требуется подпись»: {report.needsOurSignature}. Это не проверка готовности к подписи.</p>
   {confirmedTitle&&<p role="status" className="edo-archive__signed-confirmation">✓ {confirmedTitle}</p>}
   {Object.entries(report.results).map(([d,p])=><small key={d}>{dir(d)}: {p.chains} цепочек · {p.complete?"конец списка":p.issue||"есть ещё страницы"}</small>)}
   <div className="edo-archive__filters"><label>Контрагент<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="Ozon">Ozon</option><option value="all">Все контрагенты</option><option value="Другой контрагент">Другие</option><option value="Не определён">Не определён</option></select></label>
    <label>Направление<select value={direction} onChange={e=>setDirection(e.target.value)}><option value="all">Все</option><option value="incoming">Входящие</option><option value="outgoing">Исходящие</option></select></label></div>
   {pending.length>0&&<section className="edo-archive__triage" aria-label="Готовность документов"><div className="edo-archive__triage-card edo-archive__triage-card--ok"><b>Сверено с учётом: {groups.reconciled.length}</b><small>Подпись выполняется отдельно после проверки исходного документа.</small>{groups.reconciled.map(({doc,reason},i)=><div key={i}><strong>{doc.businessName||doc.party} · {doc.date||"Дата неизвестна"}</strong><small>{reason}</small>{doc.documentKey&&<button disabled={busy||stop} onClick={()=>openDocument(doc.documentKey!)}>Открыть документ</button>}</div>)}</div><details className="edo-archive__triage-card edo-archive__triage-card--hold"><summary>Нужна проверка: {groups.hold.length}</summary><small>До сверки не подписывать.</small>{groups.hold.map(({doc,reason},i)=><div key={i}><strong>{doc.businessName||doc.party} · {doc.date||"Дата неизвестна"}</strong><small>{doc.typeLabel} · {reason}</small>{doc.documentKey&&<button disabled={busy||stop} onClick={()=>openDocument(doc.documentKey!)}>Открыть</button>}</div>)}</details></section>}
   {pending.length>0&&<section className="edo-archive__batch"><b>Разбор входящих на подпись: {Object.keys(reviews).length} из {pending.length}</b><p>Отметьте нужные документы галочками. Проверка читает оригиналы, не подписывает их.</p><p>Номер совпал: {reviewStats.matched} · номер требует сверки: {reviewStats.mismatch} · содержание не получено: {reviewStats.unread}. Готовность к подписи здесь не определяется.</p><div className="edo-archive__review-actions"><button type="button" disabled={busy||stop||!selected.length} onClick={()=>void review(selected)}>Проверить выбранные ({selected.length})</button><button type="button" disabled={busy||stop||!report.wholeHistory} onClick={()=>void review(pending.filter(x=>!reviews[x.documentKey!]).map(x=>x.documentKey!))}>Проверить все ({pending.length})</button></div>{progress&&<p role="status">{progress}</p>}{stop&&<p role="alert">Последовательная проверка остановлена. Сверьте статус и обновите историю.</p>}</section>}
   {opened&&<dialog ref={dialogRef} className="edo-archive__modal" aria-labelledby="edo-document-modal-title" onCancel={e=>{e.preventDefault();closeDocument()}} onClick={e=>{if(e.target===e.currentTarget)closeDocument()}}><div className="edo-archive__modal-shell"><header className="edo-archive__modal-header"><div><small>Входящий документ · {selectedMeta?.date||"Дата неизвестна"}</small><h2 id="edo-document-modal-title">{current?.content?.number?"УПД № "+current.content.number:selectedMeta?.typeLabel||"Документ ЭДО"}</h2><b>{selectedMeta?.businessName||selectedMeta?.party}</b></div><button aria-label="Закрыть документ" type="button" disabled={signatureBusy} onClick={closeDocument}>✕</button></header><div className="edo-archive__modal-body">{verdict&&<div className={"edo-archive__verdict "+(isReconciled?"edo-archive__verdict--ok":"edo-archive__verdict--hold")}><b>{isReconciled?"Начисления сверены":"Требуется проверка"}</b><p>{verdict.reason}</p></div>}{!current?<div role="status" className="edo-archive__detail">{busy?"Получаем содержание документа…":err||"Содержание недоступно."}{!busy&&<button type="button" onClick={()=>void review([opened])}>Повторить чтение</button>}</div>:<section className="edo-archive__detail" aria-label="Разбор документа"><div className="edo-archive__meta"><p>Статус: {current.metadata.statusLabel}</p><p>{current.metadata.date||"Дата неизвестна"}</p></div>{typeReason(current.metadata)&&<p className="edo-archive__warn">{typeReason(current.metadata)}</p>}{current.content&&<p className={current.content.identityVerified===true?"":"edo-archive__warn"} role="status">{isReconciled&&current.content.number?"Номер из оригинала: "+current.content.number+". Сверка исходного файла выполняется отдельно.":reviewLabel(current)+(current.reason?" · "+current.reason:"")}</p>}
   {!current.content?<><p>Сумма из списка (единица не подтверждена): {current.metadata.totalPriceSource||"—"}; НДС: {current.metadata.totalVatSource||"—"}</p><p>{current.reason||"Содержание не подтверждено"}</p>{current.archiveMetadata?.fileTypes&&<div><b>Состав архива ({current.archiveMetadata.entryCount??"—"})</b>{Object.entries(current.archiveMetadata.fileTypes).filter(([,n])=>n>0).map(([k,n])=><p key={k}>{fileTypeLabels[k]||"Другой файл"}: {n}</p>)}<small>Файл не распознан как поддерживаемый УПД. Никакой подписи.</small></div>}</>:<><div className="edo-archive__amount"><small>Итого по документу</small><strong>{current.content.totalAmount||"—"} {current.content.currency==="643"?"₽":current.content.currency||""}</strong><small>Включая НДС: {current.content.vatAmount||"—"}</small></div><Marking value={current.content.markingAggregate} fallback={current.content.markingCount}/><p>Операция: {current.content.operation||"не указана"}</p>{current.content.bases.map((b,i)=><p key={i}>Основание: {[b.name,b.number,b.date].filter(Boolean).join(" · ")||"не указано"}</p>)}<div className="edo-archive__goods">{current.content.goods.map((g,i)=><div key={i}><b>{g.name}</b><small>Количество: {g.quantity||"—"} · Цена: {g.unitPrice||"—"} · Сумма: {g.total||"—"}</small><Marking value={g.marking} fallback={g.markingCount}/>{g.nameRedacted&&<small>Название частично скрыто; показана категория, не точное наименование.</small>}</div>)}</div></>}
   {current.metadata.documentKey&&groups.reconciled.some(x=>x.doc.documentKey===current.metadata.documentKey&&x.signatureFlow==="crpt_november")&&<EdoExactSourceReview key={"source-"+current.metadata.documentKey} documentKey={current.metadata.documentKey} disabled={busy||stop} onBusyChange={setSignatureBusy}/>}
   {current.metadata.documentKey&&current.content?.number==="149488821"&&groups.reconciled.some(x=>x.doc.documentKey===current.metadata.documentKey&&x.signatureFlow==="ozon_fine_fit")&&<EdoExactSourceReview flow="ozon_november" key={"source-ozon-"+current.metadata.documentKey} documentKey={current.metadata.documentKey} disabled={busy||stop} onBusyChange={setSignatureBusy}/>}
   {current.metadata.documentKey&&current.content?.number==="127081057"&&groups.reconciled.some(x=>x.doc.documentKey===current.metadata.documentKey&&x.signatureFlow==="ozon_fine_fit")&&<EdoFineFitSourceReview key={"fine-fit-"+current.metadata.documentKey} number={current.content.number} documentKey={current.metadata.documentKey} disabled={busy||stop}/>}
   <small>Разбор не означает согласие с поставкой и не подтверждает юридическую готовность к подписи.</small>{current.metadata.documentKey&&<EdoPdfReview key={"pdf-"+current.metadata.documentKey} documentKey={current.metadata.documentKey} disabled={busy||stop} begin={()=>{if(lock.current||stop)return false;lock.current=true;setBusy(true);return true}} end={()=>{lock.current=false;setBusy(false)}} onIntegrityStop={message=>{setStop(true);setErr(message)}}/>}</section>}</div><footer className="edo-archive__modal-footer"><small>{signatureBusy?"Действие с электронной подписью выполняется…":"Подпись — только после подтверждения владельцем."}</small><button type="button" disabled={signatureBusy} onClick={closeDocument}>Закрыть</button></footer></div></dialog>}
   <div className="edo-archive__groups" aria-label="Сводка по типам и статусам">{report.groups.filter(show).map((g,i)=><div key={i}><b>{g.count} · {g.typeLabel}{g.type!==null?" ("+g.type+")":""}</b><small>{g.party} · {dir(g.direction)} · {g.statusLabel}{g.status!==null?" ("+g.status+")":""}</small></div>)}</div>
   <details open><summary>Документы ({report.documents.filter(show).length})</summary>
    {report.documents.filter(show).length===0?<p>В загруженной части нет документов по этому фильтру.</p>:<><table className="edo-archive__table"><thead><tr><th>Направление</th><th>Дата</th><th>Номер</th><th>Тип</th><th>Контрагент</th><th>Статус</th><th>Разбор</th></tr></thead><tbody>{report.documents.filter(show).map((d,i)=><tr key={i}><td>{dir(d.direction)}</td><td>{d.date||d.createdDate||"—"}</td><td>{d.number||"—"}</td><td>{d.typeLabel}{typeReason(d)&&<small className="edo-archive__pending">{typeReason(d)}</small>}</td><td>{d.businessName||d.party}</td><td className={d.needsOurSignature?"edo-archive__warn":""}>{d.statusLabel}{d.status!==null?" ("+d.status+")":""}{d.needsOurSignature&&<small className="edo-archive__pending">Требуется отдельная проверка</small>}</td><td>{actions(d)}</td></tr>)}</tbody></table><div className="edo-archive__docs">{report.documents.filter(show).map((d,i)=><article key={i}><b>{d.typeLabel}</b><span>{d.number?"№ "+d.number+" · ":""}{d.date||d.createdDate||"Дата неизвестна"}</span><small>{d.businessName||d.party} · {dir(d.direction)}</small>{typeReason(d)&&<small>{typeReason(d)}</small>}<small className={d.needsOurSignature?"edo-archive__warn":""}>{d.statusLabel}{d.status!==null?" ("+d.status+")":""}</small>{d.needsOurSignature&&<small>Требуется отдельная проверка</small>}{actions(d)}</article>)}</div></>}
   </details>
   {next&&<button type="button" disabled={busy} onClick={()=>void load(next)}>{busy?"Загрузка…":"Следующая часть истории"}</button>}
   <p><small>При открытии запрашивается безопасный разбор документа. Сырые КИЗ, подписи и персональные данные не отображаются. Подписание доступно только у заранее проверенных документов, после вашего подтверждения.</small></p>
  </>}
 </section>
}
