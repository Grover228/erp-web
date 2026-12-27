import {queueReasonLabels} from './edoIncomingQueue.mjs';
import type {UnifiedQueue,CanonicalQueueRow} from './unifiedSignatureQueue.mjs';
const groupName:Record<string,string>={review_required:'Требуется сверка',blocked:'Расхождение',uncertain:'Статус не определён',awaiting_provider:'Ответ оператора',prepared_unverified:'Титул сохранён',separate_route:'Отдельное подписание',canonical_signature:'Действующий маршрут подписи'};
const sourceName:Record<string,string>={'edo:incoming':'Входящие ЭДО','edo:outgoing':'Исходящие УПД','chz:introduction':'Ввод в оборот','chz:historical-withdrawal':'Черновики исторического вывода'};
export default function EdoIncomingQueueSummary({queue,loading=false,preflighting=false,onOpenIncoming}:{queue:UnifiedQueue|null;loading?:boolean;preflighting?:boolean;onOpenIncoming?:()=>void}){
 if(!queue)return <small>Общий список документов пока не подтверждён полностью.</small>;
 if(!queue.knownDocumentCount&&queue.documentCountExact&&!queue.readOnlyDraftGroups&&!queue.queuedCodes)return null;
 return <details className="signature-incoming-card__secondary"><summary>Сводка проверки документов ({queue.documentCountExact?queue.knownDocumentCount:queue.knownDocumentCount?'≥ '+queue.knownDocumentCount:'—'})</summary><div style={{display:'grid',gap:6,minWidth:0,paddingTop:8}}>
  <small>{loading?'Обновляем архив. Показан предыдущий результат.':preflighting?'Автоматически проверяем оригиналы новых входящих, без подписи и отправки.':'Документы из действующих источников. Готовность к подписи подтверждается отдельно.'}</small>
  <small>Входящие: {queue.sources.incoming??'—'} · Исходящие: {queue.sources.outgoing??'—'} · Ввод ЧЗ: {queue.sources.marking??'—'}</small>
  <small>Коды на подпись: {queue.awaitingCodeCount??'—'} · Не в документе: {queue.queuedCodes??'—'}</small>
  {!queue.documentCountExact&&<small role="status">Некоторые источники недоступны, число документов неполное.</small>}
  {queue.readOnlyDraftGroups>0&&<small>На сверке черновиков вывода: {queue.readOnlyDraftGroups}. Не включены в число документов на подпись.</small>}
  {queue.rows.map(raw=>{const r=raw as CanonicalQueueRow;return <div key={r.id} style={{padding:'6px 0',borderTop:'1px solid var(--border,#dbe2ea)',display:'grid',gap:3,minWidth:0,overflowWrap:'anywhere'}}><b>{sourceName[r.source]??'Документ'} · {r.label}{r.number?' · № '+r.number:''}</b><small>{[r.party,r.date].filter(Boolean).join(' · ')||groupName[r.state]||'Реквизиты уточняются'}</small><small>{queueReasonLabels[r.reason]??r.reason}{(r.details??[]).map(d=>' · '+(queueReasonLabels[d]??d)).join('')}</small>{r.action==='outgoing'&&r.selectionId&&<a href={'/erp/?erp_screen=ozon&ozon_tab=fbo&erp_fbo_upd='+encodeURIComponent(r.selectionId)}>Открыть тот же УПД →</a>}{r.action==='incoming'&&r.state==='separate_route'&&<a href="https://markirovka.crpt.ru/" target="_blank" rel="noopener noreferrer">Официальный кабинет ЭДО Лайт →</a>}{r.action==='incoming'&&onOpenIncoming&&<button type="button" className="signature-secondary-action" onClick={onOpenIncoming}>Открыть архив ЭДО →</button>}</div>})}
 </div></details>;
}
