import {useState,useRef} from 'react';
import {supabase} from '../supabase';
import WithdrawalBatchOwnerSigning from './WithdrawalBatchOwnerSigning';
import {GREY_BUYOUT_REVISION_ACTION,GREY_BUYOUT_REVISION_PREPARE,validateGreyBuyoutRevision,validatePreparedGreyRevision} from './greyBuyoutRevisionReadonly.mjs';
export default function GreyBuyoutRevisionReadonly({disabled=false,onBusyChange}:{disabled?:boolean;onBusyChange?:(busy:boolean)=>void}={}){
 const lock=useRef(false),[busy,setBusy]=useState(false),[result,setResult]=useState<any>(null),[draft,setDraft]=useState<any>(null),[error,setError]=useState('');
 async function check(){if(disabled||lock.current)return;lock.current=true;setBusy(true);onBusyChange?.(true);setError('');setResult(null);
  try{const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:GREY_BUYOUT_REVISION_ACTION}});if(error)throw Error('Свежая проверка ГИС не подтверждена.');setResult(validateGreyBuyoutRevision(data))}
  catch(e){setError(e instanceof Error?e.message:'Свежая проверка ГИС не подтверждена.')}finally{lock.current=false;setBusy(false);onBusyChange?.(false)}
 }
 async function prepare(){if(disabled||lock.current||!result||draft)return;lock.current=true;setBusy(true);onBusyChange?.(true);setError('');
  try{const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:GREY_BUYOUT_REVISION_PREPARE,expectedRevisionDigest:result.revisionDigest,explicitOwnerApproval:true}});if(error)throw Error('Сохранение исправленного черновика не подтверждено.');setDraft(validatePreparedGreyRevision(data));window.dispatchEvent(new Event('erp:historical-signature-updated'))}
  catch(e){setError(e instanceof Error?e.message:'Сохранение исправленного черновика не подтверждено.')}finally{lock.current=false;setBusy(false);onBusyChange?.(false)}
 }
 return <section aria-label="Проверка исправления трёх отклонённых документов" style={{display:'grid',gap:5,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:7}}>
 <b>Три отклонённых документа выкупа · 8 шт.</b><small>Код ГИС 07: недопустимая длина поля. Проверка исходных документов и всех 8 КИЗ перед проектом с сокращённой формулировкой. Повторной отправки нет.</small>
 <button type="button" className="signature-secondary-action" disabled={busy||disabled} onClick={()=>void check()}>Проверить 8 КИЗ для исправления</button>
 {busy&&<small role="status">Проверяем три отклонённых документа и восемь КИЗ в ГИС…</small>}{error&&<small role="alert">{error}</small>}
 {result&&<div role="status"><b>Проверено: все 8 КИЗ ещё в обороте у владельца, исходные три документа отклонены.</b><small style={{display:'block'}}>Новая формулировка ({result.reasonCharacters} символов / {result.reasonUtf8Bytes} байт): {result.reason}</small><small style={{display:'block'}}>Кандидат: три документа с прежними кодами, датами и УПД. Точное поле 07 пока не подтверждено. {draft?'Исправленный пакет сохранён отдельно; старая попытка не изменена.':'Пока ничего не сохранено и не отправлено.'}</small>{result.docs.map((d:any)=><small key={d.reference} style={{display:'block'}}>{d.date} · {d.reference} · {d.count} шт.</small>)}{!draft&&<button type="button" className="signature-secondary-action" disabled={busy||disabled} onClick={()=>void prepare()}>Сохранить 3 исправленных черновика</button>}</div>}{draft&&<WithdrawalBatchOwnerSigning revisionDraft={draft}/>}
 </section>
}
