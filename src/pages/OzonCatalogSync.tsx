import OzonGalleryEditor from "./OzonGalleryEditor";
import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";
import "./product-card-preview.css";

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
function descriptionText(raw:string){
 const normalized=raw.replace(/\\n/g,"\n");
 if(!/<[a-z][^>]*>|&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(normalized))return normalized;
 // Parse in an inert template, never insert the HTML into the live document.
 const template=document.createElement("template");
 template.innerHTML=normalized;
 template.content.querySelectorAll("script,style,noscript,iframe,object,embed,template").forEach(n=>n.remove());
 template.content.querySelectorAll("br").forEach(n=>n.replaceWith(document.createTextNode("\n")));
 template.content.querySelectorAll("p,div,li,h1,h2,h3,h4,tr").forEach(n=>n.append(document.createTextNode("\n")));
 return (template.content.textContent||"").trim();
}
export function OzonSnapshot({snapshot,expanded=false,technicalOnly=false}:{snapshot:Record<string,unknown>;expanded?:boolean;technicalOnly?:boolean}){
 const info=record(snapshot.info),attrs=record(snapshot.attributes),category=record(snapshot.category),description=record(snapshot.description),certs=record(snapshot.certificates);
 const definitions=Array.isArray(snapshot.attribute_definitions)?snapshot.attribute_definitions.map(record):[];
 const attributes=Array.isArray(attrs.attributes)?attrs.attributes.map(record):[];
 const images=Array.isArray(snapshot.images)?snapshot.images.filter(validImage):[];
 const fields=Array.isArray(snapshot.comparisons)?snapshot.comparisons as Comparison[]:[];
 return <section style={{display:"grid",gap:12,borderTop:"1px solid #e2e8f0",paddingTop:12}}>
  <strong>Данные Ozon · {display(snapshot.fetched_at)}</strong>
  {!technicalOnly&&images.length>0&&<div style={{display:"flex",gap:8,overflowX:"auto"}}>{images.map(u=><a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="Фото товара Ozon" loading="lazy" referrerPolicy="no-referrer" style={{width:expanded?150:120,height:expanded?200:160,objectFit:"contain",background:"#f8fafc",borderRadius:8}}/></a>)}</div>}
  <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(145px,1fr))",gap:8}}>{Object.entries({"Название":info.name,"Категория":category.category_path,"Цена Ozon":info.price,"Старая цена":info.old_price,"Вес":attrs.weight,"Единица веса":attrs.weight_unit,"Ширина":attrs.width,"Высота":attrs.height,"Глубина":attrs.depth,"Единица размера":attrs.dimension_unit,"Штрихкоды":info.barcodes||attrs.barcodes,"Архивный":info.is_archived,"Модерация":record(info.statuses).moderate_status,"Статус":record(info.statuses).status_name}).map(([k,v])=><div key={k}><small style={{color:"#64748b"}}>{k}</small><div style={{overflowWrap:"anywhere"}}>{display(v)}</div></div>)}</div>
  {!technicalOnly&&(typeof description.description==="string"&&description.description.trim()?<details open={expanded||undefined}><summary>Описание товара Ozon</summary><div style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",lineHeight:1.6,paddingTop:8}}>{descriptionText(description.description)}</div></details>:<small>Описание из Ozon не получено.</small>)}
  <details><summary>Характеристики ({attributes.length})</summary>{attributes.map((a,i)=><div key={i} style={{padding:6,borderBottom:"1px solid #e2e8f0"}}><small>{display(definitions.find(d=>String(d.id)===String(a.id))?.name||("ID "+display(a.id)))}</small><div>{Array.isArray(a.values)?a.values.map(v=>display(record(v).value)).join(", "):display(a.values)}</div></div>)}</details>
  <details><summary>Документы качества</summary>{Array.isArray(certs.certificates)?certs.certificates.length?<pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(certs.certificates,null,2)}</pre>:"Ozon вернул пустой список":"Данные не получены"}</details>
  <details><summary>Статусы и ошибки модерации</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify({statuses:info.statuses,errors:info.errors,visibility_details:info.visibility_details},null,2)}</pre></details>
  {fields.length>0&&<><strong>Сверка ERP и Ozon</strong><Comparisons fields={fields}/></>}
  {Array.isArray(snapshot.warnings)&&snapshot.warnings.length>0&&<small style={{color:"#b45309"}}>{snapshot.warnings.map(display).join("; ")}</small>}
  <small>Фотографии отображаются по исходным ссылкам Ozon; файлы отдельно не копируются. Штрихкоды, GTIN и ТН ВЭД требуют ручной проверки.</small>
 </section>;
}
function OzonSalDescriptionPilot(){
 const [preview,setPreview]=useState<{before:string;after:string;locked:boolean}|null>(null);
 const [busy,setBusy]=useState(false);
 const [status,setStatus]=useState("");
 async function invoke(action:"preview"|"submit"|"status"){
  setBusy(true);setStatus("");
  try{
   const {data,error}=await supabase.functions.invoke("ozon-gallery-editor?route=description-pilot",{body:{action,offer:"sal-001",...(action==="submit"?{before:preview?.before,after:preview?.after}:{})}});
   if(error){const detail=await error.context?.json?.().catch(()=>null);throw Error(detail?.error||error.message);}
   if(action==="preview")setPreview(data);
   else{
    setPreview(null);
    const items=Array.isArray(data.items)?data.items.map((x:{status?:string;errors?:unknown[]})=>[x.status,x.errors?.length?JSON.stringify(x.errors):""].filter(Boolean).join(": ")).join("; "):"";
    setStatus((data.task_id?"Задание Ozon №"+data.task_id:"Состояние: "+data.state)+(data.visible_via_api?" · новое описание уже возвращается API Ozon":"")+(items?" · "+items:"")+(data.recorded===false?" · номер задания не удалось записать в ERP":""));
   }
  }catch(e){if(action==="submit")setPreview(null);setStatus(e instanceof Error?e.message:"Ошибка Ozon");}
  finally{setBusy(false);}
 }
 return <div style={{display:"grid",gap:8,borderTop:"1px solid #e2e8f0",paddingTop:8}}>
  <strong>Пробная отправка описания · sal-001</strong>
  <small>Тест убирает повторённую строку из описания. Фото, цены и остатки не передаются.</small>
  <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button type="button" style={button} disabled={busy} onClick={()=>void invoke("preview")}>Сверить описание с Ozon</button><button type="button" style={button} disabled={busy} onClick={()=>void invoke("status")}>Проверить ответ Ozon</button></div>
  {preview&&<div role="region" aria-label="Сверка с Ozon" style={{display:"grid",gap:8}}>
   <span style={{whiteSpace:"pre-wrap"}}><b>Сейчас на Ozon</b><br/>{preview.before}</span>
   {!preview.locked&&<><span style={{whiteSpace:"pre-wrap"}}><b>Будет отправлено</b><br/>{preview.after}</span><button type="button" style={button} disabled={busy} onClick={()=>void invoke("submit")}>Отправить пробное описание на Ozon</button></>}
   {preview.locked&&<small>Пробная отправка уже была или требует сверки.</small>}
  </div>}
  {status&&<div role="status">{status}</div>}
 </div>;
}
export function OzonDescriptionDraft({article, snapshot, showLegacyTest=false}:{article:string;snapshot:Record<string,unknown>;showLegacyTest?:boolean}){
 const raw=record(snapshot.description).description;
 const original=typeof raw==="string"?descriptionText(raw):"";
 const [draft,setDraft]=useState(original);
 const [reviewed,setReviewed]=useState(false);
 if(!original)return null;
 const changed=Boolean(draft.trim())&&draft.trim()!==original.trim();
 return <details style={{border:"1px solid #e2e8f0",borderRadius:8,padding:10}}>
  <summary>Черновик описания для Ozon</summary>
  <div style={{display:"grid",gap:8,marginTop:8}}>
   <small>Артикул {article}. Черновик хранится, пока открыта карточка. На Ozon ничего не отправляется.</small>
   <label style={{display:"grid",gap:4}}>Новое описание
    <textarea rows={5} value={draft} onChange={e=>{setDraft(e.currentTarget.value);setReviewed(false);}} style={{width:"100%",boxSizing:"border-box"}}/>
   </label>
   <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
    <button type="button" style={button} disabled={!changed} onClick={()=>setReviewed(true)}>Посмотреть изменения</button>
    <button type="button" style={button} disabled={draft===original} onClick={()=>{setDraft(original);setReviewed(false);}}>Сбросить</button>
   </div>
   {showLegacyTest&&article==="sal-001"&&<OzonSalDescriptionPilot/>}
   {reviewed&&changed&&<div role="region" aria-label="Сравнение описаний" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(220px, 100%),1fr))",gap:8}}>
    <div style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}><strong>В импортированной карточке</strong><p>{original}</p></div>
    <div style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}><strong>В черновике</strong><p>{draft.trim()}</p></div>
   </div>}
  </div>
 </details>;
}
export type ProductCardStock = {
 scope: string;
 onHand: number;
 reserved: number;
 available: number;
};
const stockNumber = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });

