import {useRef,useState} from 'react';
import {supabase} from '../supabase';
import {buyoutPreviewAction,validateBuyoutReview} from './greyBuyoutReview.mjs';
export default function GreyBuyoutReview({disabled=false}:{disabled?:boolean}){
 const lock=useRef(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<any>(null);
 async function check(){if(disabled||lock.current)return;lock.current=true;setBusy(true);setError('');setResult(null);
  try{const r=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:buyoutPreviewAction}});const x=r.error?null:validateBuyoutReview(r.data);if(!x)throw Error('preview');setResult(x)}
  catch{setError('Свежая сверка выкупов не подтверждена. Ничего не изменено.')}finally{lock.current=false;setBusy(false)}
 }
 return <section aria-label="Выкуп Ozon: восемь серых шапок" style={{display:'grid',gap:5,minWidth:0,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:8}}>
  <b>Озон выкуп · 8 серых шапок</b><small>Проект исправления исторического остатка маркировки по трём УПД. Причина «Другое»; отдельного решения регулятора об этой операции пока нет. Дата — дата выкупа по УПД, индивидуальные связи кодов и даты дальнейшей продажи неизвестны.</small>
  <button type="button" className="signature-secondary-action" disabled={disabled||busy} onClick={()=>void check()}>Проверить 8 серых выкупов</button>
  {busy&&<small role="status">Сверяем три группы кодов и первичные документы…</small>}{error&&<small role="alert">{error}</small>}
  {result&&<div role="status" style={{display:'grid',gap:4,minWidth:0}}><b>Подтверждены 8 кодов, 3 проекта. Сохранение и отправка не выполнялись.</b><small>Один ранее выделенный код утилизации исключён; пять остальных серых остаются отдельно, в том числе один возврат.</small><small style={{overflowWrap:'anywhere'}}>Отпечаток набора: {result.allocationDigest}</small>{result.documents.map((d:any)=><div key={d.number} style={{overflowWrap:'anywhere'}}><small>{d.number} · {d.date} · {d.quantity} шт.</small><br/><small>Отпечаток документа: {d.payloadHash}</small></div>)}</div>}
 </section>
}
