import WithdrawalBatchOwnerSigning from './WithdrawalBatchOwnerSigning';
import {useState,useRef,useEffect} from 'react';
import {supabase} from '../supabase';
import {groupedPreviewAction,validateGroupedPreview,groupedDraftPrepareAction,groupedDraftReadbackAction,validatePreparedDraft} from './groupedWithdrawalPreview.mjs';
const money=(n:number)=>(n/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
export default function GroupedWithdrawalPreview({disabled=false,completed=false,onStatus}:{disabled?:boolean;completed?:boolean;onStatus?:(status:any)=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<ReturnType<typeof validateGroupedPreview>>(null);
 const lock=useRef(false);
 const [draft,setDraft]=useState<Awaited<ReturnType<typeof validatePreparedDraft>>>(null);
 const [draftBusy,setDraftBusy]=useState(false),[draftError,setDraftError]=useState('');
 const draftLock=useRef(false);
 async function readback(){
  if(draftLock.current)return;draftLock.current=true;setDraftBusy(true);setDraftError('');
  try{
   const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:groupedDraftReadbackAction}});
   if(error)throw Error('Журнал пока не подтверждён');
   const parsed=await validatePreparedDraft(data);if(!parsed)throw Error('Состав сохранённого пакета не подтверждён');
   setDraft(parsed);
  }catch(e){setDraftError(e instanceof Error?e.message:'Журнал не подтверждён')}
  finally{draftLock.current=false;setDraftBusy(false)}
 }
 useEffect(()=>{void readback()},[]);
 async function prepareDraft(){
  if(disabled||busy||draftLock.current||!result||draft?.prepared)return;
  draftLock.current=true;setDraftBusy(true);setDraftError('');
  try{
   const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:groupedDraftPrepareAction,expectedAllocationDigest:result.allocationDigest}});
   if(error)throw Error('Не удалось подтвердить сохранение. Обновите журнал перед повтором.');
   const parsed=await validatePreparedDraft(data);
   if(!parsed?.prepared||parsed.allocationDigest!==result.allocationDigest)throw Error('Сохранение не подтверждено. Обновите журнал.');
   setDraft(parsed);window.dispatchEvent(new Event("erp:historical-signature-updated"));
  }catch(e){setDraftError(e instanceof Error?e.message:'Сохранение не подтверждено')}
  finally{draftLock.current=false;setDraftBusy(false)}
 }
 async function preview(){
  if(disabled||lock.current||draftLock.current)return;lock.current=true;setBusy(true);setError('');setResult(null);
  try{
   const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:groupedPreviewAction}});
   if(error){let reason='';try{reason=(await error.context?.json?.())?.error||''}catch{}throw Error(reason||'Проверка не подтверждена')}
   const parsed=validateGroupedPreview(data);if(!parsed)throw Error('Состав проекта не подтверждён');
   setResult(parsed);
  }catch(e){
   const reason=e instanceof Error?e.message:'';
   const reasons:Record<string,string>={'GIS exact cohort unavailable':'Историческая выборка неполная','exact_cohort_unconfirmed':'Историческая выборка не подтверждена','chronology capacity insufficient':'Не хватает кодов на фактическую дату','MOD unverified':'Место деятельности не подтверждено','gis_auth_expired':'Требуется обновить сеанс Честного знака','local_changed':'Локальный состав изменился','check_in_progress':'Идёт другая проверка','route_timeout':'Проверка не завершилась за отведённое время'};
   setError(reasons[reason]||'Проект не подтверждён. Данные не изменились.');
  }finally{lock.current=false;setBusy(false)}
 }
 return <section aria-label="Проект группового вывода" style={{display:'grid',gap:4,minWidth:0,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:8}}>
  <b>{completed?"Завершённый пакет · 2143 продажи":"Групповой проект · 2143 продажи"}</b>{!completed&&<><small>Проверка состава по отчётам Ozon и свежим данным ГИС. Без списания, подписи или отправки.</small>
  <button type="button" className="signature-secondary-action" disabled={disabled||busy||draftBusy} onClick={()=>void preview()}>Подготовить проект 2143 продаж</button></>}
  {busy&&<small role="status">Проверяем три исторические выборки и фактические даты…</small>}
  {error&&<small role="alert">{error}</small>}
  {draft?.prepared&&'documents' in draft&&<div role="status"><b>{completed?"Сохранён пакет: 108 подтверждённых документов":"Сохранён пакет: 108 черновиков"} · 2143 шт. · {money(60791328)}</b><small style={{display:'block'}}>{completed?"Вывод подтверждён. Архив документов ниже.":"Черновики сохранены. Статус подписи ниже."}</small><small style={{display:'block',overflowWrap:'anywhere'}}>Отпечаток пакета: {draft.manifestHash}</small><details><summary>{completed?"Документы пакета (108)":"Сохранённые черновики (108)"}</summary>{draft.documents.map(d=><small key={d.id} style={{display:'block'}}>{d.date} · {d.reference} · {d.count} шт. · {money(d.totalMinor)}</small>)}</details></div>}
  {draft?.prepared&&<WithdrawalBatchOwnerSigning onStatus={onStatus}/>}
  <button type="button" className="signature-secondary-action" disabled={busy||draftBusy} onClick={()=>void readback()}>Обновить сохранённые черновики</button>
  {draftBusy&&<small role="status">Проверяем журнал черновиков…</small>}{draftError&&<small role="alert">{draftError}</small>}
  {result&&<div role="status"><b>Проект проверен: {result.documentCount} документов · {result.count} шт. · {money(result.totalMinor)}</b><small style={{display:'block'}}>Не документы на подпись. Остаток 229 кодов вне проекта.</small>
   <small style={{display:'block',overflowWrap:'anywhere'}}>Отпечаток проекта: {result.allocationDigest}</small><details><summary>108 документов по датам и отчётам</summary>{result.documents.map(d=><small style={{display:'block',overflowWrap:'anywhere'}} key={d.date+'|'+d.reference}>{d.date} · {d.reference} · {d.quantity} шт. · {money(d.totalMinor)}</small>)}</details>
   {!draft?.prepared&&<button type="button" className="signature-secondary-action" disabled={disabled||busy||draftBusy} onClick={()=>void prepareDraft()}>Сохранить 108 черновиков</button>}
  </div>}
 </section>
}
