import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {supabase} from "../supabase";
import {planFbs} from "./ozonFbsPublicationPreview.mjs";
import OzonFbsWarehouseCheck from "./OzonFbsWarehouseCheck";
const panel={background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:14,display:"grid",gap:10} as const;
const btn={border:"1px solid #cbd5e1",borderRadius:10,padding:10,background:"#fff",color:"#0f172a",fontWeight:750,cursor:"pointer"} as const;
const fmt=(v:number|null)=>v===null?"—":v.toLocaleString("ru-RU");
export default function OzonFbsPublicationPreview(){
 const [snapshot,setSnapshot]=useState<{local:any;remote:any}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[filter,setFilter]=useState("all"),[search,setSearch]=useState(""),[now,setNow]=useState(Date.now);
 const [pub,setPub]=useState<any>(null),[pubBusy,setPubBusy]=useState(false),[pubError,setPubError]=useState("");
 const lock=useRef(false);
 async function publication(run=false){if(pubBusy)return;setPubBusy(true);setPubError("");try{const r=await supabase.functions.invoke("ozon-fbs-warehouse",{body:{action:run?"publication_preview":"publication_status"}});if(r.error||!Array.isArray(r.data?.rows))throw Error("Контроль публикации недоступен");setPub(r.data);}catch(e){setPubError(e instanceof Error?e.message:"Ошибка");}finally{setPubBusy(false)}}
 const load=useCallback(async()=>{
  if(lock.current)return;lock.current=true;setBusy(true);setError("");setSnapshot(null);
  try{
   const [l,r]=await Promise.all([supabase.functions.invoke("ozon-order-sync",{body:{action:"stock_preview"}}),supabase.functions.invoke("ozon-stocks",{body:{saveSnapshot:false}})]);
   if(l.error||l.data?.complete!==true)throw Error("Не получен полный снимок ERP");
   if(r.error||r.data?.error||!Array.isArray(r.data?.stocks)||!r.data?.fetchedAt)throw Error("Не получены остатки Ozon");
   setNow(Date.now());setSnapshot({local:l.data,remote:r.data});
  }catch(e){setError(e instanceof Error?e.message:"Ошибка загрузки");}finally{lock.current=false;setBusy(false);}
 },[]);
 useEffect(()=>{void load();const t=setInterval(()=>setNow(Date.now()),30000);return()=>clearInterval(t)},[load]);
 const plan=useMemo(()=>snapshot?planFbs(snapshot.local,snapshot.remote,now):null,[snapshot,now]);
 const rows=plan?.rows.filter(r=>(filter==="all"||filter==="zero"&&r.zeroRisk||r.status===filter)&&(!search||[r.article,r.name,r.sku].some(s=>String(s).toLowerCase().includes(search.toLowerCase()))))||[];
 return <div style={{display:"grid",gap:12,minWidth:0}}>
 <section style={panel}><b style={{fontSize:20}}>Публикация остатков FBS — предварительный расчёт</b><div style={{background:"#fffbeb",color:"#92400e",borderRadius:8,padding:10,fontWeight:700}}>Отправка отключена. Это сравнение, не готовая заявка на изменение остатков. Старый складской отчёт закрыт.</div><button type="button" disabled={busy} onClick={()=>void load()} style={btn}>{busy?"Загрузка…":"Обновить оба снимка"}</button>{error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
 {snapshot&&<small>ERP: {new Date(snapshot.local.loadedAt).toLocaleString("ru-RU")} · Ozon: {new Date(snapshot.remote.fetchedAt).toLocaleString("ru-RU")} · старый отчёт по {snapshot.local.legacyEnd||"—"}</small>}</section>
 <OzonFbsWarehouseCheck local={snapshot?.local} now={now}/>
 <section style={panel}><b>Журнал контрольной публикации</b><small>Публикуются только проверенные новые перемещения между основным складом и ФБС. Нули, резервы и расхождения остаются на сверку.</small><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button style={btn} disabled={pubBusy} onClick={()=>void publication(true)}>Контрольный расчёт</button><button style={btn} disabled={pubBusy} onClick={()=>void publication()}>Журнал</button></div>{pubError&&<div role="alert">{pubError}</div>}{pub&&<><div>Публикация: {pub.enabled?"автоматическая, для проверенных перемещений":"отключена"}</div>{pub.latest&&<small>{new Date(pub.latest.created_at).toLocaleString("ru-RU")} · {pub.rows.length} строк · кандидатов {pub.rows.filter((r:any)=>r.reason==="candidate").length}</small>}{pub.rows.filter((r:any)=>r.reason!=="same").map((r:any)=><div key={r.id} style={{borderTop:"1px solid #e2e8f0",paddingTop:6}}>{r.article} · Ozon {r.remote_free??"—"} → ERP {r.local_free??"—"} · {r.reason}</div>)}{pub.attempts.map((r:any)=><small key={r.id}>{r.article} · {r.target} · {r.state} · {r.detail}</small>)}</>}</section>
 {plan&&<><section style={panel}><b>Блокировки реальной публикации</b>{plan.blockers.map(s=><div key={s} style={{color:"#92400e"}}>• {s}</div>)}<small>Сравнение FBS Ozon агрегировано. Поле present показано как получено, разность — диагностическая, не значение для API. Основной склад не участвует в расчёте.</small></section>
 <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:8}}>{[["Всего позиций",plan.summary.total],["На проверку",plan.summary.review],["Расхождения",plan.summary.difference],["Совпадают",plan.summary.same],["Риск обнуления",plan.summary.zeroRisk]].map(([label,n])=><div key={label} style={panel}><small>{label}</small><b style={{fontSize:23}}>{n}</b></div>)}</div>
 <section style={panel}><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><select aria-label="Фильтр" value={filter} onChange={e=>setFilter(e.target.value)} style={btn}><option value="all">Все позиции</option><option value="review">На проверку</option><option value="zero">Риск обнуления</option><option value="difference">Расхождения</option><option value="same">Совпадают</option></select><input aria-label="Поиск" placeholder="Артикул / SKU / название" value={search} onChange={e=>setSearch(e.target.value)} style={{...btn,flex:1,minWidth:0}}/></div><div>Строк: {rows.length} из {plan.rows.length}</div>
 <div style={{overflowX:"auto"}}><table style={{width:"100%",minWidth:850,borderCollapse:"collapse",fontSize:13}}><thead><tr>{["Артикул / SKU FBS","На складе ERP FBS","Резерв ERP","Доступно ERP (план)","Ozon present","Резерв Ozon","Разница (диагн.)","Проверка"].map(h=><th key={h} style={{textAlign:"left",padding:8,background:"#f8fafc"}}>{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.key} style={{borderTop:"1px solid #e2e8f0"}}><td style={{padding:8}}><b>{r.article}</b><div>{r.name}</div><small>{r.sku||"—"}</small></td><td>{fmt(r.onHand)}</td><td>{fmt(r.localReserve)}</td><td><b>{fmt(r.target)}</b></td><td>{fmt(r.present)}</td><td>{fmt(r.reserved)}</td><td>{fmt(r.delta)}</td><td style={{color:r.issues.length?"#b45309":"#166534"}}>{r.issues.join("; ")||"Предварительное сравнение"}</td></tr>)}</tbody></table>{!rows.length&&<p>Нет позиций по фильтру.</p>}</div></section></>}
 </div>;
}
