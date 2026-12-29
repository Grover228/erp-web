import {useState,useRef} from 'react';
import {supabase} from '../supabase';
import {groupedPreviewAction,validateGroupedPreview} from './groupedWithdrawalPreview.mjs';
const money=(n:number)=>(n/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
export default function GroupedWithdrawalPreview({disabled=false}:{disabled?:boolean}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<ReturnType<typeof validateGroupedPreview>>(null);
 const lock=useRef(false);
 async function preview(){
  if(disabled||lock.current)return;lock.current=true;setBusy(true);setError('');setResult(null);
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
  <b>Групповой проект · 2143 продажи</b><small>Проверка состава по отчётам Ozon и свежим данным ГИС. Без списания, подписи или отправки.</small>
  <button type="button" className="signature-secondary-action" disabled={disabled||busy} onClick={()=>void preview()}>Подготовить проект 2143 продаж</button>
  {busy&&<small role="status">Проверяем три исторические выборки и фактические даты…</small>}
  {error&&<small role="alert">{error}</small>}
  {result&&<div role="status"><b>Проект проверен: {result.documentCount} документов · {result.count} шт. · {money(result.totalMinor)}</b><small style={{display:'block'}}>Не документы на подпись. Остаток 229 кодов вне проекта.</small>
   <small style={{display:'block',overflowWrap:'anywhere'}}>Отпечаток проекта: {result.allocationDigest}</small><details><summary>108 документов по датам и отчётам</summary>{result.documents.map(d=><small style={{display:'block',overflowWrap:'anywhere'}} key={d.date+'|'+d.reference}>{d.date} · {d.reference} · {d.quantity} шт. · {money(d.totalMinor)}</small>)}</details>
  </div>}
 </section>
}
