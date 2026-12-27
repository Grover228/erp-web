import {useEffect,useMemo,useRef,useState} from 'react';
import {supabase} from '../supabase';
import EdoNightSourceReview from './EdoNightSourceReview';
import EdoOctoberReportReview from './EdoOctoberReportReview';
import {ACT_CABINET_URL} from './edoNightReview.mjs';
import {buildNightPackage,economicState,packageActionState,remainingReview,selectReviewKeys,checkNightPackageSource,packageKinds,packageNames,incomingReviewMatrix} from './edoNightPackage.mjs';
type Result={state:'checking'|'verified'|'unconfirmed';message?:string};
export default function EdoNightPackage({report,feed,disabled,onOpenArchive,signableKeys=[],titleRefreshKeys=[],preparationKeys=[],manualSignatureKeys=[],onOpenSigning,current=true}:{report:any;feed:unknown;disabled:boolean;onOpenArchive:(key:string)=>void;signableKeys?:string[];titleRefreshKeys?:string[];preparationKeys?:string[];manualSignatureKeys?:string[];onOpenSigning?:(keys:string[])=>void;current?:boolean}){
 const pkg=useMemo(()=>buildNightPackage(report,feed),[report,feed]);
 const matrix=useMemo(()=>incomingReviewMatrix(report?.wholeHistory?report.documents:null,feed),[report,feed]);
 const [selected,setSelected]=useState<string[]>([]),[results,setResults]=useState<Record<string,Result>>({}),[busy,setBusy]=useState(false),[stopping,setStopping]=useState(false),[opened,setOpened]=useState<string|null>(null),[filter,setFilter]=useState<'all'|'selected'>('all');
 const run=useRef(0),lock=useRef(false),stopRequested=useRef(false),modal=useRef<HTMLDialogElement>(null);
 useEffect(()=>{run.current++;lock.current=false;stopRequested.current=false;setBusy(false);setStopping(false);setSelected([]);setResults({});setOpened(null);setFilter('all');return()=>{run.current++;lock.current=false}},[pkg]);
 const actual=pkg?.rows.find(x=>x.selectable&&x.row.documentKey===opened);
 useEffect(()=>{if(actual&&modal.current&&!modal.current.open)modal.current.showModal();else if(!actual&&modal.current?.open)modal.current.close()},[actual]);
 const eligible=selectReviewKeys(pkg);
 const selectedKeys=selected.filter(k=>eligible.includes(k));
 const availableSigningKeys=eligible.filter(k=>signableKeys.includes(k));
 const signingKeys=selectedKeys.filter(k=>availableSigningKeys.includes(k));
 function toggle(k:string){if(busy||disabled||!eligible.includes(k))return;setSelected(prev=>prev.includes(k)?prev.filter(x=>x!==k):[...prev,k])}
 function cancel(){stopRequested.current=true;setStopping(true)}
 async function reviewSelected(){
  if(disabled||lock.current||!pkg||!selectedKeys.length)return;
  const items=pkg.rows.filter(x=>x.selectable&&selectedKeys.includes(x.row.documentKey));
  const id=++run.current;lock.current=true;stopRequested.current=false;setStopping(false);setBusy(true);setResults(prev=>{const next={...prev};for(const item of items)delete next[item.row.documentKey];return next});
  try{
   for(const item of items){
    if(run.current!==id||stopRequested.current)break;
    const key=item.row.documentKey;setResults(prev=>({...prev,[key]:{state:'checking'}}));
    try{
     await checkNightPackageSource(item,(endpoint:string,body:Record<string,unknown>)=>supabase.functions.invoke(endpoint,{body}));
     if(run.current===id)setResults(prev=>({...prev,[key]:{state:'verified'}}));
    }catch(e){
     if(run.current===id)setResults(prev=>({...prev,[key]:{state:'unconfirmed',message:e instanceof Error?e.message:'Источник не подтверждён'}}));
    }
    if(run.current!==id||stopRequested.current)break;
    // One request at a time; a failed item doesn't become ready or block unrelated exact items.
    await new Promise(resolve=>window.setTimeout(resolve,250));
   }
  }finally{if(run.current===id){lock.current=false;setBusy(false);setStopping(false)}}
 }
 if(!pkg)return null;
 const checked=selectedKeys.filter(k=>results[k]?.state==='verified').length;
 const failed=selectedKeys.filter(k=>results[k]?.state==='unconfirmed').length;
 const count=selectedKeys.length;
 const showItems=(kind:string)=>pkg.rows.filter(x=>x.row.sourceKind===kind&&(filter==='all'||selectedKeys.includes(x.row.documentKey)));
 return <section className="edo-package" aria-label="Пакет старых входящих">
  <header className="edo-package__head"><div><h3>Пакет старых входящих · {pkg.total}</h3>{matrix&&<small>Всего ожидают в архиве: {matrix.pending}.</small>}<small>Сверка на {pkg.asOf}. Точное совпадение с архивом: {pkg.exact} из {pkg.total}.</small></div><strong className="edo-package__legal">{availableSigningKeys.length?`Маршрут подписи доступен для ${availableSigningKeys.length} УПД`:'Подпись из этого пакета не включена'}</strong></header>
  {matrix?.groups.map(g=><div className="edo-package__result" key={g.kind}><b>{g.kind==="return_unmarked"?"Возвраты без маркировки":"Документальная сверка одежды"} ({g.count})</b><p>{g.expiredUnsent?"Старые титулы просрочены, отправка не подтверждена.":"Актуальность титулов требует проверки."}</p><button type="button" disabled>Подготовить группу ({g.count}) · пока недоступно</button></div>)}
  {matrix&&matrix.uncertain.length>0&&<small role="status">Неопределённый статус: {matrix.uncertain.length} · требуется сверка, не повторяйте отправку.</small>}
  {pkg.counts.act>0&&<div className="edo-package__result edo-package__result--warning"><b>Акты сверки ({pkg.counts.act})</b> · отдельный маршрут оператора. Проверка и список доступны здесь; подпись PDF в официальном кабинете. <a href={ACT_CABINET_URL} target="_blank" rel="noopener noreferrer">Открыть кабинет</a></div>}
  <EdoOctoberReportReview disabled={disabled||busy}/>
  <div className="edo-package__summary">{packageKinds.map(kind=><span key={kind}><b>{pkg.counts[kind]}</b> {packageNames[kind]}</span>)}</div>
  {!pkg.expected&&<p role="alert" className="edo-archive__warn">Показан актуальный состав ожидающих документов по защищённой сверке. Закрытые документы остаются в архиве; неподтверждённые источники не добавляются автоматически.</p>}
  {pkg.unattached>0&&<small role="alert">В текущем архиве ещё {pkg.unattached} входящих без однозначной принадлежности этому пакету.</small>}
  {pkg.exact!==pkg.total&&<small role="alert">Строки без точного источника показаны отдельно: сверка не подтверждена. При расхождении метаданных источник не открывается.</small>}
  <div className="edo-package__actions">
   <button type="button" disabled={disabled||busy||!eligible.length} onClick={()=>{setSelected(eligible);setFilter('all')}}>Выбрать все для сверки ({eligible.length})</button>
   <button type="button" disabled={disabled||busy||!count} onClick={()=>{setSelected([]);setFilter('all')}}>Снять выбор</button>
   <button type="button" disabled={disabled||busy||!count} onClick={()=>void reviewSelected()}>Проверить источники выбранных ({count})</button>
   {busy&&<button type="button" disabled={stopping} onClick={cancel}>{stopping?"Останавливаем…":"Остановить после текущего"}</button>}
   <button type="button" aria-pressed={filter==='selected'} disabled={busy||!count} onClick={()=>setFilter(filter==='all'?'selected':'all')}>{filter==='selected'?'Показать весь пакет':'Только выбранные'}</button>
  </div>
  <p role="status">Выбрано для сверки: {count}. {busy?'Получаем оригиналы по одному. ':''}Источники проверены: {checked}; не подтверждены: {failed}. Сверка не является подписью. {signingKeys.length?`Из выбранных доступно для отдельной проверки и подписи: ${signingKeys.length}. Остальные исключены.`:null}</p>
  {onOpenSigning&&availableSigningKeys.length>0&&<button className="edo-archive__primary" type="button" disabled={disabled||busy||!signingKeys.length} onClick={()=>onOpenSigning(signingKeys)}>Проверить УКЭП и подписать выбранные ({signingKeys.length})</button>}
  {packageKinds.map(kind=><details key={kind} className="edo-package__group" open><summary>{packageNames[kind]} ({showItems(kind).length})</summary>
   <div className="edo-package__rows">{showItems(kind).map(item=>{const r=item.row,state=economicState(item),manual=current&&item.exact&&item.selectable&&manualSignatureKeys.includes(r.documentKey),prep=current&&item.exact&&item.selectable&&preparationKeys.includes(r.documentKey),legal=manual?{tone:"hold",label:"Титул подготовлен · проверить"}:prep?{tone:"hold",label:"Доступна подготовка титула"}:packageActionState(item,availableSigningKeys,current,titleRefreshKeys),result=results[r.documentKey];return <article key={r.documentKey} className="edo-package__row" data-tone={legal.tone}>
    <div className="edo-package__rowhead"><label><input type="checkbox" aria-label={'Выбрать для сверки '+r.label} checked={selectedKeys.includes(r.documentKey)} disabled={disabled||busy||!item.selectable} onChange={()=>toggle(r.documentKey)}/><b>{r.label}</b></label><button type="button" disabled={disabled||busy||!item.selectable} onClick={()=>manual||prep?onOpenArchive(r.documentKey):setOpened(r.documentKey)}>{manual?"Открыть подпись":prep?"Открыть подготовку":"Открыть сверку"}</button></div>
    <small>{r.date} · {r.sourceKind==='act'?'Сальдо':r.sourceKind==='return'?'Оценка возврата':'Стоимость услуги'}: {r.totalMinor===null?'не подтверждена':(r.totalMinor/100).toLocaleString('ru-RU',{minimumFractionDigits:2})+' ₽'}</small>
    <p className="edo-package__action-label"><b>{legal.label}</b></p>
    <p><b>Экономическая сверка:</b> {state.label}. {r.difference}</p>
    <small>{legal.tone==='ok'?<><b>Экономически сверено, доступна проверка УКЭП перед подписью.</b> Подпись пока не выполнена.</>:<><b>Юридически:</b> не готово. {remainingReview(item)}</>}</small>
    {result&&<small role="status" className={'edo-package__result edo-package__result--'+result.state}>{result.state==='checking'?'Проверяем оригинал и ЭП…':result.state==='verified'?'Оригинал и ЭП получены; контроль хэшей совпал (не юридическая готовность).':result.message||'Источник не подтверждён.'}</small>}
    <details><summary>Основание сверки</summary><p>{r.evidence}</p></details>
   </article>})}</div></details>)}
  {actual&&<dialog ref={modal} className="edo-archive__modal" aria-labelledby="edo-package-modal-title" onCancel={e=>{e.preventDefault();setOpened(null)}} onClick={e=>{if(e.target===e.currentTarget)setOpened(null)}}>
   <div className="edo-archive__modal-shell"><header className="edo-archive__modal-header"><div><small>Сверка выбранного документа</small><h2 id="edo-package-modal-title">{actual.row.label}</h2></div><button type="button" aria-label="Закрыть сверку" onClick={()=>setOpened(null)}>✕</button></header>
   <div className="edo-archive__modal-body"><>{actual.exact?<EdoNightSourceReview key={actual.row.documentKey} row={{...actual.row,asOf:pkg.asOf}} documentKey={actual.row.documentKey} disabled={disabled||busy}/>:<section className="edo-archive__detail"><b>Точный источник не подтверждён</b><p>{actual.row.evidence}</p><p>{actual.row.difference}</p><button type="button" disabled={disabled||busy} onClick={()=>{const key=actual.row.documentKey;setOpened(null);onOpenArchive(key)}}>Открыть карточку архива</button></section>}<p>{remainingReview(actual)}</p>{titleRefreshKeys.includes(actual.row.documentKey)&&<button type="button" disabled={disabled||busy} onClick={()=>{const key=actual.row.documentKey;setOpened(null);onOpenArchive(key)}}>Открыть карточку титула</button>}</></div>
   <footer className="edo-archive__modal-footer"><small>Только проверка. Никаких подписей и отправок.</small><button type="button" onClick={()=>setOpened(null)}>Закрыть</button></footer></div>
  </dialog>}
 </section>
}
