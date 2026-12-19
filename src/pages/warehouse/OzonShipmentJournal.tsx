import { useEffect, useState } from "react";
import { supabase } from "../../supabase";
import SalesPage from "./SalesPage";
import "./ozon-shipment-journal.css";

const labels: Record<string,string> = {
  awaiting_approve: "Ждёт подтверждения", awaiting_verification: "На проверке", awaiting_packaging: "К сборке",
  awaiting_deliver: "К передаче в доставку", acceptance_in_progress: "На приёмке", delivering: "В доставке",
  delivered: "Доставлено", cancelled: "Отменено", not_accepted: "Не принято", arbitration: "Спор",
  client_arbitration: "Спор покупателя", ready_for_pickup: "Готово к выдаче", driver_pickup: "Курьер забирает",
};
const sublabels: Record<string,string> = {
  posting_created: "Создано", posting_transferring_to_delivery: "Передаётся в доставку",
  posting_on_way_to_city: "В пути", posting_in_pickup_point: "В пункте выдачи",
  posting_received: "Получено покупателем", posting_delivered: "Доставлено", posting_canceled: "Отменено",
};
const operations: Record<string,string> = {reserve:"Зарезервировано",release:"Резерв снят",debit:"Списано со склада"};
const warehouse: Record<string,string> = {OZON_FBS:"ФБС",OZON_FBO:"ФБО",PRIMARY:"Основной"};
const human = (status:string, substatus?:string|null) => (substatus && sublabels[substatus]) || labels[status] || status;
const time = (value:string|null) => value ? new Date(value).toLocaleString("ru-RU",{dateStyle:"short",timeStyle:"short",timeZone:"Europe/Moscow"}) : "—";
const PAGE=25;
type StatusRow={scheme:string;status:string;substatus:string|null;live_count:number};
type ReturnOzon={id:string;scheme:string;posting:string;article:string;sku:string;quantity:number;status:string;label:string;changedAt:string|null};
type Product={sku:string;offer_id:string;name:string;quantity:number};
type Shipment={
  scheme:"FBS"|"FBO";postingNumber:string;orderNumber:string|null;orderId:string|null;status:string;substatus:string|null;
  orderedAt:string|null;shipmentDate:string|null;seenAt:string;product:Product;
  operations:{action:string;at:string;warehouse:string|null;quantity:number|null}[];
  returns:{id:string;at:string;article:string;quantity:number;warehouse:string|null}[];
  history:{status:string;substatus:string|null;observedAt:string}[];
};
type Journal={rows:Shipment[]; total:number; sync:{scheme:string;refreshedAt:string|null;status:string}[]};

function useStatusDictionary(){
  const [statuses,setStatuses]=useState<StatusRow[]>([]);
  const [error,setError]=useState(false);
  const [loading,setLoading]=useState(true);
  useEffect(()=>{
    let active=true;
    void supabase.functions.invoke("ozon-order-sync",{body:{action:"shipment_statuses"}}).then(({data,error})=>{
      if(!active)return;
      if(error||!Array.isArray(data)){setError(true);}else setStatuses(data);
      setLoading(false);
    },()=>{if(active){setError(true);setLoading(false);}});
    return ()=>{active=false;};
  },[]);
  return {statuses,error,loading};
}

export function OzonShipmentStatuses(){
 const {statuses,error,loading}=useStatusDictionary();
 return <section className="ship-journal" aria-label="Статусы Ozon">
  <header><h2>Статусы Ozon</h2><p>Коды, которые пришли из Ozon по ФБС и ФБО. Они не меняют статусы внутренних документов.</p></header>
  {loading&&<p role="status">Загружаю статусы…</p>}
  {error&&<p role="alert">Не удалось загрузить справочник статусов Ozon.</p>}
  {!loading&&!error&&!statuses.length&&<p>Ozon пока не передал ни одного статуса.</p>}
  {["FBS","FBO"].map(s=><section className="ship-panel" key={s}>
   <h3>{s==="FBS"?"ФБС":"ФБО"}</h3>
   {statuses.filter(x=>x.scheme===s).map(x=><div className="ship-dictionary-row" key={x.status+":"+x.substatus}>
    <b>{human(x.status,x.substatus)}</b><span><code>{x.status}</code>{x.substatus&&<> · <code>{x.substatus}</code></>}</span><span>{x.live_count} отпр.</span>
   </div>)}
  </section>)}
 </section>;
}

