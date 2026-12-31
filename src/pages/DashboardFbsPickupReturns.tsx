import ReturnPickupBarcode from "./ReturnPickupBarcode";
import {useTaskDisclosure} from "./useTaskDisclosure";
import {pickupCountText} from "./fbsPickupReturns.mjs";
import type {FbsPickupFeed} from "./useFbsPickupReturns";
import "./fbs-pickup-returns.css";
const date=(value:string)=>new Date(value).toLocaleDateString("ru-RU",{timeZone:"Europe/Moscow",day:"numeric",month:"short"});
export function FbsPickupList({feed}:{feed:FbsPickupFeed}){
 const {summary,failed,busy,reload}=feed;
 return <div className="fbs-pickup-list">
  <div className="fbs-pickup-title"><b>Возвраты Ozon к получению: {pickupCountText(summary)}</b><button type="button" disabled={busy} onClick={()=>void reload()}>{busy?"Проверяем…":"Обновить"}</button></div>
  {failed&&<small role="status">Не удалось подтвердить возвраты.</small>}
  {summary.unknown&&!failed&&<small role="status">{summary.staleCount?"Часть возвратов устарела; нужна сверка с Ozon.":"Полный актуальный список не подтверждён."}</small>}
  {summary.lastSeen&&<small>Зеркало Ozon: {new Date(summary.lastSeen).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} МСК</small>}
  {summary.count===0&&<small>Нет подтверждённых возвратов к получению.</small>}
  {summary.rows.map(row=><article key={row.key} className="fbs-pickup-item">
   <b>{row.article||row.product_name||"Товар"} · {row.quantity} шт. · {row.scheme}</b>
   <small>В пункте выдачи{row.status_changed_at&&Number.isFinite(Date.parse(row.status_changed_at))?" с "+date(row.status_changed_at):""}</small>
   <small><a href="https://seller.ozon.ru/app/returns/main?tab=40&sort=StatusDate&sortingType=Desc" target="_blank" rel="noopener noreferrer">Возврат №{row.return_id}: срок бесплатного хранения и получение в Ozon</a></small>
  </article>)}
  {summary.rows.length>0&&<small>Проверьте способ получения в Ozon Seller. Приёмку на склад подтвердите после фактического получения.</small>}
 </div>;
}
export default function DashboardFbsPickupReturns({feed,onOpen}:{feed:FbsPickupFeed;onOpen:()=>void}){
 const {summary}=feed;
 const {open,toggle}=useTaskDisclosure(summary.knownCount>0);
 return <section className="production-fbs-tasks fbs-pickup-dashboard" aria-label="Возвраты Ozon" style={{padding:open?undefined:0}}>
  <button type="button" className="fbs-pickup-header" data-ready={summary.knownCount>0} aria-expanded={open} onClick={toggle}><b>Возвраты Ozon: {pickupCountText(summary)} к получению</b><span>{open?"−":"+"}</span></button>
  {open&&<><FbsPickupList feed={feed}/><ReturnPickupBarcode ready={summary.rows.some(row=>row.scheme==="FBS")}/><button type="button" className="fbs-pickup-open" onClick={onOpen}>Открыть возвраты Ozon →</button></>}
 </section>
}
