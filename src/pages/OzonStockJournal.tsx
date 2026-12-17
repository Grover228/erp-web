import {useCallback,useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import OzonStockWorker from "./OzonStockWorker";
const panel={background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:14,display:"grid",gap:10} as const;
const btn={border:"1px solid #cbd5e1",borderRadius:10,padding:10,background:"#fff",color:"#0f172a",fontWeight:750,cursor:"pointer"} as const;
const actions:Record<string,string>={reserve:"Резерв",debit:"Списание",cancel_review:"Отмена / возврат: проверка",mapping_review:"Проверка товара",status_review:"Проверка статуса"};
const states:Record<string,string>={candidate:"Кандидат (не проведён)",review:"Требует проверки",legacy:"Старый период",missing:"Нет в текущем кэше",conflict:"Изменился состав",superseded:"Статус изменился",stale:"Нужно обновить снимок"};
export default function OzonStockJournal(){
 const [data,setData]=useState<any>(null),[capture,setCapture]=useState<any>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[filter,setFilter]=useState("all"),[search,setSearch]=useState("");
 const lock=useRef(false);
 const load=useCallback(async(write=false)=>{
  if(lock.current)return;lock.current=true;setBusy(true);setError("");setCapture(null);
  try{const r=await supabase.functions.invoke("ozon-order-sync",{body:{action:write?"journal_capture":"journal_status"}});
   if(r.error||r.data?.journal?.test_only!==true)throw Error(write?"Запись снимка недоступна: проверьте миграцию и свежесть синхронизации FBS/FBO.":"Журнал недоступен: проверьте развёртывание функции и миграции.");
   setData(r.data.journal);setCapture(r.data.capture);
  }catch(e){setError(e instanceof Error?e.message:"Ошибка журнала");setData(null);}finally{lock.current=false;setBusy(false);}
 },[]);
 useEffect(()=>{void load()},[load]);
 const rows=(data?.events||[]).filter((r:any)=>(filter==="all"||r.state===filter)&&(!search||String(r.posting_number).includes(search)||r.products?.some((p:any)=>String(p.offer_id||"").toLowerCase().includes(search.toLowerCase()))));
 return <div style={{display:"grid",gap:12,minWidth:0}}>
 <section style={panel}><b style={{fontSize:20}}>Серверный журнал автоучёта — тест</b><div style={{background:"#fffbeb",color:"#92400e",padding:10,borderRadius:8}}>Запись только в отдельный тестовый журнал. Не создаёт резервы, складские движения, возвраты или изменения на Ozon. Записи о предполагаемых операциях не являются разрешением на проведение.</div>
 <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button type="button" style={btn} disabled={busy} onClick={()=>void load()}>Обновить</button><button type="button" style={btn} disabled={busy} onClick={()=>void load(true)}>{busy?"Обработка…":"Записать текущий снимок в журнал"}</button></div>
 {error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
 {capture&&<div style={{color:"#166534"}}>Новых наблюдений: {capture.observations_added} · новых кандидатов/проверок: {capture.events_added}. Повторный неизменный снимок не создаёт записи.</div>}
 {data&&<><div>Последний старый отчёт по: <b>{data.legacy_end||"—"}</b></div><div>Наблюдений: <b>{data.observation_count}</b> · событий: <b>{data.event_count}</b></div><div style={{display:"flex",flexWrap:"wrap",gap:8}}>{Object.entries(states).map(([k,v])=><small key={k}>{v}: {data.counts?.[k]||0}</small>)}</div></>}
 </section>
 <OzonStockWorker/>
 {data&&<section style={panel}><small>Храним неизменяемые кандидаты по отправлению и типу операции. Изменение состава или статуса блокирует прежний кандидат; отмена не означает возврат товара. Показаны до 200 последних записей.</small><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><select aria-label="Состояние" value={filter} onChange={e=>setFilter(e.target.value)} style={btn}><option value="all">Все</option>{Object.entries(states).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select><input aria-label="Поиск" placeholder="Отправление / артикул" value={search} onChange={e=>setSearch(e.target.value)} style={{...btn,minWidth:0,flex:1}}/></div>
 <div>Показано {rows.length} из {data.event_count}</div>
 {rows.map((r:any)=><div key={r.id} style={{borderTop:"1px solid #e2e8f0",paddingTop:8}}><b>{r.scheme} · {r.posting_number}</b><div>{actions[r.action]||r.action} · {states[r.state]||r.state}</div><small>{new Date(r.created_at).toLocaleString("ru-RU")} · исходный статус {r.source_status}</small>{r.products?.map((p:any,i:number)=><div key={i}>{p.offer_id||"—"} × {p.quantity||"—"} · SKU {p.sku||"—"}</div>)}</div>)}{!rows.length&&<p>Нет записей по выбранным условиям.</p>}</section>}
 </div>;
}