export default function OzonShipmentJournal(){
 const [legacy,setLegacy]=useState(false);
 const [scheme,setScheme]=useState("");
 const [status,setStatus]=useState("");
 const [input,setInput]=useState("");
 const [query,setQuery]=useState("");
 const [page,setPage]=useState(0);
 const [refresh,setRefresh]=useState(0);
 const [journal,setJournal]=useState<Journal|null>(null);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState(false);
 const {statuses}=useStatusDictionary();
 const [returnStatus,setReturnStatus]=useState<"idle"|"loading"|"ok"|"error">("idle");
 const [remoteReturns,setRemoteReturns]=useState<ReturnOzon[]>([]);
 function loadReturns(){
  if(returnStatus==="loading"||returnStatus==="ok")return;
  setReturnStatus("loading");
  const now=new Date(), from=new Date(now.getTime()-30*86400000);
  void supabase.functions.invoke("ozon-stock-evidence",{body:{action:"returns",from:from.toISOString(),to:now.toISOString()}})
   .then(({data,error})=>{
    if(error||!Array.isArray(data?.rows)){setReturnStatus("error");return;}
    setRemoteReturns(data.rows);setReturnStatus("ok");
   },()=>setReturnStatus("error"));
 }

 useEffect(()=>{
  if(legacy)return;
  let active=true;
  setLoading(true);setError(false);setJournal(null);
  void supabase.functions.invoke("ozon-order-sync",{body:{action:"shipment_journal",scheme:scheme||null,status:status||null,query:query||null,page}}).then(({data,error})=>{
   if(!active)return;
   if(error||!data||!Array.isArray(data.rows)||!Array.isArray(data.sync)||typeof data.total!=="number"){setError(true);}else setJournal(data);
   setLoading(false);
  },()=>{if(active){setError(true);setLoading(false);}});
  return ()=>{active=false;};
 },[scheme,status,query,page,refresh,legacy]);
 const filters=Array.from(new Set(statuses.filter(s=>!scheme||s.scheme===scheme).map(s=>s.status)));
 return <section className="ship-journal">
  <header className="ship-header"><div><h2>{legacy?"Прямые продажи":"Продажи / Отгрузки Ozon"}</h2><p>{legacy?"Старые ручные документы. Заказы Ozon сюда не дублируются.":"Одна строка на товар в конкретном отправлении."}</p></div><button type="button" onClick={()=>setLegacy(!legacy)}>{legacy?"К отгрузкам Ozon":"Прямые продажи"}</button></header>
  {legacy?<SalesPage />:<>
   <form className="ship-filters" onSubmit={e=>{e.preventDefault();setPage(0);setQuery(input.trim());}}>
    <label>Схема<select value={scheme} onChange={e=>{setPage(0);setStatus("");setScheme(e.target.value);}}><option value="">ФБС и ФБО</option><option value="FBS">ФБС</option><option value="FBO">ФБО</option></select></label>
    <label>Статус Ozon<select value={status} onChange={e=>{setPage(0);setStatus(e.target.value);}}><option value="">Все статусы</option>{filters.map(s=><option value={s} key={s}>{labels[s]||s}</option>)}</select></label>
    <label className="ship-query">Поиск<input placeholder="Товар, артикул, заказ или отправление" value={input} maxLength={110} onChange={e=>setInput(e.target.value)}/></label>
    <button type="submit">Найти</button>
    <button type="button" disabled={loading} onClick={()=>{setRefresh(x=>x+1);if(returnStatus!=="loading")setReturnStatus("idle");}}>Обновить экран</button>
   </form>
   <p className="ship-note">Поставка на ФБО не является продажей. Заказы ФБО отображаются по данным Ozon; журнал сам не проводит списаний.</p>
   {loading&&<p role="status">Загружаю журнал…</p>}
   {error&&<p role="alert">Не удалось загрузить журнал Ozon. Остатки и документы не изменены.</p>}
   {journal&&<>
    <div className="ship-meta"><span>Позиций: {journal.total}</span>{journal.sync.map(x=><span key={x.scheme}>
     {x.scheme==="FBS"?"ФБС":"ФБО"}: {time(x.refreshedAt)}{x.status!=="completed"?" · обновление не подтверждено":""}
    </span>)}</div>
    {!journal.rows.length&&<p>По этим условиям товаров нет.</p>}
    {journal.rows.map(row=><ShipmentCard key={[row.scheme,row.postingNumber,row.product.sku,row.product.offer_id].join(":")} row={row} returnStatus={returnStatus} loadReturns={loadReturns} remoteReturns={remoteReturns.filter(r=>r.scheme===row.scheme&&r.posting===row.postingNumber&&String(r.sku)===row.product.sku)}/>)}
    {journal.total>PAGE&&<nav className="ship-pagination" aria-label="Страницы журнала">
      <button disabled={page===0||loading} onClick={()=>setPage(x=>x-1)}>Назад</button>
      <span>Страница {page+1} из {Math.ceil(journal.total/PAGE)}</span>
      <button disabled={(page+1)*PAGE>=journal.total||loading} onClick={()=>setPage(x=>x+1)}>Далее</button>
    </nav>}
   </>}
  </>}
 </section>;
}

