import {useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import {edoInvokeErrorMessage} from "./edoInvokeError.mjs";
import {archiveCompleteness,nextArchiveOffsets,validArchiveReport} from "./edoArchiveView.mjs";
import "./edo-archive.css";
type Doc={direction:string;party:string;type:number|null;status:number|null;typeLabel:string;statusLabel:string;date:string|null;createdDate:string|null;number:string|null;needsOurSignature:boolean};
type Group=Doc&{count:number};
type Part={startOffset:number;nextOffset:number|null;complete:boolean;issue:string|null;pages:number;chains:number};
type Report={readOnly:true;complete:boolean;wholeHistory:boolean;total:number;ozon:number;needsOurSignature:number;results:Record<string,Part>;documents:Doc[];groups:Group[]};
const dir=(d:string)=>d==="incoming"?"Входящие":d==="outgoing"?"Исходящие":"Неизвестное направление";
export default function EdoArchivePanel(){
 const [report,setReport]=useState<Report|null>(null),[busy,setBusy]=useState(false),[err,setErr]=useState(""),[filter,setFilter]=useState("Ozon"),[direction,setDirection]=useState("all");
 const lock=useRef(false),generation=useRef(0);
 useEffect(()=>()=>{generation.current++;},[]);
 async function load(offsets?:Record<string,number>){
  if(lock.current)return;
  const n=++generation.current;lock.current=true;setBusy(true);setErr("");
  try{
   const {data,error}=await supabase.functions.invoke("edo-lite-archive",{body:{action:"metadata",...(offsets?{offsets}:{})}});
   if(error)throw Error(await edoInvokeErrorMessage(error));
   if(!validArchiveReport(data))throw Error("Ответ архива не подтверждён");
   if(n===generation.current)setReport(data);
  }catch(e){if(n===generation.current)setErr(e instanceof Error?e.message:"Архив недоступен");}
  finally{lock.current=false;if(n===generation.current)setBusy(false)}
 }
 const show=(x:Doc)=>(filter==="all"||x.party===filter)&&(direction==="all"||x.direction===direction);
 const next=nextArchiveOffsets(report);
 return <section className="edo-archive" aria-label="Архив ЭДО Лайт">
  <div className="edo-archive__head"><div><h2>Архив ЭДО Лайт</h2><p>Входящие и исходящие документы, все папки. Только просмотр.</p></div>
   <button type="button" disabled={busy} onClick={()=>void load()}>{busy?"Загрузка…":report?"Обновить историю":"Загрузить историю"}</button></div>
  {err&&<p role="alert" className="edo-archive__warn">{err}{report?" · На экране предыдущий результат.":""}</p>}
  {!report&&<p role="status">{busy?"Получаем историю из ЭДО Лайт…":"Нажмите «Загрузить историю», чтобы получить список."}</p>}
  {report&&<>
   <p role="status" className={report.wholeHistory?"":"edo-archive__warn"}>{archiveCompleteness(report)}. {report.wholeHistory?"Всего":"В этой части"}: {report.total}, Ozon: {report.ozon}. Входящие со статусом «требуется подпись»: {report.needsOurSignature}. Это не проверка готовности к подписи.</p>
   {Object.entries(report.results).map(([d,p])=><small key={d}>{dir(d)}: {p.chains} цепочек · {p.complete?"конец списка":p.issue||"есть ещё страницы"}</small>)}
   <div className="edo-archive__filters"><label>Контрагент<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="Ozon">Ozon</option><option value="all">Все контрагенты</option><option value="Другой контрагент">Другие</option><option value="Не определён">Не определён</option></select></label>
    <label>Направление<select value={direction} onChange={e=>setDirection(e.target.value)}><option value="all">Все</option><option value="incoming">Входящие</option><option value="outgoing">Исходящие</option></select></label></div>
   <div className="edo-archive__groups" aria-label="Сводка по типам и статусам">{report.groups.filter(show).map((g,i)=><div key={i}><b>{g.count} · {g.typeLabel}{g.type!==null?" ("+g.type+")":""}</b><small>{g.party} · {dir(g.direction)} · {g.statusLabel}{g.status!==null?" ("+g.status+")":""}</small></div>)}</div>
   <details open><summary>Документы ({report.documents.filter(show).length})</summary>
    {report.documents.filter(show).length===0?<p>В загруженной части нет документов по этому фильтру.</p>:<><table className="edo-archive__table"><thead><tr><th>Направление</th><th>Дата</th><th>Номер</th><th>Тип</th><th>Контрагент</th><th>Статус</th></tr></thead><tbody>{report.documents.filter(show).map((d,i)=><tr key={i}><td>{dir(d.direction)}</td><td>{d.date||d.createdDate||"—"}</td><td>{d.number||"—"}</td><td>{d.typeLabel}</td><td>{d.party}</td><td className={d.needsOurSignature?"edo-archive__warn":""}>{d.statusLabel}{d.status!==null?" ("+d.status+")":""}{d.needsOurSignature&&<small className="edo-archive__pending">Требуется отдельная проверка</small>}</td></tr>)}</tbody></table><div className="edo-archive__docs">{report.documents.filter(show).map((d,i)=><article key={i}><b>{d.typeLabel}</b><span>{d.number?"№ "+d.number+" · ":""}{d.date||d.createdDate||"Дата неизвестна"}</span><small>{d.party} · {dir(d.direction)}</small><small className={d.needsOurSignature?"edo-archive__warn":""}>{d.statusLabel}{d.status!==null?" ("+d.status+")":""}</small>{d.needsOurSignature&&<small>Требуется отдельная проверка</small>}</article>)}</div></>}
   </details>
   {next&&<button type="button" disabled={busy} onClick={()=>void load(next)}>{busy?"Загрузка…":"Следующая часть истории"}</button>}
   <p><small>Содержимое, КИЗ и персональные данные не загружаются. Подписание, квитанции и отправка здесь недоступны.</small></p>
  </>}
 </section>
}
