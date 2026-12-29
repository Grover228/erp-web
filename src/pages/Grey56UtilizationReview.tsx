import {useRef,useState,useEffect} from 'react';
import WithdrawalBatchOwnerSigning from './WithdrawalBatchOwnerSigning';
import {supabase} from '../supabase';
import {action,validateGrey56Utilization} from './grey56UtilizationReview.mjs';
export default function Grey56UtilizationReview({disabled=false}:{disabled?:boolean}){
 const lock=useRef(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[review,setReview]=useState<ReturnType<typeof validateGrey56Utilization>>(null);
 const [draft,setDraft]=useState<{manifestHash:string;allocationDigest:string;totalMinor:0}|null>(null);
 const fixed='1662c25a86f2637e24f7004a8e30e20ce840653bbb2cd44a7877eebed880e220';
 function parseDraft(v:any){const b=v?.batch,d=b?.documents?.[0];if(v?.prepared!==true||b.id!=='96442ac3-0b1f-4dfb-906b-ec18050862a4'||b.documents.length!==1||d.id!=='b3774db1-ede4-4f60-b19c-b2eb0f70a7b5'||d.payloadHash!==fixed||d.count!==1||d.totalMinor!==0)return null;return {manifestHash:b.manifestHash,allocationDigest:b.allocationDigest,totalMinor:0 as const}}
 async function readDraft(){const r=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:'withdrawal_grey56_utilization_draft_status'}});if(!r.error)setDraft(parseDraft(r.data));}
 useEffect(()=>{void readDraft().catch(()=>{})},[]);
 async function save(){if(disabled||lock.current||review?.payloadHash!==fixed||draft)return;
  if(!window.confirm('Сохранить один черновик утилизации серой шапки 56 без подписи и отправки?'))return;
  lock.current=true;setBusy(true);setError('');
  try{const r=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:'withdrawal_grey56_utilization_draft_prepare',expectedPayloadHash:fixed,explicitOwnerApproval:true}});if(r.error||!parseDraft(r.data))throw Error('draft');await readDraft();window.dispatchEvent(new Event('erp:historical-signature-updated'))}catch{setError('Создание черновика не подтверждено.')}finally{lock.current=false;setBusy(false)}
 }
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
  {!draft&&<button type="button" className="signature-secondary-action" disabled={disabled||busy} onClick={()=>void check()}>Проверить остаток серых 56 — утилизация</button>}
  {busy&&<small role="status">Сверяем остаток и исходный подтверждённый пакет…</small>}
  {error&&<small role="alert">{error}</small>}
  {draft&&<div><b>Сохранён один черновик: утилизация серой шапки 56</b><WithdrawalBatchOwnerSigning utilDraft={draft}/></div>}
  {!draft&&review&&<div role="status" style={{display:'grid',gap:3,minWidth:0}}>
   <b>Остаток 5: проект утилизации 1, отдельно сохранены 4 кода выкупа.</b>
   <small>{new Date(review.checkedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК. Только проверка; ничего не сохранено, не подписано и не отправлено.</small>
   <small style={{overflowWrap:'anywhere'}}>Отпечаток проекта: {review.payloadHash}</small>
   {review.payloadHash===fixed&&<button type="button" disabled={disabled||busy} onClick={()=>void save()}>Сохранить один черновик утилизации</button>}
  </div>}
 </section>
}