function ProductStockSummary({stock}:{stock:ProductCardStock}){
 return <section className="erp-product-stock" aria-label="Остатки ERP">
   <header><strong>Остатки ERP</strong><small>{stock.scope}</small></header>
   <dl>{([
     ["В наличии",stock.onHand],["Резерв",stock.reserved],["Доступно",stock.available],
   ] as const).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{stockNumber.format(value)}</dd></div>)}</dl>
 </section>;
}

function ProductOverview({snapshot,description,stock,stockNotice}:{snapshot?:Record<string,unknown>;description?:string|null;stock?:ProductCardStock;stockNotice?:string}){
 const [image,setImage]=useState(0);
 const images=Array.isArray(snapshot?.images)?snapshot.images.filter(validImage):[];
 const selected=images[image]||images[0];
 const local=description?.trim()||"";
 const raw=record(snapshot?.description).description;
 const marketplace=typeof raw==="string"?descriptionText(raw):"";
 const text=local||marketplace;
 const summary=text.length>520?text.slice(0,520).replace(/\s+\S*$/,"").trimEnd()+"…":text;
 const [expanded,setExpanded]=useState(false);
 return <div className={"erp-product-overview"+(selected?" has-image":"")}>
   {selected&&<div className="erp-product-gallery">
    <a className="erp-product-cover" href={selected} target="_blank" rel="noreferrer" aria-label="Открыть фото в полном размере"><img src={selected} alt="Фото товара" referrerPolicy="no-referrer"/></a>
    {images.length>1&&<div className="erp-product-thumbs" aria-label="Галерея товара">{images.map((url,i)=><button type="button" key={url} aria-label={"Фото "+(i+1)} aria-pressed={url===selected} onClick={()=>setImage(i)}><img src={url} alt="" loading="lazy" referrerPolicy="no-referrer"/></button>)}</div>}
   </div>}
   <div className="erp-product-summary">
   {stock ? <ProductStockSummary stock={stock}/> : stockNotice && <section className="erp-product-stock" aria-label="Остатки ERP"><header><strong>Остатки ERP</strong></header><small role="status">{stockNotice}</small></section>}
   <section className="erp-product-description" aria-label="Описание">
     <div className="erp-product-description-label"><strong>Описание</strong>{text&&<small>{local?"ERP":"Из Ozon"}</small>}</div>
     <div className="erp-product-copy">{(expanded?text:summary)||"Описание пока не добавлено."}</div>
     {text.length>520&&<button type="button" className="erp-product-more" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?"Свернуть":"Читать полностью"}</button>}
   </section>
   </div>
 </div>;
}
type CardTarget={id:string;article:string|null;kind:"product"|"resale";description?:string|null;stock?:ProductCardStock};
type LinkedState={key:string;loading:boolean;error?:string;snapshot?:Record<string,unknown>;importedAt?:string};
export function LinkedOzonCard({id,article,kind,description,stock}:CardTarget){
 const key=JSON.stringify([kind,id,article]);
 const [state,setState]=useState<LinkedState>({key:"",loading:true});
 const [revision,setRevision]=useState(0);
 const [liveGallery,setLiveGallery]=useState<{key:string;images:string[]}>();
 const stockKey=kind+":"+id;
 const [localStock,setLocalStock]=useState<{key:string;stock?:ProductCardStock;error?:boolean}>();
 useEffect(()=>{
  if(stock)return;
  let cancelled=false;
  async function loadStock(){
   try{
    const {data,error}=await supabase.from("stock_available")
     .select("quantity_on_hand,quantity_reserved,quantity_available")
     .eq("item_type",kind==="product"?"product":"resale_product")
     .eq(kind==="product"?"product_id":"item_id",id).maybeSingle();
    if(error)throw error;
    if(!cancelled)setLocalStock({key:stockKey,stock:{
     scope:"Все склады ERP",
     onHand:Number(data?.quantity_on_hand??0),
     reserved:Number(data?.quantity_reserved??0),
     available:Number(data?.quantity_available??0),
    }});
   }catch{if(!cancelled)setLocalStock({key:stockKey,error:true});}
  }
  void loadStock();
  return ()=>{cancelled=true};
 },[id,kind,stock,stockKey]);
 const cardStock=stock??(localStock?.key===stockKey?localStock.stock:undefined);
 const stockNotice=localStock?.key===stockKey&&localStock.error?"Не удалось загрузить остатки ERP.":"Загружаю остатки ERP…";

 useEffect(()=>{
  let cancelled=false;
  if(!article)return;
  async function load(){
   setState({key,loading:true});
   try{
    const {data,error}=await supabase.from("ozon_product_cards").select("offer_id,ozon_product_id,product_id,imported_at,remote_snapshot").eq("offer_id",article).maybeSingle();
    if(error)throw Error(error.message);
    if(cancelled)return;
    if(!data||!data.imported_at){setState({key,loading:false});return;}
    const snap=record(data.remote_snapshot),info=record(snap.info);
    const expectedProduct=kind==="product"?id:null;
    if(data.offer_id!==article||data.product_id!==expectedProduct||snap.local_kind!==kind||snap.local_id!==id||info.offer_id!==article||String(info.id)!==String(data.ozon_product_id)){
     setState({key,loading:false,error:"Связь сохранённой карточки с текущим товаром не подтверждена. Выполните сверку в разделе Ozon."});return;
    }
    setState({key,loading:false,snapshot:snap,importedAt:data.imported_at});
   }catch(e){if(!cancelled)setState({key,loading:false,error:e instanceof Error?e.message:"Ошибка загрузки карточки Ozon"});}
  }
  void load();
  return ()=>{cancelled=true};
 },[id,article,kind,key,revision]);
 const current=state.key===key?state:{key,loading:Boolean(article)};
 return <section className="erp-product-linked">
  <ProductOverview key={key+current.importedAt} snapshot={liveGallery?.key===key?{...current.snapshot,images:liveGallery.images}:current.snapshot} description={description} stock={cardStock} stockNotice={stockNotice}/>
  {article&&current.loading&&<small role="status" className="erp-product-muted">Загружаю фото и описание Ozon…</small>}
  {article&&current.error&&<div role="alert" className="erp-product-muted">Данные Ozon: {current.error} <button type="button" style={button} onClick={()=>setRevision(v=>v+1)}>Повторить</button></div>}
  {article&&<OzonGalleryEditor key={key} offer={article} localId={id} kind={kind} onGallery={images=>setLiveGallery({key,images})}/>}
  {article&&current.snapshot&&<details className="erp-product-disclosure">
   <summary>Данные Ozon</summary>
   <small className="erp-product-muted">Карточка Ozon импортирована · {new Date(current.importedAt!).toLocaleString("ru-RU")}</small>
   {article!=="sal-001"&&<OzonDescriptionDraft key={key+current.importedAt} article={article} snapshot={current.snapshot}/>}
   <OzonSnapshot snapshot={current.snapshot} technicalOnly/>
  </details>}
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
