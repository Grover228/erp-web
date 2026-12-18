import {useState,useEffect,useRef} from "react";
import {supabase} from "../supabase";
import {describeFbsReserve} from "./ozonFbsReserveDiagnostics.mjs";
const btn={border:"1px solid #cbd5e1",borderRadius:10,padding:10,background:"#fff",color:"#0f172a",fontWeight:750,cursor:"pointer"} as const;
const label:Record<string,string>={candidate:"Кандидат, не проведён",review:"Требует доказательств",legacy_review:"Переходящий заказ",already_posted:"Уже проведён",posted:"Проведён",error:"Ошибка",blocked:"Заблокирован"};
export default function OzonStockWorker(){
 const [data,setData]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[filter,setFilter]=useState("all");
 const [readiness,setReadiness]=useState<any>(null),[readyError,setReadyError]=useState("");
 const [pilot,setPilot]=useState<any>(null);
 const [pilotInfo,setPilotInfo]=useState<{order:unknown;publication:unknown}|null>(null),[pilotError,setPilotError]=useState(""),[pilotBusy,setPilotBusy]=useState(false);
 const pilotLock=useRef(false);
 const lock=useRef(false);
 async function loadPilot(){
  if(pilotLock.current)return;pilotLock.current=true;setPilotBusy(true);setPilotError("");setPilotInfo(null);setPilot(null);
  try{
   const r=await supabase.functions.invoke("ozon-order-sync",{body:{action:"pilot_status"}});
   if(r.error||!Array.isArray(r.data?.checks))throw Error("Статус пилота недоступен.");
   setPilot(r.data);
   if(r.data.pilot?.posting_number&&["selected","blocked","reserved"].includes(r.data.pilot.state)){
    const [o,p]=await Promise.all([supabase.functions.invoke("ozon-order-sync",{body:{action:"status"}}),supabase.functions.invoke("ozon-fbs-warehouse",{body:{action:"publication_status"}})]);
    if(o.error||p.error||!Array.isArray(o.data?.states)||!Array.isArray(p.data?.rows))throw Error("Не удалось загрузить данные для сверки резерва.");
    setPilotInfo({order:o.data,publication:p.data});
   }
  }catch(e){setPilotError(e instanceof Error?e.message:"Ошибка проверки пилота.");}
  finally{pilotLock.current=false;setPilotBusy(false);}
 }
 async function readReadiness(){try{const r=await supabase.functions.invoke("ozon-order-sync",{body:{action:"activation_readiness"}});if(r.error||!Array.isArray(r.data?.checks))throw Error("Проверка готовности недоступна");setReadiness(r.data);setReadyError("");}catch(e){setReadyError(e instanceof Error?e.message:"Ошибка");}}
 async function load(run=false){if(lock.current)return;lock.current=true;setBusy(true);setError("");try{
  if(run){const r=await supabase.functions.invoke("ozon-order-sync",{body:{action:"worker_preview"}});if(r.error||!r.data?.status)throw Error("Не удалось запустить проверку");}
  const s=await supabase.functions.invoke("ozon-order-sync",{body:{action:"worker_status"}});if(s.error||s.data?.testOnly!==true)throw Error("Исполнитель пока недоступен");setData(s.data);
 }catch(e){setError(e instanceof Error?e.message:"Ошибка");}finally{lock.current=false;setBusy(false)}}
 useEffect(()=>{void load();void readReadiness();void loadPilot()},[]);
 const diagnosis=pilot&&!pilotBusy&&!pilotError?describeFbsReserve(pilot.pilot,pilotInfo?.order,pilotInfo?.publication):null;
 const latest=data?.latest,rows=(data?.rows||[]).filter((r:any)=>filter==="all"||r.result===filter);
 return <section style={{background:"#fff",border:"1px solid #e2e8f0",borderRadius:14,padding:14,display:"grid",gap:10}}>
 <b style={{fontSize:20}}>Исполнитель складских операций</b><div style={{background:"#fffbeb",color:"#92400e",padding:10,borderRadius:8}}>Контрольный запуск: без реальных списаний и резервов. Плановые кандидаты ещё не прошли проверку фактического остатка. Плановое выполнение предусмотрено только в контрольном режиме.</div>
 <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button style={btn} disabled={busy} onClick={()=>void load()}>Обновить</button><button style={btn} disabled={busy} onClick={()=>void load(true)}>{busy?"Проверяю…":"Контрольный запуск"}</button></div>{error&&<div role="alert" style={{color:"#b91c1c"}}>{error}</div>}
 <div style={{border:"1px solid #e2e8f0",borderRadius:8,padding:10,display:"grid",gap:6}}><b>Проверка готовности к запуску</b><button style={btn} onClick={()=>void readReadiness()}>Обновить проверку</button>{readyError&&<small style={{color:"#b91c1c"}}>{readyError}</small>}{readiness&&<><div>Списания: {readiness.stockEnabled?"включены":"выключены"} · Публикация: {readiness.publicationEnabled?"включена":"выключена"}</div>{readiness.checks.map((c:any)=><small key={c.code} style={{color:c.ok?"#166534":"#92400e"}}>{c.ok?"✓":"○"} {({baseline_registered:"Граница зарегистрирована",legacy_period_closed:"Старый период закрыт",both_schemes_fresh:"Обе схемы синхронизированы",no_stale_open_orders:"Нет устаревших открытых заказов",worker_preview_complete:"Контрольный исполнитель завершён",fresh_fbs_readback:"Свежий снимок FBS",all_fbs_positions_match:"FBS совпадает с ERP",no_negative_channel_balance:"Нет отрицательных остатков Ozon",no_uncertain_publications:"Нет неопределённых публикаций"} as Record<string,string>)[c.code]||c.code}</small>)}<small>Новых отправлений: {readiness.newOrders} · FBS: {readiness.latestPublication?readiness.latestPublication.same+"/"+readiness.latestPublication.rows:"снимок ещё не получен"}</small><small>Реальный запуск требует отдельного согласования. Проверка не включает списания и отправку остатков.</small></>}</div>
 <div style={{border:"1px solid #e2e8f0",borderRadius:8,padding:10,display:"grid",gap:6}}><b>Ограниченный пилот FBS</b><small>Один новый заказ. Сверка каждой позиции с Ozon до и после проводки. Общий автоучёт и публикация не включаются.</small><button style={btn} disabled={pilotBusy} onClick={()=>void loadPilot()}>{pilotBusy?"Проверяю…":"Обновить пилот"}</button>{pilotError&&<small role="alert" style={{color:"#b91c1c"}}>{pilotError}</small>}{pilot&&<div>{pilot.pilot?({waiting:"Ожидаем первый заказ",selected:"Заказ выбран",reserved:"Резерв проведён",completed:"Пилот завершён",blocked:"Пилот остановлен",expired:"Разрешение истекло"} as Record<string,string>)[pilot.pilot.state]:"Пилот не разрешён"} {pilot.pilot?.posting_number||""}</div>}
 {diagnosis&&<div role="status" style={{background:"#f8fafc",borderRadius:8,padding:10,display:"grid",gap:4}}><b>{diagnosis.summary}</b>{diagnosis.next&&<small>{diagnosis.next}</small>}{diagnosis.lines.map(line=><small key={line.article}>{line.article} · Ozon: доступно {line.ozonFree}, резерв {line.ozonReserve} · ERP: доступно {line.erpFree}, резерв {line.erpReserve}</small>)}{pilot.pilot?.state==="blocked"&&pilot.pilot.last_result&&<small>Код остановки: {pilot.pilot.last_result}</small>}</div>}{pilot?.checks?.map((c:any)=><div key={c.id}>{c.action} · {c.balances.map((b:any)=>b.article+": "+b.beforeHand+"/"+b.beforeReserved+" → "+b.afterHand+"/"+b.afterReserved).join("; ")}</div>)}</div>
 {data&&<div>Разрешение реального учёта: {data.enabled?"включено":"отключено"}</div>}
 {data?.baseline?<div>Граница начальных остатков: {new Date(data.baseline.boundary).toLocaleString("ru-RU")} · старых отправлений в реестре {data.baseline.observedOrders} · незавершённых при снимке {data.baseline.openAtSnapshot}</div>:data&&<small>Начальная граница ещё не зарегистрирована.</small>}
 {latest&&<><div>Запуск: {new Date(latest.started_at).toLocaleString("ru-RU")} · {latest.status} · {latest.mode}</div><div>Проверено: {latest.summary?.processed||0} из {latest.summary?.visibleOrders??"—"}</div>{latest.summary?.reason&&<div>{latest.summary.reason}</div>}{latest.summary?.truncated&&<small>Показана ограниченная выборка. Полнота не подтверждена.</small>}
 <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{Object.entries(latest.summary?.counts||{}).map(([k,v])=><small key={k}>{label[k]||k}: {String(v)}</small>)}</div><select style={btn} value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Все результаты</option>{Object.entries(label).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
 {rows.map((r:any)=><div key={r.scheme+":"+r.posting_number} style={{borderTop:"1px solid #e2e8f0",paddingTop:8}}><b>{r.scheme} · {r.posting_number}</b><div>{r.source_status} · {r.action||"—"} · {label[r.result]||r.result}</div><small>{r.detail}</small></div>)}</>}
 {data&&!latest&&<small>Контрольных запусков ещё нет.</small>}
 {data?.recent?.length>0&&<details><summary>Последние запуски</summary>{data.recent.map((r:any)=><div key={r.id}>{new Date(r.started_at).toLocaleString("ru-RU")} · {r.mode} · {r.status}</div>)}</details>}
 </section>;
}
