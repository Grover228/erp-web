import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {recoverReturnIncident,recoveryRequest} from './edoReturnRecovery.mjs';
import type {IncomingReviewMatrix} from './incomingSignature.mjs';
import './edo-archive.css';
type Group=IncomingReviewMatrix['groups'][number];
const stages:Record<string,string>={status:'Сверяем остановленный пакет',recover:'Проверяем все восемь оригиналов, титулы и события оператора. Затем восстанавливаем только локальный журнал.',child:'Проверяем новый технический пакет: 8 титулов, 0 отправленных'};
export default function EdoReturnRecovery({group,onClose}:{group:Group;onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),lock=useRef(false),attempted=useRef(false),mounted=useRef(false);
 const [busy,setBusy]=useState(false),[started,setStarted]=useState(false),[stage,setStage]=useState(''),[elapsed,setElapsed]=useState(0),[error,setError]=useState(''),[done,setDone]=useState(false);
 const close=()=>{if(lock.current)return;if(attempted.current)(window.dispatchEvent(new Event('erp:signature-updated')),window.dispatchEvent(new Event('erp:edo-incoming-updated')));onClose()};
 useEffect(()=>{mounted.current=true;dialog.current?.showModal();return()=>{mounted.current=false}},[]);
 useEffect(()=>{if(!busy)return;const start=Date.now(),timer=window.setInterval(()=>setElapsed(Math.floor((Date.now()-start)/1000)),1000);return()=>clearInterval(timer)},[busy]);
 async function recover(){
  if(!mounted.current||lock.current||attempted.current||!recoveryRequest(group))return;
  if(!window.confirm('Восстановить только технический журнал этих 8 УПД? Оригиналы и текущие титулы будут заново сверены. Исходный пакет и история ошибки сохранятся. Подпись, отправка и изменения у оператора не выполняются.'))return;
  lock.current=true;attempted.current=true;setStarted(true);setBusy(true);setError('');setElapsed(0);
  try{await recoverReturnIncident(group,true,(endpoint,body)=>{if(!mounted.current)throw Error('Окно закрыто. Не повторяйте восстановление.');return supabase.functions.invoke(endpoint,{body})},s=>{if(mounted.current)setStage(s)});if(mounted.current)setDone(true)}catch(e){if(mounted.current)setError(e instanceof Error?e.message:'Результат восстановления не подтверждён. Не повторяйте.')}finally{lock.current=false;if(mounted.current)setBusy(false)}
 }
 const member=group.members.find(m=>m.documentKey===group.incidentKey);
 return <dialog ref={dialog} className="edo-archive__modal" aria-labelledby="edo-recovery-title" onCancel={e=>{e.preventDefault();close()}}>
 <div className="edo-archive__modal-shell"><header className="edo-archive__modal-header"><div><h2 id="edo-recovery-title">Восстановление пакета 8 возвратов</h2><small>Техническая операция · без подписи и отправки</small></div><button type="button" aria-label="Закрыть восстановление" disabled={busy} onClick={close}>✕</button></header>
 <div className="edo-archive__modal-body"><p>УПД № {member?.number??'—'}: предыдущая попытка остановилась до обращения к оператору. Остальные 7 не отправлялись. Восстановление сохраняет всю историю и не затрагивает ранее подтверждённые документы. Потребуется новая сверка всех 8 оригиналов и точных титулов.</p>
 {busy&&<div role="status"><b>{stages[stage]??'Проверяем доступность'}</b><p>Прошло: {elapsed} с. Дождитесь результата, не закрывайте окно.</p></div>}
 {done&&<div role="status"><b>Технический пакет восстановлен: 8 титулов, 0 подписей и отправлений.</b><p>Подписание пока недоступно; понадобится отдельное разрешение и подтверждение владельца.</p></div>}
 {error&&<div role="alert"><b>{error}</b><p>Не повторяйте восстановление самостоятельно. Требуется сверка журнала.</p></div>}
 </div><footer className="edo-archive__modal-footer">{!started&&<button type="button" className="edo-archive__primary" disabled={!recoveryRequest(group)||busy} onClick={()=>void recover()}>Восстановить технический пакет</button>}{started&&!busy&&<button type="button" onClick={close}>Закрыть</button>}</footer></div></dialog>;
}