function ShipmentCard({row,remoteReturns,returnStatus,loadReturns}:{row:Shipment;remoteReturns:ReturnOzon[];returnStatus:string;loadReturns:()=>void}){
 const last=row.operations.at(-1);
 const captions={FBS:"ФБС",FBO:"ФБО"};
 return <details className="ship-row" onToggle={e=>{if(e.currentTarget.open&&returnStatus==="idle")loadReturns();}}>
  <summary>
   <div><b>{row.product.name||row.product.offer_id||row.product.sku}</b><small>{row.product.offer_id||("SKU "+row.product.sku)}</small></div>
   <div><b>{row.product.quantity} шт. · {captions[row.scheme]}</b><small>{row.postingNumber}</small></div>
   <div><b>{human(row.status,row.substatus)}</b><small>Статус Ozon</small></div>
   <div><b>{row.returns.length?"Возврат принят":last?(operations[last.action]||last.action):"Нет записи о проведении"}</b><small>Складской учёт ERP</small></div>
  </summary>
  <div className="ship-detail">
   <dl><dt>Номер заказа Ozon</dt><dd>{row.orderNumber||"Не передан"}</dd><dt>Номер отправления</dt><dd>{row.postingNumber}</dd><dt>SKU Ozon</dt><dd>{row.product.sku}</dd><dt>ID заказа Ozon</dt><dd>{row.orderId||"Не передан"}</dd><dt>Заказ получен</dt><dd>{time(row.orderedAt)}</dd><dt>Дата отгрузки в данных Ozon</dt><dd>{time(row.shipmentDate)}</dd><dt>Коды статуса</dt><dd><code>{row.status}</code>{row.substatus&&<> · <code>{row.substatus}</code></>}</dd></dl>
   <div><h3>Записи ERP по этому товару</h3>{!row.operations.length&&!row.returns.length&&<p>По этой позиции нет подтверждённых складских записей в журнале ERP.</p>}
    {row.operations.map((m,i)=><p key={m.action+i}>{time(m.at)} · {operations[m.action]||m.action}{m.quantity!=null&&<> · {m.quantity} шт.</>}{m.warehouse&&<> · {warehouse[m.warehouse]||m.warehouse}</>}</p>)}
    {row.returns.map((m,i)=><p key={m.id+i}>{time(m.at)} · Возврат {m.id} принят, {m.article||m.sku} · {m.quantity} шт.{m.warehouse&&<> · {warehouse[m.warehouse]||m.warehouse}</>}</p>)}
   </div>
   <div><h3>Наблюдения Ozon</h3><p className="ship-note">Время, когда ERP увидела статус, не время события. Старые переходы могут отсутствовать.</p>
    {row.history.map((h,i)=><p key={h.observedAt+i}>{time(h.observedAt)} · {human(h.status,h.substatus)}</p>)}
    <h3>Возвраты по данным Ozon</h3>
    {returnStatus==="loading"&&<p>Загружаю статусы возвратов…</p>}
    {returnStatus==="error"&&<p>Статусы возвратов не загрузились. <button type="button" onClick={loadReturns}>Повторить</button></p>}
    {returnStatus==="ok"&&!remoteReturns.length&&<p className="ship-note">За последние 30 дней Ozon не вернул обновлений по возвратам этого отправления.</p>}
    {returnStatus==="ok"&&remoteReturns.map(r=><p key={r.id}>{time(r.changedAt)} · {r.label||r.status||"Статус не передан"} · {r.article||r.sku}, {r.quantity} шт. · № {r.id}</p>)}
   </div>
  </div>
 </details>;
}
