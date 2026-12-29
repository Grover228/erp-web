import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import ProductsDirectory from "../directories/ProductsDirectory";
import ResaleProductsDirectory from "../directories/ResaleProductsDirectory";
import OzonProductCardImport from "./OzonProductCardImport";
import OzonCatalogSync, { OzonDescriptionDraft, OzonSnapshot } from "./OzonCatalogSync";

type Product = {id:string;article:string|null;name:string;description:string|null;brand:string|null;barcode:string|null;gtin:string|null;tnved:string|null;color_name:string|null;size_name:string|null;composition:string|null};
type Resale = {id:string;article:string|null;name:string;barcode:string|null;gtin:string|null;tnved:string|null};
type Mapping = {ozon_product_id:number;offer_id:string;product_id:string|null;name:string|null;updated_at:string};
type Card = {offer_id:string;product_id:string|null;ozon_product_id:number|null;sync_status:string;remote_snapshot:Record<string,unknown>;draft_payload:Record<string,unknown>;imported_at:string|null};
type Row = {key:string;article:string;product?:Product;resale?:Resale;mapping?:Mapping;card?:Card;state:string};
const button={padding:"8px 12px",border:"1px solid #cbd5e1",borderRadius:8,background:"#fff",color:"#334155",fontWeight:600,cursor:"pointer"} as const;
const cell={padding:"10px 12px",borderBottom:"1px solid #e2e8f0",textAlign:"left" as const};
const colors:Record<string,string>={"Связь совпадает":"#15803d","Расхождение":"#b45309","Не связан":"#64748b","Только Ozon":"#64748b","Ошибка карточки":"#b91c1c"};
function text(v:unknown){return typeof v==="string"?v:typeof v==="number"?String(v):"";}
function norm(v:string|null|undefined){return (v||"").trim().toLowerCase();}
export default function OzonCatalogPilot({ diagnostics = false }: { diagnostics?: boolean }){
 const [resale,setResale]=useState<Resale[]>([]);
 const [products,setProducts]=useState<Product[]>([]),[mappings,setMappings]=useState<Mapping[]>([]),[cards,setCards]=useState<Card[]>([]);
 const [search,setSearch]=useState(""),[filter,setFilter]=useState("Все"),[selected,setSelected]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[checked,setChecked]=useState(""),[showCreate,setShowCreate]=useState(false);
 async function load(){
  setBusy(true);setError("");
  try{
   const [p,m,c,i]=await Promise.all([
    supabase.from("products").select("id,article,name,description,brand,barcode,gtin,tnved,color_name,size_name,composition").eq("is_active",true).order("name").limit(1000),
    supabase.from("ozon_products").select("ozon_product_id,offer_id,product_id,name,updated_at").order("offer_id").limit(1000),
    supabase.from("ozon_product_cards").select("offer_id,product_id,ozon_product_id,sync_status,remote_snapshot,draft_payload,imported_at").limit(1000),
    supabase.from("items").select("id,article,name,barcode,gtin,tnved").eq("is_active",true).eq("item_type","resale_product").limit(1000)
   ]);
   if(p.error||m.error||c.error||i.error)throw Error(p.error?.message||m.error?.message||c.error?.message||i.error?.message);
   if([p.data,m.data,c.data,i.data].some(x=>x?.length===1000))throw Error("Достигнут предел выборки; нужна постраничная загрузка.");
   setResale(i.data||[]);setProducts(p.data||[]);setMappings(m.data||[]);setCards((c.data||[]) as Card[]);setChecked(new Date().toLocaleString("ru-RU"));
  }catch(e){setError(e instanceof Error?e.message:"Ошибка загрузки");}finally{setBusy(false);}
 }
 useEffect(()=>{void load();},[]);
 const rows=useMemo(()=>{
  const result:Row[]=products.map(product=>{
   const matches=mappings.filter(m=>m.product_id===product.id||(norm(product.article)!==""&&norm(m.offer_id)===norm(product.article)));
   const mapping=matches.length===1?matches[0]:undefined;
   const card=cards.find(c=>c.product_id===product.id||!!mapping&&c.ozon_product_id===mapping.ozon_product_id);
   const state=card?.sync_status==="error"?"Ошибка карточки":matches.length>1?"Расхождение":!mapping?"Не связан":norm(mapping.offer_id)!==norm(product.article)||(mapping.product_id!==null&&mapping.product_id!==product.id)?"Расхождение":"Связь совпадает";
   return {key:product.id,article:product.article||"",product,mapping,card,state};
  });
  for(const mapping of mappings){
   if(!result.some(r=>r.mapping?.ozon_product_id===mapping.ozon_product_id)){
    const matches=resale.filter(i=>i.article===mapping.offer_id);
    const productMatches=products.filter(p=>p.article===mapping.offer_id);
    const valid=matches.length===1&&productMatches.length===0&&mapping.product_id===null&&mappings.filter(m=>m.offer_id===mapping.offer_id).length===1;
    result.push({key:"ozon:"+mapping.ozon_product_id,article:mapping.offer_id,resale:valid?matches[0]:undefined,mapping,card:cards.find(c=>c.ozon_product_id===mapping.ozon_product_id),state:valid?"Связь совпадает":matches.length||productMatches.length||mapping.product_id?"Расхождение":"Только Ozon"});
   }
  }
  return result;
 },[products,mappings,cards,resale]);
 const visible=rows.filter(r=>(filter==="Все"||r.state===filter)&&[r.article,r.product?.name,r.resale?.name,r.mapping?.name,r.mapping?.ozon_product_id,r.product?.barcode,r.resale?.barcode].some(v=>text(v).toLowerCase().includes(search.trim().toLowerCase())));
 const [photoBusy,setPhotoBusy]=useState(false);
 const [photoReport,setPhotoReport]=useState("");
 const [photoIssues,setPhotoIssues]=useState<Array<{offer:string;error:string}>>([]);
 async function syncPhotos(action:"preview"|"apply"){
  if(photoBusy)return;
  const offers=[...new Set(cards.filter(c=>c.imported_at).map(c=>c.offer_id))];
  setPhotoBusy(true);setPhotoIssues([]);
  let same=0,changed=0;
  const issues:Array<{offer:string;error:string}>=[];
  try{
   for(let i=0;i<offers.length;i+=20){
    const batch=offers.slice(i,i+20);
    setPhotoReport("Сверяю фото: "+(i+1)+"–"+(i+batch.length)+" из "+offers.length);
    const {data,error}=await supabase.functions.invoke("ozon-gallery-editor?route=photo-reconcile",{body:{action,offers:batch}});
    if(error||!Array.isArray(data?.results)){for(const offer of batch)issues.push({offer,error:error?.message||"Нет результата"});continue;}
    for(const result of data.results){
     if(result.state==="same")same++;
     else if(result.state==="different"||result.state==="updated")changed++;
     else issues.push({offer:result.offer,error:result.error||"Нет результата"});
    }
   }
   if(action==="apply")await load();
   setPhotoReport("Сверено: "+offers.length+" · Совпало: "+same+" · "+(action==="apply"?"Обновлено в ERP: ":"Различается: ")+changed+" · Пропущено: "+issues.length);
  }catch(e){setPhotoReport(e instanceof Error?e.message:"Ошибка сверки");}
  finally{setPhotoIssues(issues);setPhotoBusy(false);}
 }
 const active=rows.find(r=>r.key===selected);
 const sharedProduct=!diagnostics?active?.product:undefined;
 const sharedResale=!diagnostics&&!sharedProduct?active?.resale:undefined;
 const detailsRef=useRef<HTMLDialogElement>(null);
 const activeKey=sharedProduct||sharedResale?undefined:active?.key;
 useEffect(()=>{
  const dialog=detailsRef.current;
  if(activeKey&&dialog&&!dialog.open)dialog.showModal();
 },[activeKey]);
 return <section style={{display:"grid",gap:12,border:"1px solid #e2e8f0",borderRadius:12,padding:16}}>
  {diagnostics ? <>
  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,flexWrap:"wrap"}}><strong>Проверка и импорт карточек</strong><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button style={button} disabled={busy} onClick={()=>void load()}>Проверить локальные связи</button><button style={button} onClick={()=>setShowCreate(v=>!v)}>{showCreate?"Закрыть пробную форму":"Создать карточку (пилот)"}</button></div></div>
  <small style={{color:"#64748b"}}>Проверяются сохранённые в ERP данные, не live-ответ Ozon. Зелёный статус означает только совпадение связи по артикулу, а не полную синхронизацию. {checked&&"Проверка: "+checked}</small>
  {showCreate&&<OzonProductCardImport/>}
  <OzonCatalogSync offers={mappings.map(m=>m.offer_id)} onImported={load}/>
  </> : <small style={{color:"#64748b"}}>Здесь показана сохранённая копия карточки. Последние правки на Ozon появятся после импорта.</small>}
  <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
   <button type="button" style={button} disabled={busy||photoBusy||!cards.length} onClick={()=>void syncPhotos("preview")}>Сверить фото с Ozon</button>
   <button type="button" style={button} disabled={busy||photoBusy||!cards.length} onClick={()=>void syncPhotos("apply")}>Обновить фото в ERP из Ozon</button>
  </div>
  {photoReport&&<div role="status">{photoReport}</div>}
  {!!photoIssues.length&&<details><summary>Пропущенные карточки</summary><ul>{photoIssues.map(v=><li key={v.offer}>{v.offer}: {v.error}</li>)}</ul></details>}
  {error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
  <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><input aria-label="Поиск товаров" placeholder="Название, артикул, штрихкод или ID" value={search} onChange={e=>setSearch(e.target.value)} style={{padding:8,border:"1px solid #cbd5e1",borderRadius:8,minWidth:220}}/><select aria-label="Статус связи" value={filter} onChange={e=>setFilter(e.target.value)}>{["Все",...Object.keys(colors)].map(s=><option key={s}>{s}</option>)}</select></div>
  <small>{busy?"Загрузка…":visible.length+" из "+rows.length+" позиций"}</small>
  <div style={{overflowX:"auto"}}><table style={{borderCollapse:"collapse",width:"100%",fontSize:13}}><thead><tr>{["Артикул","Название",...(diagnostics?["ID Ozon","Связь"]:[]),"Карточка"].map(s=><th key={s} style={cell}>{s}</th>)}</tr></thead><tbody>{visible.map(r=><tr key={r.key}><td style={cell}>{r.article||"—"}</td><td style={cell}>{r.product?.name||r.resale?.name||r.mapping?.name||"—"}</td>{diagnostics&&<><td style={cell}>{r.mapping?.ozon_product_id||"—"}</td><td style={cell}><span style={{color:colors[r.state],fontWeight:600}}>{r.state}</span></td></>}<td style={cell}><button type="button" style={button} onClick={()=>setSelected(r.key)} aria-haspopup="dialog" aria-label={`Открыть карточку: ${r.product?.name||r.resale?.name||r.mapping?.name||r.article}`}>Открыть</button> <small>{r.card?.imported_at?"Импортирована":""}</small></td></tr>)}</tbody></table></div>
  {sharedProduct&&<ProductsDirectory key={sharedProduct.id} standaloneId={sharedProduct.id} onStandaloneClose={()=>setSelected("")}/>}
  {sharedResale&&<ResaleProductsDirectory key={sharedResale.id} standaloneId={sharedResale.id} onStandaloneClose={()=>setSelected("")}/>}
  {active&&activeKey&&<dialog ref={detailsRef} aria-labelledby="ozon-catalog-detail-title" onClose={()=>setSelected("")} style={{width:"min(760px, calc(100% - 24px))",maxHeight:"85dvh",boxSizing:"border-box",overflowY:"auto",border:"1px solid #cbd5e1",borderRadius:12,padding:16,background:"#fff",color:"#0f172a"}}><section style={{display:"grid",gap:8}}><div style={{display:"flex",justifyContent:"space-between",alignItems:"start",gap:12}}><strong id="ozon-catalog-detail-title">{active.product?.name||active.resale?.name||active.mapping?.name||active.article}</strong><button type="button" style={button} onClick={()=>detailsRef.current?.close()}>Закрыть</button></div>
   <div style={{color:colors[active.state]}}>{active.state}</div><small>Последнее обновление сопоставления Ozon: {active.mapping?.updated_at||"нет данных"}</small>
   {active.product&&<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",gap:8}}>{Object.entries({"Артикул":active.product.article,"Бренд":active.product.brand,"Штрихкод":active.product.barcode,"GTIN":active.product.gtin,"ТН ВЭД":active.product.tnved,"Цвет":active.product.color_name,"Размер":active.product.size_name,"Состав":active.product.composition,"Описание":active.product.description}).map(([k,v])=><div key={k}><small style={{color:"#64748b"}}>{k}</small><div style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{v||"—"}</div></div>)}</div>}
   {active.resale&&<div>Товар на перепродажу · {active.resale.article} · Штрихкод: {active.resale.barcode||"—"} · GTIN: {active.resale.gtin||"—"} · ТН ВЭД: {active.resale.tnved||"—"}</div>}
   {active.state==="Связь совпадает"&&active.card?.imported_at&&active.card.offer_id===active.article&&active.card.ozon_product_id===active.mapping?.ozon_product_id&&<OzonDescriptionDraft showLegacyTest key={active.key+active.card.imported_at} article={active.article} snapshot={active.card.remote_snapshot}/>}
   {active.card?.remote_snapshot?.info!=null&&<OzonSnapshot snapshot={active.card.remote_snapshot}/>}
   <div>Сохранённая карточка: {active.card?active.card.sync_status:"ещё не загружена"}</div>{diagnostics&&active.card&&<details><summary>Данные, полученные из Ozon</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(active.card.remote_snapshot,null,2)}</pre></details>}
   <small>Редактирование учётных полей — в справочниках ERP. Импорт сохраняет данные Ozon отдельно; публикация в Ozon не подключена.</small>
  </section></dialog>}
 </section>;
}
