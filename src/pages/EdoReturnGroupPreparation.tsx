import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import type {IncomingReviewMatrix} from './incomingSignature.mjs';
import {checkAllSellerSources,exactPrepPacket,prepareAllGroups} from './edoReturnGroupPrep.mjs';
import {getCryptoProCertificates,getCryptoProVerificationApi} from '../integrations/cryptoproTest';
import {runCryptoStep,verifyExactPersonalSignature,verifyOwnerCertificateChain,personalInnHash} from '../integrations/edoRepresentativeCryptoReview.mjs';
import './edo-archive.css';
type Group=IncomingReviewMatrix['groups'][number];
type Consent={actualGoods:boolean;authority:boolean;noPaymentOrDebt:boolean;documentaryCaveat:boolean;nameCaveat:boolean};
const initialConsent={actualGoods:false,authority:false,noPaymentOrDebt:false,documentaryCaveat:false,nameCaveat:false};
const invoke=(endpoint:string,body:Record<string,unknown>)=>supabase.functions.invoke(endpoint,{body});
const groupName=(g:Group)=>g.kind==='return_unmarked'?'Возвраты без маркировки':'Документальная сверка одежды';
const amount=(n:number)=>(n/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
const phaseLabel:Record<string,string>={provision:'Создаём технические профили',enable:'Включаем проверенные профили',renew:'Обновляем просроченные титулы',prepare:'Формируем XML титулов',prepared:'Титулы подготовлены'};
export default function EdoReturnGroupPreparation({groups,disabled=false,onClose}:{groups:Group[];disabled?:boolean;onClose:()=>void}){
 const dlg=useRef<HTMLDialogElement>(null),lock=useRef(false),mounted=useRef(false),identityRef=useRef("");
 const [packet]=useState(()=>exactPrepPacket(groups));
 const identity=JSON.stringify(groups.map(g=>[g.kind,g.batchId,g.keys.slice().sort(),g.preparationAvailable]));
 const [originalIdentity]=useState(identity);
 const [elapsed,setElapsed]=useState(0),[stepElapsed,setStepElapsed]=useState(0),startedAt=useRef(0),lastStage=useRef(0);
 const [busy,setBusy]=useState(false),[stage,rawSetStage]=useState(''),[error,setError]=useState(''),[checked,setChecked]=useState<any>(null),[verified,setVerified]=useState<string[]>([]),[prepared,setPrepared]=useState<Record<string,number>>({}),[consent,setConsent]=useState<Consent>(initialConsent),[attempted,setAttempted]=useState(false),[finished,setFinished]=useState(false);
 identityRef.current=identity;
 useEffect(()=>{mounted.current=true;dlg.current?.showModal();return ()=>{mounted.current=false}},[]);
 const guardedInvoke=(endpoint:string,body:Record<string,unknown>)=>{if(!mounted.current||identityRef.current!==originalIdentity)throw Error("Состав группы изменился. Дальнейшая подготовка остановлена.");return invoke(endpoint,body)};
 function setStage(s:string){lastStage.current=Date.now();setStepElapsed(0);rawSetStage(s)}
 useEffect(()=>{if(!busy)return;const tick=()=>{const now=Date.now();setElapsed(Math.floor((now-startedAt.current)/1000));setStepElapsed(Math.floor((now-lastStage.current)/1000))};tick();const id=window.setInterval(tick,1000);return()=>clearInterval(id)},[busy]);
 const current=identity===originalIdentity&&!!packet;
 const close=()=>{if(!lock.current)onClose()};
 async function work(fn:()=>Promise<void>,mutation=false){if(lock.current||disabled||!current||finished||attempted)return;lock.current=true;startedAt.current=lastStage.current=Date.now();setElapsed(0);setStepElapsed(0);setBusy(true);setError('');if(mutation)setAttempted(true);try{await fn()}catch(e){setError(e instanceof Error?e.message:'Ответ не подтверждён.')}finally{lock.current=false;setBusy(false);setStage('')}}
 async function verify(){
  setChecked(null);setVerified([]);setPrepared({});setConsent({...initialConsent});
  await work(async()=>{
   setStage('Подключаем КриптоПро для проверки исходных подписей…');
   const {api:plugin}=await runCryptoStep('загрузка расширения',getCryptoProVerificationApi,25000);
   const result=await checkAllSellerSources(packet,guardedInvoke,async(s:any,m:any)=>verifyExactPersonalSignature({plugin,contentBase64:s.contentBase64,signatureBase64:s.signatureBase64,expectedXmlHash:s.expectedXmlHash,expectedSignatureHash:s.expectedSignatureHash,expectedInnHash:s.expectedRepresentativeInnHash,expectedThumbprint:s.expectedCertificateThumbprint,sourceFormat:'cades-bes',onStage:(x:string)=>setStage('№ '+m.number+' · '+x)}),async(ownerHash:string)=>{
    setStage('Проверяем действующий сертификат владельца…');
    const list=await runCryptoStep('чтение сертификатов',getCryptoProCertificates,30000);
    let verified=false;
    for(const c of list){if(!c.hasPrivateKey||Date.parse(c.validFrom)>Date.now()||Date.parse(c.validTo)<=Date.now()||await personalInnHash(c.subjectName)!==ownerHash)continue;try{await verifyOwnerCertificateChain({plugin,info:c,expectedInnHash:ownerHash,onStage:setStage});verified=true;break;}catch{}}
    if(!verified)throw Error('КриптоПро не подтвердил действующую цепочку личного сертификата. Подключите Рутокен на своём компьютере.');
   },(n:number,m:any)=>{setVerified(x=>[...x,m.documentKey]);setStage('Проверено исходных подписей: '+n)},()=>Date.now(),(n:number,m:any)=>setStage('Получаем оригинал № '+m.number+' · '+n+' из 11'));
   const existing=Object.fromEntries(result.statuses.filter((x:any)=>x.status.prepared).map((x:any)=>[x.group.kind,x.group.count]));
   setPrepared(existing);setChecked(result);
   if(result.statuses.every((x:any)=>x.status.prepared))setFinished(true);
  });
 }
 const nameRows=checked?.reviews?.filter((x:any)=>x.sourceNameAckRequired)||[];
 const accepted=consent.actualGoods&&consent.authority&&consent.noPaymentOrDebt&&consent.documentaryCaveat&&(!nameRows.length||consent.nameCaveat);
 const set=(k:keyof Consent,v:boolean)=>setConsent(x=>({...x,[k]:v}));
 async function prepare(){
  if(!checked||!accepted||!current||disabled||busy||attempted)return;
  await work(async()=>{
   await prepareAllGroups(packet,checked,{...consent},guardedInvoke,(e:any)=>{
    const g=packet.find((x:Group)=>x.kind===e.kind);setStage((g?groupName(g)+': ':'')+phaseLabel[e.phase]);
    if(e.phase==='prepared')setPrepared(x=>({...x,[e.kind]:e.count}));
   });
   setFinished(true);
  },true);
 }
 const done=Object.values(prepared).reduce((a,b)=>a+b,0);
 return <dialog ref={dlg} className="edo-archive__modal" aria-labelledby="edo-return-prep-title" onCancel={e=>{e.preventDefault();close()}}>
  <div className="edo-archive__modal-shell"><header className="edo-archive__modal-header"><div><h2 id="edo-return-prep-title">Подготовка 11 возвратных УПД</h2><small>Только титулы покупателя · подпись и отправка отключены</small></div><button type="button" aria-label="Закрыть подготовку возвратов" onClick={close} disabled={busy}>✕</button></header>
   <div className="edo-archive__modal-body">
   {!current&&<p role="alert">Состав или разрешение изменилось. Закройте окно и обновите архив.</p>}
   <p>Сначала КриптоПро проверит оригиналы и ЭП продавцов всех документов. После подтверждения приёмки технические профили будут созданы автоматически, если ещё не готовы. Две группы обрабатываются целиком. Это не подписание.</p>
   <p><b>Проверено оригиналов в этой сессии: {verified.length}</b> · <b>Титулов подготовлено: {done} из 11</b></p>
   {packet?.map((g:Group)=><section className="edo-package__group" key={g.kind}><h3>{groupName(g)} ({g.count})</h3>{g.members.map(m=><article className="edo-package__row" data-tone="hold" key={m.documentKey}><b>УПД № {m.number} · {m.name}</b><small>Фактическая дата приёмки: {m.receiptDate} · оценка {amount(m.amountMinor)}, не долг.</small><small>{prepared[g.kind]?'Титул подготовлен · не подписан':verified.includes(m.documentKey)?'Оригинал и ЭП продавца проверены':'Ожидает проверки оригинала'}</small>{g.kind==='return_documentary'&&<small>КИЗ в оригинале отсутствуют; переход маркировки не подтверждается.</small>}{nameRows.some((x:any)=>x.documentKey===m.documentKey)&&<small className="edo-archive__warn">ФИО в оригинале отличается: необходимо отдельное подтверждение.</small>}</article>)}</section>)}
   {checked&&!finished&&!attempted&&<div style={{display:'grid',gap:8}}>
    <label><input type="checkbox" checked={consent.actualGoods} onChange={e=>set('actualGoods',e.target.checked)} disabled={busy}/> Подтверждаю фактическое получение товаров по всем указанным датам без расхождений.</label>
    <label><input type="checkbox" checked={consent.authority} onChange={e=>set('authority',e.target.checked)} disabled={busy}/> Принимаю подтверждение полномочий представителя оператором на дату его подписи; независимая проверка реестра ФНС не выполнена.</label>
    <label><input type="checkbox" checked={consent.noPaymentOrDebt} onChange={e=>set('noPaymentOrDebt',e.target.checked)} disabled={busy}/> Оценка возвращённых товаров не означает платёж или признание долга.</label>
    <label><input type="checkbox" checked={consent.documentaryCaveat} onChange={e=>set('documentaryCaveat',e.target.checked)} disabled={busy}/> Для 8 документов по одежде подтверждаю только получение; КИЗ не указаны, переход маркировки не подтверждаю. Возможна автоматическая передача оператором в ГИС МТ при последующей подписи.</label>
    {nameRows.length>0&&<label><input type="checkbox" checked={consent.nameCaveat} onChange={e=>set('nameCaveat',e.target.checked)} disabled={busy}/> Подтверждаю расхождения ФИО только у отдельно отмеченных документов; исходный документ продавца не меняется.</label>}
   </div>}
   {busy&&<div role="status"><b>{stage||'Проверяем…'}</b><progress value={verified.length} max={11} style={{width:'100%'}}/><small>Текущий этап: {stepElapsed} с · всего: {elapsed} с</small></div>}
   {error&&<div role="alert" className="edo-package__result edo-package__result--warning">{error}<p>{attempted?'Не повторяйте подготовку без проверки текущего состояния. Уже подготовленные титулы повторно не создаются. Закройте окно, обновите архив.':'Подготовка не началась. Проверьте исходные данные и КриптоПро.'}</p></div>}
   {finished&&<p role="status">Подготовлено {done} из 11. Титулы сохранены, но не подписаны и не отправлены. Следующий этап подписи отдельно.</p>}
   </div><footer className="edo-archive__modal-footer">
    {!finished&&!attempted&&(!checked?<button type="button" className="edo-archive__primary" disabled={!current||disabled||busy} onClick={()=>void verify()}>Проверить все оригиналы УКЭП</button>:<button type="button" className="edo-archive__primary" disabled={!current||disabled||busy||!accepted} onClick={()=>void prepare()}>Подготовить 11 титулов без подписи</button>)}
    {(finished||attempted)&&!busy&&<button type="button" onClick={close}>Закрыть</button>}
   </footer>
  </div>
 </dialog>;
}
