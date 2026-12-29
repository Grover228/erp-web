import {useRef,useState} from 'react';
import {supabase} from '../supabase';
import {greyFailure,greyPreviewAction,validateGreyPreview} from './greyWithdrawalPreview.mjs';
const money=(n:number)=>(n/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
export default function GreyWithdrawalPreview({disabled=false}:{disabled?:boolean}){
 const lock=useRef(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<ReturnType<typeof validateGreyPreview>>(null);
 async function check(){
  if(disabled||lock.current)return;lock.current=true;setBusy(true);setError('');setResult(null);
  try{
   const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:greyPreviewAction}});
   if(error)throw Error('Проверка пока не доступна.');const parsed=validateGreyPreview(data);
   if(!parsed){setError(greyFailure(data));return}setResult(parsed)
  }catch{setError('Сверка пока не подтверждена.')}
  finally{lock.current=false;setBusy(false)}
 }
 return <section aria-label="Исторический вывод серых шапок" style={{display:'grid',gap:4,minWidth:0,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:8}}>
  <b>Серые бини 54, 56 и 58 · 238 продаж</b><small>Отдельная сверка старых кодов и фактических дат Ozon. 14 кодов вне проекта.</small>
  <button type="button" className="signature-secondary-action" disabled={disabled||busy} onClick={()=>void check()}>Проверить старые серые КИЗ</button>
  {busy&&<small role="status">Проверяем 252 исторических кода и 238 продаж…</small>}{error&&<small role="alert">{error}</small>}
  {result&&<div role="status"><b>Проект проверен: {result.documentCount} документов · {result.count} шт. · {money(result.totalMinor)}</b><small style={{display:'block'}}>Точные старые коды: 84 каждого размера. В проект 80 / 79 / 79. Подпись пока не требуется.</small><small style={{display:'block',overflowWrap:'anywhere'}}>Отпечаток проекта: {result.allocationDigest}</small>
   <details><summary>43 документа по датам и отчётам</summary>{result.docs.map(d=><small key={d.date+d.reference} style={{display:'block',overflowWrap:'anywhere'}}>{d.date} · {d.reference} · {d.quantity} шт. · {money(d.totalMinor)}</small>)}</details>
  </div>}
 </section>
}
