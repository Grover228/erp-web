import {useState,useEffect,useRef} from "react";
import {supabase} from "../supabase";
const btn={border:"1px solid #cbd5e1",borderRadius:10,padding:10,background:"#fff",color:"#0f172a",fontWeight:750,cursor:"pointer"} as const;
const label:Record<string,string>={candidate:"Кандидат, не проведён",review:"Требует доказательств",legacy_review:"Переходящий заказ",already_posted:"Уже проведён",posted:"Проведён",error:"Ошибка",blocked:"Заблокирован"};
export default function OzonStockWorker(){
 const [data,setData]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[filter,setFilter]=useState("all");
 const lock=useRef(false);
 async function load(run=false){if(lock.current)return;lock.current=true;setBusy(true);setError("");try{
  if(run){const r=await supabase.functions.invoke("ozon-order-sync",{body:{action:"worker_preview"}});if(r.error||!r.data?.status)throw Error("Не удалось запустить проверку");}
  const s=await supabase.functions.invoke("ozon-order-sync",{body:{action:"worker_status"}});if(s.error||s.data?.testOnly!==true)throw Error("Исполнитель пока недоступен");setData(s.data);
 }catch(e){setError(e instanceof Error?e.message:"Ошибка");}finally{lock.current=false;setBusy(false)}}
 useEffect(()=>{void load()},[]);
 const latest=data?.latest,rows=(data?.rows||[]).filter((r:any)=>filter==="all"||r.result===filter);
 return <section style={{background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:14,display:"grid",gap:10}}>
 <b style={{fontSize:20}}>Исполнитель складских операций</b><div style={{background:"#fffbeb",color:"#92400e",padding:10,borderRadius:8}}>Контрольный запуск: без реальных списаний и резервов. Плановые кандидаты ещё не прошли проверку фактического остатка. Плановое выполнение предусмотрено только в контрольном режиме.</div>
 <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button style={btn} disabled={busy} onClick={()=>void load()}>Обновить</button><button style={btn} disabled={busy} onClick={()=>void load(true)}>{busy?"Проверяю…":"Контрольный запуск"}</button></div>{error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
 {data&&<div>Разрешение реального учёта: {data.enabled?"включено":"отключено"}</div>}
 {data?.baseline?<div>Граница начальных остатков: {new Date(data.baseline.boundary).toLocaleString("ru-RU")} · старых отправлений в реестре {data.baseline.observedOrders} · незавершённых при снимке {data.baseline.openAtSnapshot}</div>:data&&<small>Начальная граница ещё не зарегистрирована.</small>}
 {latest&&<><div>Запуск: {new Date(latest.started_at).toLocaleString("ru-RU")} · {latest.status} · {latest.mode}</div><div>Проверено: {latest.summary?.processed||0} из {latest.summary?.visibleOrders??"—"}</div>{latest.summary?.reason&&<div>{latest.summary.reason}</div>}{latest.summary?.truncated&&<small>Показана ограниченная выборка. Полнота не подтверждена.</small>}
 <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{Object.entries(latest.summary?.counts||{}).map(([k,v])=><small key={k}>{label[k]||k}: {String(v)}</small>)}</div><select style={btn} value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Все результаты</option>{Object.entries(label).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
 {rows.map((r:any)=><div key={r.scheme+":"+r.posting_number} style={{borderTop:"1px solid #e2e8f0",paddingTop:8}}><b>{r.scheme} · {r.posting_number}</b><div>{r.source_status} · {r.action||"—"} · {label[r.result]||r.result}</div><small>{r.detail}</small></div>)}</>}
 {data&&!latest&&<small>Контрольных запусков ещё нет.</small>}
 {data?.recent?.length>0&&<details><summary>Последние запуски</summary>{data.recent.map((r:any)=><div key={r.id}>{new Date(r.started_at).toLocaleString("ru-RU")} · {r.mode} · {r.status}</div>)}</details>}
 </section>;
}
