import {useRef,useState} from 'react';
import {supabase} from '../supabase';
import WithdrawalBatchOwnerSigning from './WithdrawalBatchOwnerSigning';
import {BLACK53_SCOPE,BLACK136_SCOPE,validateSigningStatus} from './withdrawalOwnerSigning.mjs';
import {runBlack229Readonly} from './black229Readonly.mjs';
export default function Black229ReadonlyReview({disabled=false,onBusyChange}:{disabled?:boolean;onBusyChange?:(busy:boolean)=>void}={}){
 const lock=useRef(false),[busy,setBusy]=useState(false),[stage,setStage]=useState(''),[error,setError]=useState(''),[rows,setRows]=useState<any[]>([]);
 async function check(){if(disabled||lock.current)return;lock.current=true;setBusy(true);onBusyChange?.(true);setRows([]);setError('');
  try{await runBlack229Readonly(async(action:string)=>{const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action}});if(error)throw Error('Свежая сверка ГИС не подтверждена. Проверка остановлена.');return data},{onStage:setStage,onResult:(r:any)=>setRows(x=>[...x,r])})}
  catch(e){setError(e instanceof Error?e.message:'Свежая сверка ГИС не подтверждена.')}
  finally{lock.current=false;setBusy(false);setStage('');onBusyChange?.(false)}
 }
 const [draft,setDraft]=useState<{manifestHash:string;allocationDigest:string;totalMinor:0}|null>(null);
 const [draftStatus,setDraftStatus]=useState<any>(null);
 async function prepare(){if(disabled||lock.current)return;lock.current=true;setBusy(true);setStage('выкупа');onBusyChange?.(true);setError('');try{
  const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:'withdrawal_black53_draft_prepare',explicitOwnerApproval:true,expectedAllocation:BLACK53_SCOPE.allocationDigest}});
  if(error||data?.prepared!==true||data.batch?.allocationDigest!==BLACK53_SCOPE.allocationDigest)throw Error('Подготовка не подтверждена. Сначала проверьте статус; повторной отправки нет.');
  const d={manifestHash:data.batch.manifestHash,allocationDigest:data.batch.allocationDigest,totalMinor:0 as const};const v=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:'withdrawal_black53_sign_status'}});if(v.error)throw Error('Пакет сохранён, но статус подписи не подтверждён.');
  const checked=await validateSigningStatus(v.data,{variant:'black53',expectedManifest:d.manifestHash,expectedAllocation:d.allocationDigest,expectedTotalMinor:0});setDraft(d);setDraftStatus(checked);window.dispatchEvent(new Event('erp:historical-signature-updated'));
 }catch(e){setError(e instanceof Error?e.message:'Подготовка не подтверждена.')}finally{lock.current=false;setBusy(false);setStage('');onBusyChange?.(false)}}
 const [done53,setDone53]=useState(false),[newDraft,setNewDraft]=useState<{manifestHash:string;allocationDigest:string;totalMinor:number}|null>(null),[newStatus,setNewStatus]=useState<any>(null),[ro136,setRo136]=useState<any>(null);
 async function hydrate(){const v=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:'withdrawal_sign_status'}});if(v.error)return;const x=v.data?.black53Status,y=v.data?.black136Status;
  if(x?.prepared===true){const s=await validateSigningStatus(x,{variant:'black53',expectedManifest:x.batch.manifestHash,expectedAllocation:BLACK53_SCOPE.allocationDigest,expectedTotalMinor:0});if(s.batch.documents.every((d:any)=>d.state==='confirmed'&&d.upstreamStatus==='CHECKED_OK'))setDone53(true);else{setDraft({manifestHash:x.batch.manifestHash,allocationDigest:BLACK53_SCOPE.allocationDigest,totalMinor:0});setDraftStatus(s)}}
  if(y?.prepared===true){const d={manifestHash:y.batch.manifestHash,allocationDigest:BLACK136_SCOPE.allocationDigest,totalMinor:4516213};setNewStatus(await validateSigningStatus(y,{variant:'black136',expectedManifest:d.manifestHash,expectedAllocation:d.allocationDigest,expectedTotalMinor:d.totalMinor}));setNewDraft(d)}
 }
 async function inspectPackages(){if(disabled||lock.current)return;lock.current=true;setBusy(true);onBusyChange?.(true);setError('');try{await hydrate()}catch{setError('Статус исторических пакетов недоступен')}finally{lock.current=false;setBusy(false);onBusyChange?.(false)}}
 async function run136(doPrepare:boolean){if(!done53||disabled||lock.current)return;lock.current=true;setBusy(true);setStage('российских продаж');onBusyChange?.(true);setError('');try{
  const body=doPrepare?{action:'withdrawal_black136_draft_prepare',explicitOwnerApproval:true,expectedAllocation:BLACK136_SCOPE.allocationDigest}:{action:'withdrawal_black136_readonly'};
  const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body});if(error)throw Error('Подготовка или сверка 136 не подтверждена. Сначала проверьте статус.');
  if(!doPrepare){if(data?.complete!==true||data.quantity!==136||data.documentCount!==32||data.allocationDigest!==BLACK136_SCOPE.allocationDigest||data.writeEnabled!==false||data.signEnabled!==false)throw Error('Сверка не подтверждена');setRo136(data);return}
  if(data?.prepared!==true||data.batch?.allocationDigest!==BLACK136_SCOPE.allocationDigest)throw Error('Подготовка не подтверждена');
  const d={manifestHash:data.batch.manifestHash,allocationDigest:BLACK136_SCOPE.allocationDigest,totalMinor:4516213};const v=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action:'withdrawal_black136_sign_status'}});if(v.error)throw Error('Пакет сохранён, статус проверьте');
  setNewStatus(await validateSigningStatus(v.data,{variant:'black136',expectedManifest:d.manifestHash,expectedAllocation:d.allocationDigest,expectedTotalMinor:d.totalMinor}));setNewDraft(d);window.dispatchEvent(new Event('erp:historical-signature-updated'));
 }catch(e){setError(e instanceof Error?e.message:'Подготовка не подтверждена')}finally{lock.current=false;setBusy(false);setStage('');onBusyChange?.(false)}}
 const count=rows.reduce((n,r)=>n+r.residual,0);
 return <section aria-label="Остаток 229 исторических чёрных шапок" style={{display:'grid',gap:6,minWidth:0,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:8}}>
  <b>Остаток старых чёрных бини · {done53?(newStatus?.batch?.documents?.every((d:any)=>d.state==='confirmed'&&d.upstreamStatus==='CHECKED_OK')?40:176):229} шт.</b>
  <button type="button" className="signature-secondary-action" disabled={busy||disabled} onClick={()=>void inspectPackages()}>Проверить статус исторических пакетов</button>
  {!done53&&<><small>79 / 73 / 77. Отдельная ручная сверка с ГИС МТ и закрытым пакетом 2143 кодов. 53 поздних выкупа и 5 списаний подтверждены по первичке; связь конкретной единицы с документом пока не установлена.</small>
  <button type="button" className="signature-secondary-action" disabled={busy||disabled} onClick={()=>void check()}>Сверить остаток 229 в ГИС</button>
  <small>53 выкупа по пяти подписанным УПД, общий признак: старый остаток и артикул. Индивидуальная связь с отправлением неизвестна; 176 кодов не включаются, физический claim исключён. Только личная подпись владельца.</small>
  {!draft&&<button type="button" className="signature-secondary-action" disabled={busy||disabled} onClick={()=>void prepare()}>Подготовить 5 документов на 53 выкупа</button>}
  {draft&&<WithdrawalBatchOwnerSigning black53Draft={draft} initialStatus={draftStatus}/>}</>}
  {done53&&<><small>53 выкупа выведены. Из оставшихся 176 подтверждены 136 обычных продаж физлицам в РФ по трём закрытым отчётам Ozon, сумма 45 162,13 ₽; отгрузки из цеха Рабочая 111. Индивидуальная связь КИЗ с отправлением неизвестна. 40 кодов вне проекта.</small>
  {!newDraft&&<><button type="button" className="signature-secondary-action" disabled={busy||disabled} onClick={()=>void run136(false)}>Сверить 136 продаж в ГИС</button><button type="button" className="signature-secondary-action" disabled={busy||disabled} onClick={()=>void run136(true)}>Подготовить 32 документа на 136 продаж</button></>}
  {ro136&&<small role="status">Сверено 136 шт. · 32 документа · 50/40/46 по размерам. Без вывода.</small>}
  {newDraft&&<WithdrawalBatchOwnerSigning black136Draft={newDraft} initialStatus={newStatus} onStatus={setNewStatus}/>}</>}
  {busy&&<small role="status">Проверяем {stage==='выкупа'?'53 выкупа':stage==='российских продаж'?'136 продаж':'размер '+stage}… До двух минут на размер. Не повторяйте запрос.</small>}
  {error&&<small role="alert">{error}</small>}
  {rows.length>0&&<div role="status"><b>Подтверждён актуальный состав: {count} из 229</b>{rows.map(r=><div key={r.size} style={{display:'grid',gap:2}}><small>Размер {r.size} · остаток {r.residual} · ранее выведено {r.closed} · выкупы {r.buyoutQuantity} · хронология выкупов {r.chronologySufficient?'достаточна по количеству':'не подтверждена по количеству'}</small>{r.events.map((e:any,i:number)=><small key={i}>{e.kind==='LOSS'?'Утрата':'Утилизация'} · {e.count} шт. · {e.eventDate} · кодов, доступных до предельной даты: {e.chronologicalCapacity}</small>)}</div>)}
  <small>Сверка не назначает конкретные коды событиям и не выполняет вывод из оборота.</small></div>}
 </section>
}
