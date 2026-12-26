import {useCallback,useEffect,useMemo,useState} from "react";
import {supabase} from "../supabase";
import {getSharedFbsMode} from "./sharedFbsMode";
import {CHANNEL_CODES,channelTotals,previewFbsQuantity,sharedFbsDiscrepancy} from "./ozonWarehouseChannels.mjs";
import type {Warehouse,ChannelStock} from "./ozonWarehouseChannels.mjs";
type Catalog = {id:string;article:string|null;name:string;kind:"product"|"resale_product"};
type Remote = {article:string;name:string;fboPresent:number;fbsPresent:number;fbsReserved:number};
const titles={PRIMARY:"Основной склад",OZON_FBS:"Склад FBS",OZON_FBO:"Склад FBO"} as const;
const panel={background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:14};
const button={border:"1px solid #cbd5e1",background:"#fff",borderRadius:10,padding:"10px 12px",fontWeight:700,cursor:"pointer"} as const;
const fmt=(v:number|null|undefined)=>v==null?"—":v.toLocaleString("ru-RU",{maximumFractionDigits:3});
const norm=(v:string|null|undefined)=>(v||"").trim().toLowerCase();
export default function OzonWarehouseChannels({remoteStocks,remoteFetchedAt,remoteError,remoteLoading,refreshRemote}:{remoteStocks:Remote[];remoteFetchedAt:string;remoteError:string;remoteLoading:boolean;refreshRemote:()=>void}){
 const [warehouses,setWarehouses]=useState<Warehouse[]>([]),[stock,setStock]=useState<ChannelStock[]>([]),[catalog,setCatalog]=useState<Catalog[]>([]);
 const [shared,setShared]=useState(false),[enabledArticles,setEnabledArticles]=useState(new Set<string>());
 const [now,setNow]=useState(Date.now);
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),30000);return()=>clearInterval(timer)},[]);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[loaded,setLoaded]=useState(false),[search,setSearch]=useState(""),[filter,setFilter]=useState("all");
 const load=useCallback(async()=>{
  setBusy(true);setError("");setLoaded(false);
  try{
   const [w,s,p,i,mode]=await Promise.all([
    supabase.from("warehouses").select("id,code,name,is_active",{count:"exact"}).eq("is_active",true),
    supabase.from("stock_available_by_warehouse").select("warehouse_id,item_type,product_id,item_id,quantity_on_hand,quantity_reserved,quantity_available",{count:"exact"}).in("item_type",["product","resale_product"]),
    supabase.from("products").select("id,article,name",{count:"exact"}),
    supabase.from("items").select("id,article,name",{count:"exact"}).eq("item_type","resale_product"),
    getSharedFbsMode()
   ]);
   for(const r of [w,s,p,i]){if(r.error)throw r.error;if(r.count==null||r.count!==(r.data||[]).length)throw Error("Список неполный. Сверка заблокирована до загрузки всех данных.");}
   setShared(mode.shared);setEnabledArticles(mode.enabledArticles);
   setWarehouses(w.data as Warehouse[]);setStock(s.data as ChannelStock[]);
   setCatalog([...(p.data||[]).map(x=>({...x,kind:"product" as const})),...(i.data||[]).map(x=>({...x,kind:"resale_product" as const}))]);setLoaded(true);
  }catch(e){setError(e instanceof Error?e.message:String((e as {message?:string})?.message||"Не удалось загрузить склады"));}
  finally{setBusy(false);}
 },[]);
 useEffect(()=>{void load()},[load]);
 const totals=useMemo(()=>channelTotals(warehouses,stock),[warehouses,stock]);
 const rows=useMemo(()=>{
  const remoteByArticle=new Map<string,Remote[]>(),counts=new Map<string,number>(),byId=new Map<string,ChannelStock[]>();
  for(const x of remoteStocks){const k=norm(x.article);if(k)remoteByArticle.set(k,[...(remoteByArticle.get(k)||[]),x]);}
  for(const x of catalog){const k=norm(x.article);if(k)counts.set(k,(counts.get(k)||0)+1);}
  for(const x of stock){const key=x.item_type+":"+(x.item_type==="product"?x.product_id:x.item_id);byId.set(key,[...(byId.get(key)||[]),x]);}
  const remoteValid=!!remoteFetchedAt&&!remoteError&&!remoteLoading;
  const local=catalog.map(x=>{
   const key=x.kind+":"+x.id,article=norm(x.article),rs=byId.get(key)||[],remote=article&&remoteValid?remoteByArticle.get(article)||[]:[];
   const values=CHANNEL_CODES.map(c=>totals[c].configured?rs.filter(r=>r.warehouse_id===totals[c].warehouseId).reduce((n,r)=>n+Number(r.quantity_on_hand??0),0):null);
   const target=shared&&!enabledArticles.has(article)?0:previewFbsQuantity(totals[shared?"PRIMARY":"OZON_FBS"],rs,counts.get(article)||0,remote.length);
   const mismatch=shared&&enabledArticles.has(article)&&remote.length===1&&counts.get(article)===1?sharedFbsDiscrepancy(target,remote[0],remoteFetchedAt,now):null;
   return {key,name:x.name,article:x.article||"",values,target,remote:remote.length===1&&counts.get(article)===1?remote[0]:null,issue:!article||counts.get(article)!==1?"Неоднозначный артикул":!remoteValid?"Нет актуального ответа Ozon":remote.length!==1?"Нет однозначной карточки Ozon":target===null?"Проверить склад FBS или количество":mismatch?`Расхождение: ERP ${mismatch.erp}, Ozon ${mismatch.ozon} (разница ${mismatch.delta>0?"+":""}${mismatch.delta}). Нужна сверка заказов и остатка.`:""};
  });
  const known=new Set(local.map(x=>norm(x.article)).filter(Boolean));
  const unmatched=remoteValid?remoteStocks.filter(x=>!known.has(norm(x.article))).map((x,i)=>({key:"remote:"+i,name:x.name,article:x.article,values:[null,null,null],target:null,remote:x,issue:"Нет товара ERP"})):[];
  return [...local,...unmatched].sort((a,b)=>a.name.localeCompare(b.name,"ru"));
 },[catalog,stock,totals,remoteStocks,remoteFetchedAt,remoteError,remoteLoading,shared,enabledArticles,now]);
 const filtered=rows.filter(r=>{const q=norm(search);return (!q||norm(r.name).includes(q)||norm(r.article).includes(q))&&(filter==="all"||filter==="fbs"&&(r.values[1]!==null&&r.values[1]!==0||!!r.remote?.fbsPresent)||filter==="issues"&&!!r.issue);});
 return <div style={{display:"grid",gap:12,minWidth:0}}>
  <section style={panel}><strong>{shared?"Единый склад: Ozon FBS":"Складские каналы Ozon"}</strong><p style={{fontSize:13,color:"#475569",marginBottom:8}}>{shared?"FBS получает доступное количество разрешённых артикулов с основного склада. FBO учитывается отдельно.":"FBS использует отдельный склад FBS. Плановое поступление из закупок не считается доступным товаром."}</p><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button type="button" disabled={busy} onClick={()=>void load()} style={button}>{busy?"Обновление…":"Обновить ERP"}</button><button type="button" disabled={remoteLoading} onClick={refreshRemote} style={button}>{remoteLoading?"Загрузка Ozon…":"Обновить Ozon"}</button></div>{error&&<p role="alert" style={{color:"#b91c1c"}}>{error}</p>}{remoteError&&<p role="alert" style={{color:"#b91c1c"}}>{remoteError}</p>}<small style={{color:"#64748b"}}>Данные Ozon: {remoteFetchedAt?new Date(remoteFetchedAt).toLocaleString("ru-RU"):"не получены"}. Предварительное сравнение по точному артикулу; расхождения не исправляются автоматически этим экраном. Для проверки используйте снимок конкретного склада Ozon.</small></section>
  {loaded&&<><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,190px),1fr))",gap:8}}>{CHANNEL_CODES.map(code=><div key={code} style={panel}><div style={{color:"#64748b"}}>{titles[code]}</div><div style={{fontWeight:850,fontSize:24}}>{totals[code].configured?fmt(totals[code].onHand)+" шт.":"Не настроен"}</div><small>Резерв: {fmt(totals[code].reserved)}</small></div>)}</div>
  <section style={panel}><div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:12}}><input aria-label="Поиск" placeholder="Название или артикул" value={search} onChange={e=>setSearch(e.target.value)} style={{...button,flex:"1 1 200px"}}/><select aria-label="Фильтр" value={filter} onChange={e=>setFilter(e.target.value)} style={button}><option value="all">Все товары</option><option value="fbs">Есть на FBS</option><option value="issues">Требуют проверки</option></select></div>
   <div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",minWidth:850,fontSize:13}}><thead><tr>{["Товар / артикул","Основной ERP","FBS ERP","FBO ERP","FBS Ozon","Резерв Ozon FBS","FBO Ozon","FBS доступно (план)","Проверка"].map(t=><th key={t} style={{textAlign:"left",padding:8,background:"#f8fafc"}}>{t}</th>)}</tr></thead><tbody>{filtered.map(r=><tr key={r.key} style={{borderTop:"1px solid #e2e8f0"}}><td style={{padding:8}}><b>{r.name}</b><div>{r.article||"—"}</div></td>{r.values.map((n,i)=><td key={i} style={{padding:8}}>{fmt(n)}</td>)}<td>{fmt(r.remote?.fbsPresent)}</td><td>{fmt(r.remote?.fbsReserved)}</td><td>{fmt(r.remote?.fboPresent)}</td><td>{fmt(r.target)}</td><td style={{color:r.issue?"#92400e":"#166534",padding:8}}>{r.issue||"Предварительно сопоставлено"}</td></tr>)}</tbody></table>{!filtered.length&&<p>Нет позиций по фильтру.</p>}</div><small style={{color:"#64748b"}}>— означает, что остаток или сопоставление не подтверждены. Перемещения: Склад → Перемещения. {shared?"Перемещение готового товара на основной склад делает остаток доступным разрешённым каналам.":"Текущая схема использует отдельный склад FBS."}</small></section></>}
 </div>;
}
