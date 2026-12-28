import {useEffect,useState,useRef,useCallback} from "react";
import {supabase} from "../supabase";
import {useTaskDisclosure} from "./useTaskDisclosure";
import {readYandexDashboardReport} from "./yandexDashboardReport.mjs";

type Line={lineId:string;offerId:string;quantity:number};
type Order={orderId:string;remoteStatus:string;createdAt:string;updatedAt:string;lines:Line[]};
type Report={checkedAt:string;period:{from:string;to:string};orders:Order[]};
const label:Record<string,string>={PLACING:"Оформляется",RESERVED:"Зарезервирован Маркетом",PENDING:"Ожидает обработки",PROCESSING:"В обработке",UNPAID:"Не оплачен"};
export default function DashboardYandexOrders({openOrders}:{openOrders:()=>void}){
 const [report,setReport]=useState<Report|null>(null),[state,setState]=useState<"loading"|"ready"|"failed">("loading");
 const running=useRef(false),mounted=useRef(false);
 const refresh=useCallback(async()=>{
  if(running.current)return;
  running.current=true;setState("loading");
  try{
   const {data,error}=await supabase.functions.invoke("yandex-market-readonly",{body:{action:"orders_preview"}});
   if(error)throw Error("unavailable");
   const next=readYandexDashboardReport(data) as Report|null;
   if(!next)throw Error("incomplete");
   if(mounted.current){setReport(next);setState("ready");}
  }catch{if(mounted.current)setState("failed");}
  finally{running.current=false;}
 },[]);
 useEffect(()=>{
  mounted.current=true;void refresh();
  const whenVisible=()=>{if(document.visibilityState==="visible")void refresh();};
  const timer=window.setInterval(whenVisible,300000);
  document.addEventListener("visibilitychange",whenVisible);
  return()=>{mounted.current=false;window.clearInterval(timer);document.removeEventListener("visibilitychange",whenVisible);};
 },[refresh]);
 const fresh=state==="ready"&&!!report;
 const {open,toggle}=useTaskDisclosure(state==="failed"||!!report?.orders.length);
 return <section className="production-fbs-tasks" aria-label="Заказы Яндекс Маркета" style={{padding:open?undefined:0,minWidth:0}}>
  <button aria-expanded={open} onClick={toggle} type="button" style={{display:"flex",justifyContent:"space-between",gap:6,width:"100%",textAlign:"left",fontWeight:700,alignItems:"center",background:"var(--erp-surface)",color:"var(--erp-text)",border:"1px solid var(--erp-border)",borderRadius:8,padding:8}}><span>Яндекс Маркет: {fresh?report.orders.length:state==="loading"?"загрузка…":"—"}</span><span aria-hidden>{open?"−":"+"}</span></button>
  {open&&<div style={{display:"grid",gap:6,padding:8,fontSize:13,minWidth:0}}>
   <header className="production-dashboard-panel-header"><h2>Заказы Яндекс Маркета</h2><button type="button" onClick={openOrders} className="production-fbs-open">Открыть заказы</button></header>
   <p role="status" style={{margin:0}}>{state==="loading"?"Обновляю заказы…":state==="failed"?"Не удалось получить свежий список.":report?.orders.length?"Заказы к проверке и обработке":"Заказов к обработке за последние 30 дней не найдено."}</p>
   {report&&<small>Период: {report.period.from} — {report.period.to}. {fresh?"Сверено":"Последняя сверка"}: {new Date(report.checkedAt).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})}</small>}
   {report?.orders.map(o=><article key={o.orderId} style={{border:"1px solid var(--erp-border)",borderRadius:8,padding:8,overflowWrap:"anywhere"}}>
    <strong>Заказ {o.orderId}</strong><div>{label[o.remoteStatus]||"Статус требует проверки"}</div>
    {o.lines.map(l=><div key={l.lineId}>{l.offerId} × {l.quantity} шт.</div>)}
    <small>Срок отгрузки не подтверждён</small>
   </article>)}
   <p style={{margin:0,color:"var(--erp-text-muted)"}}>Пока только просмотр. Автоматическое уведомление, срок отгрузки и печать этикеток Яндекса ещё не подключены.</p>
   <button type="button" onClick={()=>void refresh()} disabled={state==="loading"}>Обновить</button>
  </div>}
 </section>
}
