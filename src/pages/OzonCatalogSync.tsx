import { useRef, useState } from "react";
import { supabase } from "../supabase";

type Comparison={field:string;local:string;remote:string;state:string};
type Result={offer:string;ok:boolean;saved?:boolean;name?:string;kind?:string;images?:number;fields?:Comparison[];warnings?:string[];error?:string;category?:string};
const button={padding:"8px 12px",border:"1px solid #cbd5e1",borderRadius:8,background:"#fff",cursor:"pointer",fontWeight:600} as const;
const labels:Record<string,string>={name:"Название",description:"Описание",brand:"Бренд",barcode:"Штрихкод",gtin:"GTIN",tnved:"ТН ВЭД",color_name:"Цвет",size_name:"Размер",composition:"Состав"};
const stateLabels:Record<string,string>={empty:"Не заполнено в ERP",different:"Расхождение",same:"Совпадает"};
const display=(v:unknown)=>typeof v==="string"||typeof v==="number"?String(v):v===true?"Да":v===false?"Нет":v==null?"—":JSON.stringify(v);
function record(v:unknown):Record<string,unknown>{return v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};}
function validImage(v:unknown):v is string{return typeof v==="string"&&/^https:\/\/(?:[a-z0-9-]+\.)*(?:ozon\.ru|ozone\.ru|ozonusercontent\.com|ozoncdn\.com)(?::443)?\/[^\s\\]*$/i.test(v);}
function Comparisons({fields}:{fields:Comparison[]}){
 return <div style={{overflowX:"auto"}}><table style={{width:"100%",fontSize:13,borderCollapse:"collapse"}}><thead><tr><th>Поле</th><th>ERP</th><th>Ozon</th><th>Сверка</th></tr></thead><tbody>{fields.map(f=><tr key={f.field}>{[labels[f.field]||f.field,f.local||"—",f.remote,stateLabels[f.state]||f.state].map((v,i)=><td key={i} style={{padding:6,borderBottom:"1px solid #e2e8f0",overflowWrap:"anywhere",verticalAlign:"top"}}>{v}</td>)}</tr>)}</tbody></table></div>;
}
export function OzonSnapshot({snapshot}:{snapshot:Record<string,unknown>}){
 const info=record(snapshot.info),attrs=record(snapshot.attributes),category=record(snapshot.category),description=record(snapshot.description),certs=record(snapshot.certificates);
 const definitions=Array.isArray(snapshot.attribute_definitions)?snapshot.attribute_definitions.map(record):[];
 const attributes=Array.isArray(attrs.attributes)?attrs.attributes.map(record):[];
 const images=Array.isArray(snapshot.images)?snapshot.images.filter(validImage):[];
 const fields=Array.isArray(snapshot.comparisons)?snapshot.comparisons as Comparison[]:[];
 return <section style={{display:"grid",gap:12,borderTop:"1px solid #e2e8f0",paddingTop:12}}>
  <strong>Данные Ozon · {display(snapshot.fetched_at)}</strong>
  {images.length>0&&<div style={{display:"flex",gap:8,overflowX:"auto"}}>{images.map(u=><a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="Фото товара Ozon" loading="lazy" referrerPolicy="no-referrer" style={{width:120,height:160,objectFit:"contain",background:"#f8fafc",borderRadius:8}}/></a>)}</div>}
  <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(145px,1fr))",gap:8}}>{Object.entries({"Название":info.name,"Категория":category.category_path,"Цена Ozon":info.price,"Старая цена":info.old_price,"Вес":attrs.weight,"Единица веса":attrs.weight_unit,"Ширина":attrs.width,"Высота":attrs.height,"Глубина":attrs.depth,"Единица размера":attrs.dimension_unit,"Штрихкоды":info.barcodes||attrs.barcodes,"Архивный":info.is_archived,"Модерация":record(info.statuses).moderate_status,"Статус":record(info.statuses).status_name}).map(([k,v])=><div key={k}><small style={{color:"#64748b"}}>{k}</small><div style={{overflowWrap:"anywhere"}}>{display(v)}</div></div>)}</div>
  {typeof description.description==="string"&&<details><summary>Описание товара</summary><div style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{description.description}</div></details>}
  <details><summary>Характеристики ({attributes.length})</summary>{attributes.map((a,i)=><div key={i} style={{padding:6,borderBottom:"1px solid #e2e8f0"}}><small>{display(definitions.find(d=>String(d.id)===String(a.id))?.name||("ID "+display(a.id)))}</small><div>{Array.isArray(a.values)?a.values.map(v=>display(record(v).value)).join(", "):display(a.values)}</div></div>)}</details>
  <details><summary>Документы качества</summary>{Array.isArray(certs.certificates)?certs.certificates.length?<pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(certs.certificates,null,2)}</pre>:"Ozon вернул пустой список":"Данные не получены"}</details>
  <details><summary>Статусы и ошибки модерации</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify({statuses:info.statuses,errors:info.errors,visibility_details:info.visibility_details},null,2)}</pre></details>
  {fields.length>0&&<><strong>Сверка ERP и Ozon</strong><Comparisons fields={fields}/></>}
  {Array.isArray(snapshot.warnings)&&snapshot.warnings.length>0&&<small style={{color:"#b45309"}}>{snapshot.warnings.map(display).join("; ")}</small>}
  <small>Фотографии отображаются по исходным ссылкам Ozon; файлы отдельно не копируются. Штрихкоды, GTIN и ТН ВЭД требуют ручной проверки.</small>
 </section>;
}
export default function OzonCatalogSync({offers,onImported}:{offers:string[];onImported:()=>Promise<void>}){
 const [results,setResults]=useState<Result[]>([]),[busy,setBusy]=useState(false),[progress,setProgress]=useState(""),[mode,setMode]=useState(""),[stopRequested,setStopRequested]=useState(false);
 const stop=useRef(false),running=useRef(false);
 async function run(action:"preview"|"import",targets:string[]){
  if(running.current||!targets.length)return;
  running.current=true;stop.current=false;setStopRequested(false);setBusy(true);setMode(action);setResults([]);
  let collected:Result[]=[];
  try{
   for(let start=0;start<targets.length&&!stop.current;start+=5){
    const batch=targets.slice(start,start+5);
    setProgress((action==="preview"?"Проверка":"Импорт")+" "+(start+1)+"–"+(start+batch.length)+" из "+targets.length);
    const {data,error}=await supabase.functions.invoke("ozon-catalog-sync",{body:{action,offers:batch}});
    if(error||!Array.isArray(data?.results)){
     const message=error?.message||data?.error||"Неверный ответ сервера";
     collected=[...collected,...batch.map(offer=>({offer,ok:false,error:message}))];setResults(collected);break;
    }
    collected=[...collected,...data.results];setResults(collected);
   }
  }catch(e){setProgress("Прервано: "+(e instanceof Error?e.message:String(e)));}
  finally{
   if(action==="import")await onImported();
   setProgress("Обработано "+collected.length+" из "+targets.length+(stop.current?" · остановлено":""));setBusy(false);running.current=false;
  }
 }
 const targets=Array.from(new Set(offers.filter(Boolean)));
 const passed=results.filter(r=>r.ok).map(r=>r.offer);
 return <section style={{border:"1px solid #dbeafe",background:"#f8fbff",padding:12,borderRadius:10,display:"grid",gap:8}}>
  <strong>Синхронизация Ozon → ERP</strong>
  <small>Сначала предпросмотр всех сохранённых связей. Затем импорт только прошедших проверку карточек. В Ozon ничего не отправляется; данные учёта и маркировки не перезаписываются.</small>
  <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
   <button type="button" style={button} disabled={busy||!targets.length} onClick={()=>void run("preview",targets)}>Проверить {targets.length} карточек Ozon</button>
   <button type="button" style={button} disabled={busy||mode!=="preview"||!passed.length} onClick={()=>{if(window.confirm("Сохранить "+passed.length+" проверенных карточек в ERP? Данные Ozon будут запрошены повторно."))void run("import",passed);}}>Импортировать проверенные ({mode==="preview"?passed.length:0})</button>
   {busy&&<button type="button" style={button} disabled={stopRequested} onClick={()=>{stop.current=true;setStopRequested(true)}}>Остановить после пачки</button>}
  </div>
  <small role="status">{progress}</small>
  {results.length>0&&<><div>Успешно: {results.filter(r=>r.ok).length} · Ошибок: {results.filter(r=>!r.ok).length} · Сохранено: {results.filter(r=>r.saved).length} · С предупреждениями: {results.filter(r=>r.warnings?.length).length}</div><div style={{maxHeight:350,overflowY:"auto"}}>{results.map(r=><details key={r.offer} style={{padding:6,borderBottom:"1px solid #e2e8f0"}}><summary style={{color:r.ok?"#166534":"#b91c1c"}}>{r.offer} — {r.ok?(r.saved?"Сохранено":"Проверено"):"Ошибка"}{r.warnings?.length?" · предупреждения":""}</summary>{r.error&&<div>{r.error}</div>}<div>{r.name} {r.category} {r.images!==undefined?"· Фото: "+r.images:""}</div>{r.fields&&<Comparisons fields={r.fields.filter(f=>f.state!=="same")}/>}<small>{r.warnings?.join("; ")}</small></details>)}</div></>}
 </section>;
}
