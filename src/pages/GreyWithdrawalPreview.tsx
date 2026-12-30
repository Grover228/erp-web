import GreyBuyoutReview from './GreyBuyoutReview';
import Grey56UtilizationReview from './Grey56UtilizationReview';
import WithdrawalBatchOwnerSigning from './WithdrawalBatchOwnerSigning';
import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {greyFailure,greyPreviewAction,validateGreyPreview,greyDraftPrepareAction,greyDraftReadbackAction,validateGreyDraft} from './greyWithdrawalPreview.mjs';
const money=(n:number)=>(n/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
export default function GreyWithdrawalPreview({disabled=false}:{disabled?:boolean}){
 const lock=useRef(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<ReturnType<typeof validateGreyPreview>>(null);
 const [draft,setDraft]=useState<Awaited<ReturnType<typeof validateGreyDraft>>>(null),[draftBusy,setDraftBusy]=useState(false);
 async function readDraft(){
  const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:greyDraftReadbackAction}});
  if(error)throw Error('Журнал серых кодов не подтверждён');const parsed=await validateGreyDraft(data);if(!parsed)throw Error('Журнал серых кодов не подтверждён');setDraft(parsed);return parsed;
 }
 useEffect(()=>{void readDraft().catch(()=>{})},[]);
 async function prepare(){
  if(disabled||busy||draftBusy||lock.current||!result||draft?.prepared)return;lock.current=true;setDraftBusy(true);setError('');
  try{const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:greyDraftPrepareAction,expectedAllocationDigest:result.allocationDigest}});
   if(error)throw Error('Не удалось подтвердить запись.');const saved=await validateGreyDraft(data);if(!saved?.prepared||saved.allocationDigest!==result.allocationDigest)throw Error('Состав не подтверждён');
   const persisted=await readDraft();if(!persisted?.prepared||persisted.manifestHash!==saved.manifestHash)throw Error('Запись не подтверждена');
   window.dispatchEvent(new Event('erp:historical-signature-updated'));
  }catch{setError('Сохранение серого пакета пока не подтверждено.')}finally{lock.current=false;setDraftBusy(false)}
 }
 async function check(){
  if(disabled||draftBusy||lock.current)return;lock.current=true;setBusy(true);setError('');setResult(null);
  try{
   const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:greyPreviewAction}});
   if(error)throw Error('Проверка пока не доступна.');const parsed=validateGreyPreview(data);
   if(!parsed){setError(greyFailure(data));return}setResult(parsed)
  }catch{setError('Сверка пока не подтверждена.')}
  finally{lock.current=false;setBusy(false)}
 }
 return <section aria-label="Исторический вывод серых шапок" style={{display:'grid',gap:4,minWidth:0,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:8}}>
  <b>Серые бини 54, 56 и 58 · 238 продаж</b><small>Отдельная сверка старых кодов и фактических дат Ozon. 14 кодов вне проекта.</small>
  {!draft?.prepared&&<button type="button" className="signature-secondary-action" disabled={disabled||busy||draftBusy} onClick={()=>void check()}>Проверить старые серые КИЗ</button>}
  {busy&&<small role="status">Проверяем 252 исторических кода и 238 продаж…</small>}{error&&<small role="alert">{error}</small>}
  {result&&<div role="status"><b>Проект проверен: {result.documentCount} документов · {result.count} шт. · {money(result.totalMinor)}</b><small style={{display:'block'}}>Точные старые коды: 84 каждого размера. В проект 80 / 79 / 79. Пока это проверенный проект; пакет на подпись создаётся отдельно.</small><small style={{display:'block',overflowWrap:'anywhere'}}>Отпечаток проекта: {result.allocationDigest}</small>
   <details><summary>43 документа по датам и отчётам</summary>{result.docs.map(d=><small key={d.date+d.reference} style={{display:'block',overflowWrap:'anywhere'}}>{d.date} · {d.reference} · {d.quantity} шт. · {money(d.totalMinor)}</small>)}</details>
   {!draft?.prepared&&<button type="button" className="signature-secondary-action" disabled={disabled||busy||draftBusy} onClick={()=>void prepare()}>Сохранить 43 черновика серых шапок</button>}
  </div>}
  {draftBusy&&<small role="status">Проверяем и сохраняем серый пакет…</small>}
  {draft?.prepared&&<div role="status"><b>Серый пакет сохранён: 43 документа · 238 шт. · {money(draft.totalMinor)}</b><WithdrawalBatchOwnerSigning greyDraft={draft}/></div>}
  <Grey56UtilizationReview disabled={disabled||busy||draftBusy}/>
  <GreyBuyoutReview disabled={disabled||busy||draftBusy}/>
 </section>
}
