import {useCallback,useEffect,useMemo,useState} from "react";
import {supabase} from "../supabase";
import {ACTIONS,simulate,nextDay} from "./ozonStockAccountingPreview.mjs";
const panel={background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:14,display:"grid",gap:10} as const;
const btn={border:"1px solid #cbd5e1",borderRadius:10,padding:10,background:"#fff",color:"#0f172a",fontWeight:750,cursor:"pointer"} as const;
const statusNames:Record<string,string>={awaiting_packaging:"Сборка",awaiting_deliver:"Ожидает отгрузки",delivering:"Доставка",delivered:"Доставлен",cancelled:"Отменён"};
export default function OzonStockAccountingPreview(){
 const [data,setData]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[from,setFrom]=useState(""),[scheme,setScheme]=useState("all"),[filter,setFilter]=useState("all"),[search,setSearch]=useState("");
 const load=useCallback(async()=>{
  setBusy(true);setError("");setData(null);
  try{
   const r=await supabase.functions.invoke("ozon-order-sync",{body:{action:"stock_preview"}});
   if(r.error||r.data?.complete!==true)throw Error("Полный режим расчёта недоступен. Проверьте развёртывание серверной функции и права администратора.");
   setData(r.data);setFrom(prev=>prev||nextDay(r.data.legacyEnd));
  }catch(e){setError(e instanceof Error?e.message:"Не удалось загрузить данные");}finally{setBusy(false);}
 },[]);
 useEffect(()=>{void load()},[load]);
 const result=useMemo(()=>data?simulate(data,from):null,[data,from]);
 const rows=result?.rows.filter(r=>(scheme==="all"||r.scheme===scheme)&&(filter==="all"||filter==="issues"&&!!r.issue||r.action===filter)&&(!search||[r.article,r.name,r.posting].some(v=>String(v||"").toLowerCase().includes(search.toLowerCase()))))||[];
 return <div style={{display:"grid",gap:12,minWidth:0}}>
 <section style={panel}><b style={{fontSize:20}}>Контроль автоматического учёта — тест</b><div style={{background:"#fffbeb",color:"#92400e",borderRadius:8,padding:10}}>Только расчёт по сохранённым статусам. Реальных резервов, списаний, возвратов и публикации на Ozon нет. Старый отчёт остаётся действующим.</div><button type="button" style={btn} disabled={busy} onClick={()=>void load()}>{busy?"Загружаю…":"Пересчитать по текущим данным"}</button>{error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
 {data&&<><div>Последний старый отчёт по: <b>{data.legacyEnd||"не найден"}</b> · отправлений в кэше: <b>{data.orders.length}</b></div><div style={{fontSize:12,color:"#64748b"}}>Снимок на {new Date(data.loadedAt).toLocaleString("ru-RU")}. Для прогноза берётся дата заказа по Москве, не дата фактического проведения. Заказы до границы старого отчёта не считаются новыми операциями; переходящие заказы требуют отдельной сверки.</div><label>Заказы с <input type="date" value={from} onChange={e=>setFrom(e.target.value)} style={btn}/></label><div style={{display:"flex",gap:10,flexWrap:"wrap"}}>{data.states.map((s:any)=><small key={s.scheme}>{s.scheme}: {s.status==="completed"?"обновлено":s.status} · {s.refreshed_at?new Date(s.refreshed_at).toLocaleString("ru-RU"):"—"}</small>)}</div></>}
 </section>
 {result&&<><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:8}}>{[["reserve","Резерв (шт.)"],["debit","Списание (шт.)"],["review","На проверку (шт.)"],["wait","Ожидают (шт.)"],["legacy","Старый период (шт.)"],["shortage","Строк с дефицитом"],["invalid","Строк с проблемами"]].map(([key,label])=><div key={key} style={panel}><small>{label}</small><b style={{fontSize:24}}>{result.totals[key]}</b></div>)}</div>
 <section style={panel}><div style={{fontSize:13,color:"#475569"}}>Остаток рассчитывается последовательно по выбранному периоду. Дефицит показывает потребность в сверке, а не разрешение на отрицательное списание. Отмены и возвраты не восстанавливают остаток без истории. Склад назначения только FBS или FBO; основной склад не подменяет их.</div><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><select value={scheme} onChange={e=>setScheme(e.target.value)} style={btn}><option value="all">Все схемы</option><option>FBS</option><option>FBO</option></select><select value={filter} onChange={e=>setFilter(e.target.value)} style={btn}><option value="all">Все операции</option><option value="issues">Расхождения</option>{Object.entries(ACTIONS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select><input aria-label="Поиск" placeholder="Артикул / отправление" value={search} onChange={e=>setSearch(e.target.value)} style={{...btn,minWidth:0,flex:1}}/></div><div>Строк: {rows.length} из {result.rows.length}</div>
 <div style={{overflowX:"auto"}}><table style={{width:"100%",minWidth:780,borderCollapse:"collapse",fontSize:13}}><thead><tr>{["Отправление / дата","Товар","Склад","Действие (план)","Кол-во","Доступно → прогноз","Проверка"].map(h=><th key={h} style={{padding:8,textAlign:"left",background:"#f8fafc"}}>{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.key} style={{borderTop:"1px solid #e2e8f0"}}><td style={{padding:8}}><b>{r.posting||"—"}</b><div>{r.day} · {statusNames[r.status]||r.status}</div></td><td>{r.name}<div>{r.article}</div></td><td>{r.scheme}</td><td>{ACTIONS[r.action]}</td><td>{r.qty??"—"}</td><td>{r.available??"—"} → {r.after??"—"}</td><td style={{color:r.issue?"#b45309":"#475569"}}>{r.issue||r.why}</td></tr>)}</tbody></table>{!rows.length&&<p>Нет строк по выбранным условиям.</p>}</div></section></>}
 </div>;
}
