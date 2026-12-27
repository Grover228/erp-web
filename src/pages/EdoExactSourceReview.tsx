import {SIGNING_PROFILES,formatMoney,CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE} from './edoSigningProfiles.mjs';
import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {edoInvokeErrorMessage} from './edoInvokeError.mjs';
import {type CryptoProCertificateInfo} from '../integrations/cryptopro';
import {getCryptoProCertificates,signDocumentBytesWithCryptoPro,getCryptoProVerificationApi} from '../integrations/cryptoproTest';
import {verifyExactPersonalSignature,personalInnHash,decodeBytes,hashBytes,runCryptoStep,cryptoErrorMessage} from '../integrations/edoRepresentativeCryptoReview.mjs';
type Source={documentKey:string;contentBase64:string;signatureBase64:string;expectedXmlHash:string;expectedSignatureHash:string;sellerFilename:string;number:string;localOnly:true;serverSellerSignatureVerified:false;localVerificationAvailable:boolean;authorityMode:string;expectedRepresentativeInnHash:string;expectedCertificateThumbprint:string;operatorPdfHash:string;operatorAttestedValidAtSignature:boolean;independentRegistryVerified:boolean;sourceDateMismatchAcknowledgmentRequired?:boolean};
type Challenge=Source&{nonce:string;expiresAt:number};
type Proof=Awaited<ReturnType<typeof verifyExactPersonalSignature>>;
type Buyer={xmlBase64:string;buyerHash:string;sellerHash:string;confirmMode:'operator_mchd_valid_at_signing';expiresAt:number;expectedBuyerInnHash:string;sendEnabled:boolean};
const PILOT_PREPARE_ENABLED=true,PILOT_SEND_ENABLED=true;
// Separate release gate; never enable from a protected feed or URL alone.
const HISTORICAL_RELEASE_ENABLED=true;
const HISTORICAL_ROUTES={historical_1:"edo-verified-historical-1",historical_2:"edo-verified-historical-2"} as const;
type HistoricalProfile={route:keyof typeof HISTORICAL_ROUTES;documentKey:string;number:string;amountMinor:number;date:string;name:string;prepareEnabled:boolean;sendEnabled:boolean};
const hex=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uuid=(s:unknown)=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const msk=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const statusLabels:Record<string,string>={not_started:'Готов к проверке',review:'Проверка продавца',pinned_for_manual_review:'Требуется обновить титул',sending:'Передача начата',uncertain:'Документ отправлен на сверку. Повторная подпись недоступна.',needs_review:'Требует сверки в ЭДО',provider_confirmed:'Подписан и подтверждён оператором',provider_confirmed_archive:'Подписан в ЭДО · точный титул совпал',provider_signed_archive:'Подписан в ЭДО · титул требует дополнительной сверки'};
const terminal=(s:string)=>['sending','uncertain','needs_review','provider_confirmed','provider_confirmed_archive','provider_signed_archive'].includes(s);
const successful=(s:string)=>['provider_confirmed','provider_confirmed_archive'].includes(s);
export default function EdoExactSourceReview({documentKey,disabled,onBusyChange,flow="crpt_november",historicalProfile}:{documentKey:string;disabled:boolean;onBusyChange?:(busy:boolean)=>void;historicalProfile?:HistoricalProfile;flow?:"crpt_november"|"ozon_november"|"ozon_october"|"shop_november"|"shop_october"}){
 const historical=!!historicalProfile;
 const exactHistorical=historicalProfile&&historicalProfile.documentKey===documentKey&&hex(documentKey)&&Object.hasOwn(HISTORICAL_ROUTES,historicalProfile.route)&&typeof historicalProfile.number==='string'&&historicalProfile.number.length>0&&historicalProfile.number.length<=120&&Number.isSafeInteger(historicalProfile.amountMinor)&&historicalProfile.amountMinor>0&&/^\d{4}-\d{2}-\d{2}$/.test(historicalProfile.date)&&typeof historicalProfile.name==='string'&&historicalProfile.name.length<=180?{...historicalProfile,endpoint:HISTORICAL_ROUTES[historicalProfile.route]}:null;
 const historyAllowed=!historical||(HISTORICAL_RELEASE_ENABLED&&exactHistorical?.prepareEnabled===true);
 const historySendAllowed=!historical||(historyAllowed&&exactHistorical?.sendEnabled===true);
 const isOzon=flow!=='crpt_november';
 const delegated=isOzon||historical;
 const profile=historical?exactHistorical:isOzon?SIGNING_PROFILES[flow==='ozon_november'?'fine_fit_november':flow==='ozon_october'?'fine_fit_october':flow]:null;
 const ozonNumber=profile?.number;
 const [source,setSource]=useState<Source|null>(null),[urls,setUrls]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[stage,setStage]=useState('');
 const [proof,setProof]=useState<Proof|null>(null),[buyer,setBuyer]=useState<Buyer|null>(null),[certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState(''),[status,setStatus]=useState('not_started');
 const [attempted,setAttempted]=useState(false),[notice,setNotice]=useState('');
 const lifecycle=useRef(0),objectUrls=useRef<string[]>([]),attempt=useRef(false),lock=useRef(false);
 function release(){for(const u of objectUrls.current)URL.revokeObjectURL(u);objectUrls.current=[];}
 useEffect(()=>()=>{lifecycle.current++;release()},[]);
 async function invoke(action:string,extra:Record<string,unknown>={}){if(!CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE&&!["status","source"].includes(action))throw Error("Требуется обновить титул");if(!historyAllowed)throw Error('Исторический маршрут пока отключён');const {data,error:e}=await supabase.functions.invoke(profile?.endpoint||'edo-crpt-november-pilot',{body:{action,documentKey,...extra}});if(e)throw Error(await edoInvokeErrorMessage(e));if(!data||data.error)throw Error(data?.error||'Ответ ЭДО не подтверждён');return data}
 function applyStatus(r:any){if(!statusLabels[r.status])throw Error('Неизвестный статус ЭДО');setStatus(r.status);if(successful(r.status)||r.status==='provider_signed_archive')window.dispatchEvent(new Event('erp:signature-updated'));if(terminal(r.status)){attempt.current=true;setAttempted(true);setBuyer(null);setCerts([]);setThumb('')}return r.status as string}
 async function work(fn:()=>Promise<void>){if(!historyAllowed||disabled||lock.current)return;lock.current=true;setBusy(true);onBusyChange?.(true);setError('');setNotice('');setStage('Проверяем статус ЭДО…');try{await fn()}catch(e){setError(e instanceof Error?e.message:cryptoErrorMessage(e,window.cadesplugin))}finally{lock.current=false;setBusy(false);onBusyChange?.(false);setStage('')}}
 function validate(s:Source){if(s?.documentKey!==documentKey||s.localOnly!==true||s.serverSellerSignatureVerified!==false||!hex(s.expectedXmlHash)||!hex(s.expectedSignatureHash)||!/^ON_NSCHFDOPPR_[A-Za-z0-9_.-]+\.xml$/i.test(s.sellerFilename))throw Error('Оригинал не подтверждён');}
 async function loadOriginal():Promise<Source>{
  setStage('Получаем оригинал ЭДО…');const n=++lifecycle.current;release();setSource(null);setUrls([]);setProof(null);
  let s:Source;if(delegated){s=await invoke('source') as Source;}else{const {data,error:e}=await supabase.functions.invoke('edo-crpt-november-review',{body:{action:'review_november',documentKey}});if(e)throw Error(await edoInvokeErrorMessage(e));s=data as Source;}validate(s);if(s.number!==(delegated?ozonNumber:'Б2793354'))throw Error('Номер исходного документа не совпал');
  const xml=decodeBytes(s.contentBase64,2*1024*1024),cms=decodeBytes(s.signatureBase64,256*1024);if(await hashBytes(xml)!==s.expectedXmlHash||await hashBytes(cms)!==s.expectedSignatureHash)throw Error('Хэш оригинала не совпадает');
  if(n!==lifecycle.current)throw Error('Карточка закрыта');objectUrls.current=[URL.createObjectURL(new Blob([xml],{type:'application/xml'})),URL.createObjectURL(new Blob([cms],{type:'application/pkcs7-signature'}))];setSource(s);setUrls(objectUrls.current);return s;
 }
 async function verifyOriginal(s:Source){
  setStage('Сверяем оригинал…');const c=await invoke('begin_review') as Challenge;validate(c);
  if(!uuid(c.nonce)||!Number.isFinite(c.expiresAt)||c.expiresAt<=Date.now()||c.expectedXmlHash!==s.expectedXmlHash||c.expectedSignatureHash!==s.expectedSignatureHash||c.operatorPdfHash!==s.operatorPdfHash||c.expectedRepresentativeInnHash!==s.expectedRepresentativeInnHash||c.expectedCertificateThumbprint!==s.expectedCertificateThumbprint||c.operatorAttestedValidAtSignature!==true||c.independentRegistryVerified!==false||!hex(c.operatorPdfHash)||!hex(c.expectedRepresentativeInnHash))throw Error('Повторная сверка или полномочия представителя не подтверждены');
  setStage('Подключаем КриптоПро…');const {api:plugin}=await runCryptoStep('загрузка расширения',getCryptoProVerificationApi,25000);
  const r=await verifyExactPersonalSignature({plugin,onStage:setStage,contentBase64:c.contentBase64,signatureBase64:c.signatureBase64,expectedXmlHash:c.expectedXmlHash,expectedSignatureHash:c.expectedSignatureHash,sourceFormat:delegated?'cades-bes':'pkcs7-seller',expectedInnHash:c.expectedRepresentativeInnHash,expectedThumbprint:c.expectedCertificateThumbprint});setProof(r);setStatus('review');return {c,r};
 }
 async function getBuyer(s:Source){
  setStage('Получаем титул покупателя…');const b=await invoke('buyer_payload',{confirmed:true}) as Buyer;
  if(b.sendEnabled!==true||b.confirmMode!=='operator_mchd_valid_at_signing'||!hex(b.buyerHash)||!hex(b.sellerHash)||!hex(b.expectedBuyerInnHash)||!Number.isFinite(b.expiresAt)||b.expiresAt<=Date.now()||b.sellerHash!==s.expectedXmlHash||await hashBytes(decodeBytes(b.xmlBase64,256*1024))!==b.buyerHash)throw Error('Титул покупателя не подтверждён');
  setStatus('pinned_for_manual_review');setStage('Ищем сертификат владельца…');const list=await runCryptoStep('чтение сертификатов',getCryptoProCertificates,30000);const eligible:CryptoProCertificateInfo[]=[];
  for(const cert of list)if(cert.hasPrivateKey&&Date.parse(cert.validFrom)<=Date.now()&&Date.parse(cert.validTo)>Date.now()&&await personalInnHash(cert.subjectName)===b.expectedBuyerInnHash)eligible.push(cert);
  if(!eligible.length)throw Error('Не найден действующий сертификат владельца с закрытым ключом.');setBuyer(b);setCerts(eligible);setThumb(eligible.length===1?eligible[0].thumbprint:'');return {b,eligible};
 }
 async function signAndDispatch(s:Source,b:Buyer,cert:CryptoProCertificateInfo){
  if(!CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE||!historySendAllowed||!PILOT_SEND_ENABLED||attempt.current||b.expiresAt<=Date.now())throw Error('Срок титула истёк или отправка уже началась. Повторять нельзя.');
  setStage('Ожидаем подпись Рутокеном…');const sig=await runCryptoStep('подпись владельца',()=>signDocumentBytesWithCryptoPro(b.xmlBase64,cert.thumbprint),120000);
  setStage('Проверяем созданную подпись…');const {api:plugin}=await runCryptoStep('загрузка расширения',getCryptoProVerificationApi,25000);
  await verifyExactPersonalSignature({plugin,onStage:setStage,contentBase64:b.xmlBase64,signatureBase64:sig,expectedXmlHash:b.buyerHash,expectedInnHash:b.expectedBuyerInnHash,expectedThumbprint:cert.thumbprint});
  attempt.current=true;setAttempted(true);setStatus('sending');setStage('Передаём в ЭДО Лайт…');
  try{const r=await invoke('dispatch',{confirmed:true,confirmMode:b.confirmMode,buyerHash:b.buyerHash,sellerHash:b.sellerHash,signature:sig,buyerLocalVerificationAttested:true});applyStatus(r);if(!successful(r.status)){setStage('Сверяем фактический статус оператора…');await refreshStatus()}}
  catch{setStatus('uncertain');setError('Ответ отправки не подтверждён. Не подписывайте повторно. Проверить статус можно безопасно.')}
 }
 async function observeUncertain(){
  if(status!=='uncertain'||exactHistorical?.route!=='historical_2'||!attempt.current)throw Error('Сверка недоступна');
  setStage('Сверяем историю и неподписанные события оператора…');
  const {data,error:e}=await supabase.functions.invoke('edo-historical-uncertain-readonly',{body:{action:'observe_uncertain',documentKey}});
  if(e)throw Error(await edoInvokeErrorMessage(e));
  if(!data||data.readOnly!==true||data.repeatForbidden!==true||!Number.isInteger(data.upstreamStatus)||typeof data.titleSigned!=='boolean'||!Number.isSafeInteger(data.pendingBuyerTitleCount)||data.pendingBuyerTitleCount<0||data.pendingBuyerTitleCount>10000||!Number.isSafeInteger(data.otherUnsignedEventCount)||data.otherUnsignedEventCount<0||data.otherUnsignedEventCount>10000||![true,false,null].includes(data.exactBuyerHashMatch)||(data.pendingBuyerTitleCount===1)!==(typeof data.exactBuyerHashMatch==='boolean'))throw Error('Ответ точной сверки не подтверждён');
  const state=data.titleSigned?'Титул подписан по данным архива':data.upstreamStatus===3||data.upstreamStatus===13?'Архив всё ещё ожидает подпись':'Титул не подтверждён как подписанный';
  const title=data.pendingBuyerTitleCount===1?(data.exactBuyerHashMatch?'Найден неподписанный титул, его хэш совпадает.':'Найден неподписанный титул, хэш отличается.'):data.pendingBuyerTitleCount===0?'Неподписанный титул не найден (это не доказывает отказ в отправке).':'Найдено несколько титулов, нужна отдельная сверка.';
  setNotice(state+' (статус '+data.upstreamStatus+'). '+title+' Другие неподписанные события: '+data.otherUnsignedEventCount+'. Повторная подпись и отправка запрещены.');
 }
 async function refreshStatus(){const r=await invoke('status');applyStatus(r);if(CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE&&['sending','uncertain','needs_review'].includes(r.status)&&r.eventKnown){const x=await invoke('reconcile');applyStatus(x)}return r}
 async function oneClick(){
  if(!CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE||!historyAllowed||!PILOT_PREPARE_ENABLED||(!historical&&!PILOT_SEND_ENABLED)||attempt.current)return;
  await work(async()=>{
   const existing=await refreshStatus();if(terminal(existing.status))return;
   const s=await loadOriginal();let verified:{c:Challenge;r:Proof}|null=null;const date=msk();
   if(existing.status!=='pinned_for_manual_review')verified=await verifyOriginal(s);
   // The user gets a single explicit, transaction-specific consent; never sign on opening a card or without confirmation.
   const description=profile?profile.name+', '+formatMoney(profile.amountMinor):'за 903 кода маркировки, 550,83 ₽';
   const message=(historical?'Подготовить исторический УПД № ':'Подписать и отправить УПД № ')+s.number+' '+description+'?\n\n'+(historical?'Первичный внешний акт совпал; ERP не содержит историю периода. Текущая задолженность не подтверждена. Я явно принимаю услугу с этой оговоркой '+date+'.':'Подтверждаю фактическое принятие услуг без расхождений '+date+'.')+' Принимаю подтверждение доверенности от оператора ЭДО (независимая проверка реестра ФНС не выполнена).'+(delegated?'':' Дата идентификатора исходного файла отличается от даты информации продавца; оригинал сохранён без изменений.');
   if(!window.confirm(message)){setNotice('Подпись отменена пользователем. Ничего не отправлено.');return}
   if(verified){const {c,r}=verified;if(c.expiresAt<=Date.now()||date!==msk())throw Error('Время проверки истекло. Начните проверку заново.');
    setStage('Готовим титул покупателя…');const review={nonce:c.nonce,explicitOwnerAttestation:true,localCryptoProExactBytesValid:true,localCryptoProChainValid:true,localCryptoProRepresentativeInnMatch:true,operatorPdfHash:s.operatorPdfHash,operatorAuthorityAttestationAccepted:true,sourceDateMismatchAcknowledged:!delegated,sellerHash:r.xmlHash,sellerSignatureHash:r.signatureHash,certThumbprint:r.certThumbprint,authorityConfirmed:true,acceptanceBasis:historical?'historical_external_act_verified_erp_period_unavailable':'actual_services_without_discrepancy',acceptanceDate:date};
    const prepared=await invoke('prepare',{review});if(prepared.status!=='pinned_for_manual_review'||!hex(prepared.buyerHash))throw Error('Титул не подготовлен');
   }
   if(historical&&!historySendAllowed){setStatus('pinned_for_manual_review');setNotice('Титул проверен и подготовлен; отправка пока отключена.');return}
   const {b,eligible}=await getBuyer(s);if(historical){setNotice('Проверка завершена; отдельно подтвердите подпись и отправку.');return}if(eligible.length===1)await signAndDispatch(s,b,eligible[0]);else setNotice('Выберите свой сертификат УКЭП и подтвердите подпись.');
  })
 }
 useEffect(()=>{void work(async()=>{await refreshStatus()})},[documentKey,historyAllowed]);
 return <div className="edo-archive__detail edo-archive__signature"><div className="edo-archive__head"><b>{historical?"Исторический УПД · ручная подпись":profile?"Ручная подпись · Ozon "+formatMoney(profile.amountMinor):"Электронная подпись УПД"}</b><small role="status">{statusLabels[status]}</small></div>
  {historical&&!historyAllowed&&<p role="status">Маршрут подготовки и отправки выключен до проверки доверия. Исторические суммы не считаются текущей задолженностью.</p>}
  {busy&&<small role="status">{stage||'Проверяем…'}</small>}{error&&<small role="alert" className="edo-archive__warn">{error}</small>}{notice&&<small role="status">{notice}</small>}
  {successful(status)&&<p role="status" style={{color:'#16803c',fontWeight:700}}>✓ Документ подписан; повторная отправка не нужна.</p>}
  {!CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE&&!terminal(status)&&<p role="status" className="edo-archive__warn">Требуется обновить титул. Подпись пока недоступна; оригинал и статус можно проверить.</p>}
  {CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE&&!attempted&&!buyer&&<button className="edo-archive__primary" type="button" disabled={disabled||busy||!historyAllowed||(!historical&&!PILOT_SEND_ENABLED)} onClick={()=>void oneClick()}>{historical?'Проверить и подготовить':'Подписать и отправить Рутокеном'}</button>}
  {CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE&&buyer&&!attempted&&certs.length>1&&<><label>Сертификат владельца<select value={thumb} onChange={e=>setThumb(e.target.value)} disabled={busy}><option value="">Выберите УКЭП</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName} · до {new Date(c.validTo).toLocaleDateString('ru-RU')}</option>)}</select></label><button className="edo-archive__primary" disabled={disabled||busy||!thumb||!source} onClick={()=>void work(async()=>{const cert=certs.find(c=>c.thumbprint===thumb);if(source&&cert&&(!historical||window.confirm('Подписать и отправить именно этот проверенный исторический УПД?')))await signAndDispatch(source,buyer,cert)})}>Подписать выбранным сертификатом</button></>}
  {CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE&&buyer&&!attempted&&certs.length===1&&!busy&&<button className="edo-archive__primary" disabled={disabled||!source} onClick={()=>void work(async()=>{if(source&&certs[0]&&window.confirm('Подписать подготовленный титул покупателя и отправить в ЭДО?'))await signAndDispatch(source,buyer,certs[0])})}>Подтвердить подпись Рутокеном</button>}
  {status==='uncertain'&&exactHistorical?.route==='historical_2'&&attempted&&<button type="button" disabled={disabled||busy} onClick={()=>void work(observeUncertain)}>Проверить состояние отправки (только чтение)</button>}
  {terminal(status)&&!successful(status)&&<button type="button" disabled={disabled||busy} onClick={()=>void work(async()=>{await refreshStatus()})}>Проверить статус</button>}
  <details><summary>Оригинал и детали проверки</summary>
   {source?<><p>УПД № {source.number} · исходные байты и хэши совпали.</p><div className="edo-archive__review-actions"><a href={urls[0]} download={source.sellerFilename}>Скачать XML</a><a href={urls[1]} download={source.sellerFilename+'.sig'}>Скачать ЭП продавца</a></div></>:!attempted&&<button disabled={disabled||busy||!historyAllowed} onClick={()=>void work(async()=>{await loadOriginal()})}>Получить оригинал</button>}
   {proof&&<p>КриптоПро подтвердил точные байты, личность подписанта и доверенную цепочку.</p>}
   <small>Проверка доверенности по ответу оператора; независимый реестр ФНС не подтверждён. Подпись и отправка только после вашего явного подтверждения.</small>
  </details>
 </div>
}
