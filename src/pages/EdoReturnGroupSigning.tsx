import {checkRecoverySignature,exactRecoverySignatureGroup,sendRecoverySignature} from './edoReturnRecoverySign.mjs';
import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import type {IncomingReviewMatrix} from './incomingSignature.mjs';
import {checkSignaturePacket,exactSignaturePacket,sendExactSignaturePacket} from './edoReturnGroupSign.mjs';
import {getCryptoProCertificates,getCryptoProVerificationApi,signDocumentBytesWithCryptoPro} from '../integrations/cryptoproTest';
import type {CryptoProCertificateInfo} from '../integrations/cryptopro';
import {runCryptoStep,verifyExactPersonalSignature,verifyOwnerCertificateChain,personalInnHash,ownerCertificateLabel} from '../integrations/edoRepresentativeCryptoReview.mjs';
import './edo-archive.css';
type Group=IncomingReviewMatrix['groups'][number];
type RowPhase='payload'|'sign'|'verify'|'fresh'|'dispatch'|'confirmed'|'uncertain'|'not_sent';
type Stage={kind?:string;documentKey?:string;phase:string};
const label:Record<string,string>={status:'Проверяем журнал пакета',readiness:'Сверяем текущие титулы и события оператора',owner:'Проверяем сертификат владельца',open:'Открываем точный пакет',payload:'Получаем точные байты титула',sign:'Ожидаем подпись Рутокеном',verify:'Проверяем созданную УКЭП',fresh:'Повторно сверяем байты и события перед отправкой',dispatch:'Передаём оператору, ждём подтверждения',confirmed:'Подтверждено оператором',uncertain:'Ответ отправки не подтверждён',not_sent:'Остановлен до отправки',packet_status:'Сверяем завершение пакета'};
const amount=(n:number)=>(n/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
const groupName=(g:Group)=>g.kind==='return_unmarked'?'Возвраты без маркировки':'Документальная сверка одежды';
export default function EdoReturnGroupSigning({groups,onClose,onBusyChange,recovery=false}:{groups:Group[];recovery?:boolean;onClose:()=>void;onBusyChange?:(busy:boolean)=>void}){
 const dialog=useRef<HTMLDialogElement>(null),lock=useRef(false),mounted=useRef(false),attempt=useRef(false);
 const [packet]=useState(()=>recovery?(groups.length===1&&exactRecoverySignatureGroup(groups[0])?[groups[0]]:null):exactSignaturePacket(groups));
 const count=recovery?8:11;
 const [busy,setBusy]=useState(false),[stage,setStage]=useState<Stage|null>(null),[error,setError]=useState(''),[checked,setChecked]=useState<any>(null),[thumb,setThumb]=useState(''),[rows,setRows]=useState<Record<string,RowPhase>>({}),[started,setStarted]=useState(false),[finished,setFinished]=useState(false);
 const lastStage=useRef<Stage|null>(null);
 const [elapsed,setElapsed]=useState(0),[stageElapsed,setStageElapsed]=useState(0),startAt=useRef(0),stageAt=useRef(0);
 useEffect(()=>{mounted.current=true;dialog.current?.showModal();return()=>{mounted.current=false}},[]);
 useEffect(()=>{if(!busy)return;const tick=()=>{const now=Date.now();setElapsed(Math.floor((now-startAt.current)/1000));setStageElapsed(Math.floor((now-stageAt.current)/1000))};tick();const timer=window.setInterval(tick,1000);return()=>clearInterval(timer)},[busy]);
 const invoke=(endpoint:string,body:Record<string,unknown>)=>{if(!mounted.current)throw Error('Окно закрыто. Дальнейшие действия остановлены.');return supabase.functions.invoke(endpoint,{body})};
 const close=()=>{if(!lock.current){if(attempt.current)(window.dispatchEvent(new Event("erp:signature-updated")),window.dispatchEvent(new Event("erp:edo-incoming-updated")));onClose()}};
 function progress(x:Stage){if(!mounted.current)throw Error('Окно закрыто.');stageAt.current=Date.now();lastStage.current=x;setStageElapsed(0);setStage(x);if(x.documentKey)setRows(p=>({...p,[x.documentKey!]:x.phase as RowPhase}));}
 async function work(fn:()=>Promise<void>,legal=false){
  if(lock.current||!packet||attempt.current)return;
  lock.current=true;setBusy(true);onBusyChange?.(true);setError('');startAt.current=stageAt.current=Date.now();lastStage.current=null;setElapsed(0);setStageElapsed(0);
  if(legal){attempt.current=true;setStarted(true);}
  try{await fn()}catch(e){if(mounted.current){const x=lastStage.current;if(legal&&x?.documentKey&&['payload','sign','verify','fresh'].includes(x.phase))setRows(p=>({...p,[x.documentKey!]:'not_sent'}));setError(e instanceof Error?e.message:'Ответ не подтверждён.');}}finally{lock.current=false;if(mounted.current){setBusy(false);setStage(null);onBusyChange?.(false)}}
 }
 async function check(){
  setChecked(null);setThumb('');setRows({});
  await work(async()=>{
   const verifyOwner=async(ownerHash:string)=>{
    const {api:plugin}=await runCryptoStep('загрузка расширения',getCryptoProVerificationApi,25000);
    const list=await runCryptoStep('чтение сертификатов',getCryptoProCertificates,30000),ok:CryptoProCertificateInfo[]=[];
    for(const c of list){if(!c.hasPrivateKey||Date.parse(c.validFrom)>Date.now()||Date.parse(c.validTo)<=Date.now()||await personalInnHash(c.subjectName)!==ownerHash)continue;try{await verifyOwnerCertificateChain({plugin,info:c,expectedInnHash:ownerHash});ok.push(c);}catch{}}
    return ok;
   };
   const result=recovery?await checkRecoverySignature(packet![0],invoke,verifyOwner,progress):await checkSignaturePacket(packet,invoke,verifyOwner,progress);
   setChecked(result);setThumb(result.certificates.length===1?result.certificates[0].thumbprint:'');
  });
 }
 async function send(){
  const cert=checked?.certificates.find((x:CryptoProCertificateInfo)=>x.thumbprint===thumb);
  if(!cert||!packet||busy||attempt.current)return;
  // Explicit owner confirmation. Native CryptoPro signing is performed only after it.
  if(!window.confirm(recovery?'Подписать и отправить оператору именно 8 текущих УПД из восстановленного пакета? Ранее подтверждённые 3 не затрагиваются. При любой неопределённости остальные подписи остановятся.':'Подписать и отправить оператору именно 11 проверенных текущих УПД возвратов (3 и 8)? Документы будут отправляться последовательно. При любой ошибке остальные подписи остановятся.'))return;
  await work(async()=>{
   const {api:plugin}=await runCryptoStep('загрузка расширения',getCryptoProVerificationApi,25000);
   await verifyOwnerCertificateChain({plugin,info:cert,expectedInnHash:checked.ownerHash});
   const cryptoOps={
    async signBytes(base64:string,proof:any){if(!mounted.current||!lock.current||!attempt.current)throw Error('Подпись остановлена.');if(!cert.hasPrivateKey||Date.parse(cert.validFrom)>Date.now()||Date.parse(cert.validTo)<=Date.now()||await personalInnHash(cert.subjectName)!==proof.expectedBuyerInnHash)throw Error('Сертификат владельца изменился.');return runCryptoStep('подпись владельца',()=>signDocumentBytesWithCryptoPro(base64,cert.thumbprint),120000);},
    async verifyBuyerSignature(base64:string,signature:string,proof:any){const verified=await verifyExactPersonalSignature({plugin,contentBase64:base64,signatureBase64:signature,expectedXmlHash:proof.buyerHash,expectedInnHash:proof.expectedBuyerInnHash,expectedThumbprint:cert.thumbprint});return verified.localOwnerReview===true&&verified.cryptographicBytesMatch===true&&verified.chainValidatedLocally===true&&verified.personalInnMatch===true;}
   };
   if(recovery)await sendRecoverySignature(packet[0],checked,true,invoke,cryptoOps,progress);else await sendExactSignaturePacket(packet,checked,true,invoke,cryptoOps,progress);
   setFinished(true);
   (window.dispatchEvent(new Event('erp:signature-updated')),window.dispatchEvent(new Event('erp:edo-incoming-updated')));
  },true);
 }
 const confirmed=Object.values(rows).filter(x=>x==='confirmed').length;
 const activeMember=packet?.flatMap((g:Group)=>g.members).find((m:any)=>m.documentKey===stage?.documentKey);
 const activeGroup=packet?.find((g:Group)=>g.kind===stage?.kind);
 return <dialog ref={dialog} className="edo-archive__modal" aria-labelledby="edo-return-sign-title" onCancel={e=>{e.preventDefault();close()}}>
  <div className="edo-archive__modal-shell"><header className="edo-archive__modal-header"><div><h2 id="edo-return-sign-title">Подпись {count} текущих УПД возвратов</h2><small>Только утверждённые титулы · повторная подготовка выключена</small></div><button type="button" aria-label="Закрыть подпись возвратов" disabled={busy} onClick={close}>✕</button></header>
   <div className="edo-archive__modal-body">
   <p>Сначала проверим свежесть всех титулов, отсутствие событий отправки и вашу УКЭП. Затем требуется одно подтверждение владельца и подпись на Рутокене. {recovery?'Только 8 документов точного восстановленного пакета. Ранее подтверждённые не отправляются.':'Сначала 3 документа, после подтверждения оператором ещё 8.'} При любой неопределённости следующие документы не подписываются.</p>
   <div role="status"><b>Подтверждено оператором: {confirmed} из {count}</b> · Осталось: {count-confirmed}</div>
   {busy&&<div role="status" style={{display:'grid',gap:5}}><b>{activeGroup?groupName(activeGroup)+' · ':''}{activeMember?'№ '+activeMember.number+' · ':''}{stage?label[stage.phase]:'Подключаем КриптоПро'}</b><progress value={confirmed} max={count} style={{width:'100%'}}/><small>Текущий этап: {stageElapsed} с · всего: {elapsed} с</small></div>}
   {packet?.map((g:Group)=><section key={g.kind} className="edo-package__group"><h3>{groupName(g)} ({g.count})</h3>{g.members.map(m=>{const row=rows[m.documentKey];return <article className="edo-package__row" data-tone="hold" key={m.documentKey}><b>УПД № {m.number} · {m.name}</b><small>Приёмка: {m.receiptDate} · оценка {amount(m.amountMinor)}, не платёж и не долг.</small>{g.kind==='return_documentary'&&<small>КИЗ отсутствуют в исходном УПД; переход маркировки не подтверждён.</small>}<small>{row?label[row]:started?'Не отправлен':checked?'Текущий титул проверен · ещё не подписан':'Ожидает проверки титула'}</small></article>})}</section>)}
   {checked&&!started&&<label>Сертификат владельца<select aria-label="Сертификат владельца" value={thumb} disabled={busy} onChange={e=>setThumb(e.target.value)}><option value="">Выберите сертификат</option>{checked.certificates.map((c:CryptoProCertificateInfo)=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName} · {ownerCertificateLabel(c)}</option>)}</select></label>}
   {error&&<div role="alert" className="edo-package__result edo-package__result--warning"><b>{error}</b><p>{started?'Оставшиеся документы не отправлены автоматически. Не повторяйте подпись; сначала нужна сверка состояния пакета.':'Подпись не началась. Уточните статус титулов или сертификат.'}</p></div>}
   {finished&&<p role="status"><b>Все {count} документов подписаны и подтверждены оператором. Повторная отправка не нужна.</b></p>}
   </div><footer className="edo-archive__modal-footer">
    {!started&&!checked&&<button type="button" className="edo-archive__primary" disabled={!packet||busy} onClick={()=>void check()}>Проверить {count} текущих титулов и УКЭП</button>}
    {!started&&checked&&<button type="button" className="edo-archive__primary" disabled={busy||!thumb} onClick={()=>void send()}>Подписать и отправить {count} УПД</button>}
    {started&&!busy&&<button type="button" onClick={close}>Закрыть</button>}
   </footer>
  </div>
 </dialog>;
}
