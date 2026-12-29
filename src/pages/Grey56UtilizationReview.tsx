import {useRef,useState} from 'react';
import {supabase} from '../supabase';
import {action,validateGrey56Utilization} from './grey56UtilizationReview.mjs';
export default function Grey56UtilizationReview({disabled=false}:{disabled?:boolean}){
 const lock=useRef(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[review,setReview]=useState<ReturnType<typeof validateGrey56Utilization>>(null);
 async function check(){
  if(disabled||lock.current)return;
  lock.current=true;setBusy(true);setError('');setReview(null);
  try{
   const response=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action}});
   const value=response.error?null:validateGrey56Utilization(response.data);
   if(!value){setError('Свежий остаток или исходный пакет не подтверждён. Ничего не изменено.');return}
   setReview(value);
  }catch{setError('Проверка пока недоступна. Ничего не изменено.')}
  finally{lock.current=false;setBusy(false)}
 }
 return <section aria-label="Серые 56: проверка утилизации" style={{display:'grid',gap:4,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:8,minWidth:0}}>
  <b>Серые 56 · утилизация 1 шт.</b>
  <small>Отчёт Ozon без номера от 30.11.2026, событие 16.11. Проверка выбранной единицы по группе; индивидуальная привязка к событию неизвестна.</small>
  <button type="button" className="signature-secondary-action" disabled={disabled||busy} onClick={()=>void check()}>Проверить остаток серых 56 — утилизация</button>
  {busy&&<small role="status">Сверяем остаток и исходный подтверждённый пакет…</small>}
  {error&&<small role="alert">{error}</small>}
  {review&&<div role="status" style={{display:'grid',gap:3,minWidth:0}}>
   <b>Остаток 5: проект утилизации 1, отдельно сохранены 4 кода выкупа.</b>
   <small>{new Date(review.checkedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК. Только проверка; ничего не сохранено, не подписано и не отправлено.</small>
   <small style={{overflowWrap:'anywhere'}}>Отпечаток проекта: {review.payloadHash}</small>
  </div>}
 </section>
}
