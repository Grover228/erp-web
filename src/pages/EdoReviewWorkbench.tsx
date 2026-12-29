import type {SignaturePriorityFeed} from "./useSignaturePriority";
import EdoReturnGroupInspection from "./EdoReturnGroupInspection";
import EdoIncomingQueueSummary from "./EdoIncomingQueueSummary";
export default function EdoReviewWorkbench({priority}:{priority:SignaturePriorityFeed}){
 const matrix=priority.incoming.failed?null:priority.incoming.data?.matrix;
 const reviewCount=priority.active.reviewCount;
 const busy=priority.incoming.loading;
 const incomingCount=priority.summary.incomingCount;
 return <section className="signature-incoming-card" aria-label="Сверка ЭДО и внешние документы">
 <b>Сверка ЭДО и внешние документы</b><small>История, документы на проверке и отдельные маршруты. Готовые к подписи в ERP собираются на дашборде.</small>
 <button type="button" className="signature-secondary-action" disabled={busy} onClick={()=>{void priority.incoming.reload();void priority.edo.reload()}}>Обновить сверку ЭДО</button>
 <small>Входящие: {incomingCount??"—"} · вне активной подписи: {reviewCount??"—"}</small>
    {matrix&&<div style={{display:"grid",gap:5}}>
    {matrix.returns>0&&<b>Возвраты Ozon: {matrix.returns}</b>}

    {matrix.ungroupedReturns>0&&<small>Возвраты без подтверждённой группы: {matrix.ungroupedReturns}</small>}
    {matrix.acts>0&&<details><summary>Акты PDF: {matrix.acts} · сверено {matrix.actHandoffs.filter(a=>a.status==='matched').length}</summary>
     <div style={{display:'grid',gap:6,paddingTop:6,minWidth:0}}>
      <small>Подписание только лично в официальном кабинете. Сверка оборотов не означает юридическую готовность.</small>
      {(['matched','owner_accepted','hold'] as const).map(state=>{const acts=matrix.actHandoffs.filter(a=>a.status===state);return acts.length>0&&<div key={state} style={{display:'grid',gap:4}}><b>{state==='matched'?'Сверено по учёту':state==='owner_accepted'?'Сальдо подтверждено владельцем; не независимо':'Требуется уточнение'} · {acts.length}</b>{acts.map(a=><div key={a.key} style={{padding:'5px 0',borderBottom:'1px solid var(--border,#dbe2ea)',overflowWrap:'anywhere'}}><small>{a.label} · {a.date} · сальдо {(a.balanceMinor/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})} ₽</small><small style={{display:'block'}}>{a.difference}</small><small style={{display:'block'}}>{a.cabinet}</small></div>)}</div>})}
      {matrix.actHandoffs.length!==matrix.acts&&<small>Часть актов не подтверждена для перехода.</small>}
      <a href="https://markirovka.crpt.ru/login-kep" target="_blank" rel="noopener noreferrer">Открыть официальный кабинет →</a>
      <button type="button" className="signature-secondary-action" onClick={()=>void priority.incoming.reload()}>Обновить статусы после подписи в кабинете</button>
     </div></details>}
    {matrix.services>0&&<small>УПД услуг: {matrix.services}{matrix.serviceUncertain>0?" · неопределённый статус: "+matrix.serviceUncertain:" · требуют проверки"}</small>}
    {matrix.unmapped>0&&<small>Вне проверенного пакета: {matrix.unmapped} · нужна сверка источника</small>}
   </div>}
   <EdoReturnGroupInspection groups={(matrix?.groups??[]).filter(g=>!priority.active.returnGroups.some(a=>a.kind===g.kind&&a.batchId===g.batchId))} disabled={busy} allowSignature/>
   <div className="signature-incoming-card__secondary"><small>{reviewCount===null?"Статус проверки не подтверждён":reviewCount>0?"Требуется проверка: "+reviewCount:"Все доступные документы сверены"}</small><small>Оригиналы и полный список доступны ниже в архиве.</small></div>
   {priority.summary.incomingUnknown&&<small>Часть статусов ещё не подтверждена.</small>}
 <EdoIncomingQueueSummary queue={priority.unified} loading={busy} preflighting={false}/>
 </section>
}
