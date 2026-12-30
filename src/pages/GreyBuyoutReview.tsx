import {useRef,useState,useEffect} from 'react';
import WithdrawalBatchOwnerSigning from './WithdrawalBatchOwnerSigning';
import {supabase} from '../supabase';
import {buyoutPreviewAction,validateBuyoutReview} from './greyBuyoutReview.mjs';
export default function GreyBuyoutReview({disabled=false}:{disabled?:boolean}){
 const lock=useRef(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<any>(null);
 const [draft,setDraft]=useState<{manifestHash:string;allocationDigest:string;totalMinor:0}|null>(null);
 async function readDraft(){const r=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:'withdrawal_grey_buyout_draft_status'}});if(!r.error&&r.data?.prepared===true&&r.data.batch?.id==='e03be3dc-dc7e-4cee-bc73-0e30f9b73ed4'&&r.data.batch?.documents?.length===3){const b=r.data.batch;setDraft({manifestHash:b.manifestHash,allocationDigest:b.allocationDigest,totalMinor:0})}}
 useEffect(()=>{void readDraft().catch(()=>{})},[]);
 async function save(){if(disabled||lock.current||!result||draft)return;if(!window.confirm('Сохранить три неподписанных проекта по 8 серым выкупам? Причина Другое требует отдельной проверки; отправки не будет.'))return;lock.current=true;setBusy(true);setError('');
  try{const r=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:'withdrawal_grey_buyout_draft_prepare',expectedAllocationDigest:result.allocationDigest,explicitOwnerApproval:true}});if(r.error||r.data?.prepared!==true||r.data.batch?.allocationDigest!==result.allocationDigest)throw Error('draft');await readDraft();window.dispatchEvent(new Event('erp:historical-signature-updated'))}catch{setError('Сохранение проекта не подтверждено')}finally{lock.current=false;setBusy(false)}
 }
 async function check(){if(disabled||lock.current)return;lock.current=true;setBusy(true);setError('');setResult(null);
  try{const r=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:buyoutPreviewAction}});const x=r.error?null:validateBuyoutReview(r.data);if(!x)throw Error('preview');setResult(x)}
  catch{setError('Свежая сверка выкупов не подтверждена. Ничего не изменено.')}finally{lock.current=false;setBusy(false)}
 }
 return <section aria-label="Выкуп Ozon: восемь серых шапок" style={{display:'grid',gap:5,minWidth:0,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:8}}>
  <b>Озон выкуп · 8 серых шапок</b><small>Проект исправления исторического остатка маркировки по трём УПД. Причина «Другое»; отдельного решения регулятора об этой операции пока нет. Дата — дата выкупа по УПД, индивидуальные связи кодов и даты дальнейшей продажи неизвестны.</small>
  <button type="button" className="signature-secondary-action" disabled={disabled||busy} onClick={()=>void check()}>Проверить 8 серых выкупов</button>
  {busy&&<small role="status">Сверяем три группы кодов и первичные документы…</small>}{error&&<small role="alert">{error}</small>}
  {draft&&<div><b>Сохранены три черновика выкупа.</b><WithdrawalBatchOwnerSigning buyoutDraft={draft}/></div>}
  {!draft&&result&&<div role="status" style={{display:'grid',gap:4,minWidth:0}}><b>Подтверждены 8 кодов, 3 проекта. Сохранение и отправка не выполнялись.</b><small>Один ранее выделенный код утилизации исключён; пять остальных серых остаются отдельно, в том числе один возврат.</small><small style={{overflowWrap:'anywhere'}}>Отпечаток набора: {result.allocationDigest}</small>{result.documents.map((d:any)=><div key={d.number} style={{overflowWrap:'anywhere'}}><small>{d.number} · {d.date} · {d.quantity} шт.</small><br/><small>Отпечаток документа: {d.payloadHash}</small></div>)}<button type="button" disabled={disabled||busy} onClick={()=>void save()}>Сохранить три неподписанных проекта</button></div>}
 </section>
}
