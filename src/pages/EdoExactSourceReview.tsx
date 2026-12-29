import {signatureScope,hasSignatureOnlyProfile,hasSignatureOnlyStatus,proofFresh,hasPreparationOnlyProfile,hasPreparationOnlyStatus,hasWorkflowCapability,hasCurrentTitleWorkflow,expiredPinnedStatus,canRenewIndividual,canPrepareIndividual,validateTitleProof,verifiedReadinessReply,sameTitleIdentity,type TitleProof} from './edoCurrentTitle.mjs';
import {SIGNING_PROFILES,formatMoney,CURRENT_HISTORICAL_1_SIGNATURE_AVAILABLE,CURRENT_HISTORICAL_1_PREPARATION_AVAILABLE,CURRENT_INCOMING_TITLE_RENEWAL_AVAILABLE,CURRENT_INCOMING_TITLE_SIGNATURE_AVAILABLE} from './edoSigningProfiles.mjs';
import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {edoInvokeErrorMessage} from './edoInvokeError.mjs';
import {type CryptoProCertificateInfo} from '../integrations/cryptopro';
import {getCryptoProCertificates,signDocumentBytesWithCryptoPro,getCryptoProVerificationApi} from '../integrations/cryptoproTest';
import {verifyExactPersonalSignature,personalInnHash,decodeBytes,hashBytes,runCryptoStep,cryptoErrorMessage,verifyOwnerCertificateChain} from '../integrations/edoRepresentativeCryptoReview.mjs';
type Source={documentKey:string;contentBase64:string;signatureBase64:string;expectedXmlHash:string;expectedSignatureHash:string;sellerFilename:string;number:string;localOnly:true;serverSellerSignatureVerified:false;localVerificationAvailable:boolean;authorityMode:string;expectedRepresentativeInnHash:string;expectedCertificateThumbprint:string;operatorPdfHash:string;operatorAttestedValidAtSignature:boolean;independentRegistryVerified:boolean;sourceDateMismatchAcknowledgmentRequired?:boolean;sourceBuyerNameMismatchAcknowledgmentRequired?:boolean};
type Challenge=Source&{nonce:string;expiresAt:number};
type Proof=Awaited<ReturnType<typeof verifyExactPersonalSignature>>;
type Buyer={xmlBase64:string;buyerHash:string;sellerHash:string;confirmMode:'operator_mchd_valid_at_signing';expiresAt:number;expectedBuyerInnHash:string;sendEnabled:boolean;titleProof?:unknown;signatureScope?:string;signatureDocumentKey?:string;authorizedBuyerHash?:string};
const PILOT_PREPARE_ENABLED=true,PILOT_SEND_ENABLED=true;
// Separate release gate; never enable from a protected feed or URL alone.
const HISTORICAL_RELEASE_ENABLED=true;
const HISTORICAL_ROUTES={historical_1:"edo-verified-historical-1",historical_2:"edo-verified-historical-2"} as const;
type HistoricalProfile={route:keyof typeof HISTORICAL_ROUTES;documentKey:string;number:string;amountMinor:number;date:string;name:string;prepareEnabled:boolean;sendEnabled:boolean;titleWorkflowVersion?:string;workflowDocumentKey?:string;readinessReadOnly?:boolean;signatureScope?:string;signatureDocumentKey?:string;authorizedBuyerHash?:string};
const hex=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uuid=(s:unknown)=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const msk=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const statusLabels:Record<string,string>={unknown:'Статус титула не подтверждён',not_started:'Требуется проверка исходника',review:'Проверка продавца',pinned_for_manual_review:'Титул подготовлен · готовность требует сверки',sending:'Передача начата',uncertain:'Документ отправлен на сверку. Повторная подпись недоступна.',needs_review:'Требует сверки в ЭДО',provider_confirmed:'Подписан и подтверждён оператором',provider_confirmed_archive:'Подписан в ЭДО · точный титул совпал',provider_signed_archive:'Подписан в ЭДО · титул требует дополнительной сверки'};
const terminal=(s:string)=>['sending','uncertain','needs_review','provider_confirmed','provider_confirmed_archive','provider_signed_archive'].includes(s);
const successful=(s:string)=>['provider_confirmed','provider_confirmed_archive'].includes(s);
export default function EdoExactSourceReview({documentKey,disabled,onBusyChange,flow="crpt_november",historicalProfile,preparationScopeAllowed=false,signatureScopeAllowed=false}:{documentKey:string;disabled:boolean;onBusyChange?:(busy:boolean)=>void;historicalProfile?:HistoricalProfile;preparationScopeAllowed?:boolean;signatureScopeAllowed?:boolean;flow?:"crpt_november"|"ozon_november"|"ozon_october"|"shop_november"|"shop_october"}){
 const historical=!!historicalProfile;
 const exactHistorical=historicalProfile&&historicalProfile.documentKey===documentKey&&hex(documentKey)&&Object.hasOwn(HISTORICAL_ROUTES,historicalProfile.route)&&typeof historicalProfile.number==='string'&&historicalProfile.number.length>0&&historicalProfile.number.length<=120&&Number.isSafeInteger(historicalProfile.amountMinor)&&historicalProfile.amountMinor>0&&/^\d{4}-\d{2}-\d{2}$/.test(historicalProfile.date)&&typeof historicalProfile.name==='string'&&historicalProfile.name.length<=180?{...historicalProfile,endpoint:HISTORICAL_ROUTES[historicalProfile.route]}:null;
 const signatureOnly=CURRENT_HISTORICAL_1_SIGNATURE_AVAILABLE&&signatureScopeAllowed&&hasSignatureOnlyProfile(exactHistorical,documentKey);
 const historyAllowed=!historical||(HISTORICAL_RELEASE_ENABLED&&(exactHistorical?.prepareEnabled===true||signatureOnly));
 const historySendAllowed=!historical||(historyAllowed&&exactHistorical?.sendEnabled===true);
 const isOzon=flow!=='crpt_november';
 const delegated=isOzon||historical;
 const profile=historical?exactHistorical:isOzon?SIGNING_PROFILES[flow==='ozon_november'?'fine_fit_november':flow==='ozon_october'?'fine_fit_october':flow]:null;
 const ozonNumber=profile?.number;
 const workflowCapable=hasWorkflowCapability(profile,documentKey);
 const workflow=useRef<unknown>(null);
 const [workflowStatus,setWorkflowStatus]=useState<any>(null),[titleProof,setTitleProof]=useState<TitleProof|null>(null);
 const preparationOnly=CURRENT_HISTORICAL_1_PREPARATION_AVAILABLE&&preparationScopeAllowed&&hasPreparationOnlyProfile(exactHistorical,documentKey);
 const renewalAvailable=preparationOnly||(CURRENT_INCOMING_TITLE_RENEWAL_AVAILABLE&&workflowCapable);
 const signatureAvailable=signatureOnly||(CURRENT_INCOMING_TITLE_SIGNATURE_AVAILABLE&&workflowCapable);
 const signatureStateMatches=(state:any)=>hasSignatureOnlyStatus(state,documentKey)&&state.authorizedBuyerHash===exactHistorical?.authorizedBuyerHash;
 const [source,setSource]=useState<Source|null>(null),[urls,setUrls]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[stage,setStage]=useState('');
 const [proof,setProof]=useState<Proof|null>(null),[buyer,setBuyer]=useState<Buyer|null>(null),[certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState(''),[status,setStatus]=useState('unknown');
 const [attempted,setAttempted]=useState(false),[notice,setNotice]=useState('');
 const lifecycle=useRef(0),objectUrls=useRef<string[]>([]),attempt=useRef(false),lock=useRef(false);
 function release(){for(const u of objectUrls.current)URL.revokeObjectURL(u);objectUrls.current=[];}
 useEffect(()=>()=>{lifecycle.current++;release()},[]);
 async function invoke(action:string,extra:Record<string,unknown>={}){
  if(!historyAllowed)throw Error('Исторический маршрут пока отключён');
  if(action==='status'&&!renewalAvailable&&!signatureAvailable)throw Error('Новый маршрут статуса не подключён');
  if(action!=='source'&&action!=='status'){
   if(!hasCurrentTitleWorkflow(workflow.current,documentKey)||preparationOnly&&!hasPreparationOnlyStatus(workflow.current,documentKey)||signatureOnly&&!signatureStateMatches(workflow.current))throw Error('Текущий маршрут ЭДО не подтверждён');
   if(['begin_review','renew_expired','prepare'].includes(action)?!renewalAvailable:!['readiness','buyer_payload','dispatch'].includes(action)||!signatureAvailable)throw Error('Требуется обновить титул');
  }
  const {data,error:e}=await supabase.functions.invoke(profile?.endpoint||'edo-crpt-november-pilot',{body:{action,documentKey,...extra}});
  if(e)throw Error(await edoInvokeErrorMessage(e));if(!data||data.error)throw Error(data?.error||'Ответ ЭДО не подтверждён');return data;
 }
 function applyStatus(r:any){
  if(!statusLabels[r.status]||preparationOnly&&!hasPreparationOnlyStatus(r,documentKey)){workflow.current=null;setWorkflowStatus(null);setStatus('unknown');throw Error('Маршрут подготовки не подтверждён');}
  setStatus(r.status);workflow.current=hasCurrentTitleWorkflow(r,documentKey)?r:null;setWorkflowStatus(workflow.current);if(signatureOnly&&!signatureStateMatches(workflow.current)){setBuyer(null);setTitleProof(null);setCerts([]);setThumb('')}
  if(successful(r.status)||r.status==='provider_signed_archive')(window.dispatchEvent(new Event('erp:signature-updated')),window.dispatchEvent(new Event('erp:edo-incoming-updated')));
  if(terminal(r.status)){attempt.current=true;setAttempted(true);setBuyer(null);setTitleProof(null);setCerts([]);setThumb('')}
  return r.status as string;
 }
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
  if(!uuid(c.nonce)||!Number.isFinite(c.expiresAt)||c.expiresAt<=Date.now()||c.expectedXmlHash!==s.expectedXmlHash||c.expectedSignatureHash!==s.expectedSignatureHash||c.operatorPdfHash!==s.operatorPdfHash||typeof s.sourceBuyerNameMismatchAcknowledgmentRequired!=="boolean"||c.sourceBuyerNameMismatchAcknowledgmentRequired!==s.sourceBuyerNameMismatchAcknowledgmentRequired||c.expectedRepresentativeInnHash!==s.expectedRepresentativeInnHash||c.expectedCertificateThumbprint!==s.expectedCertificateThumbprint||c.operatorAttestedValidAtSignature!==true||c.independentRegistryVerified!==false||!hex(c.operatorPdfHash)||!hex(c.expectedRepresentativeInnHash))throw Error('Повторная сверка или полномочия представителя не подтверждены');
  setStage('Подключаем КриптоПро…');const {api:plugin}=await runCryptoStep('загрузка расширения',getCryptoProVerificationApi,25000);
  const r=await verifyExactPersonalSignature({plugin,onStage:setStage,contentBase64:c.contentBase64,signatureBase64:c.signatureBase64,expectedXmlHash:c.expectedXmlHash,expectedSignatureHash:c.expectedSignatureHash,sourceFormat:delegated?'cades-bes':'pkcs7-seller',expectedInnHash:c.expectedRepresentativeInnHash,expectedThumbprint:c.expectedCertificateThumbprint});setProof(r);setStatus('review');return {c,r};
 }
 function expectedSource(s:Source){return {sourceHash:s.expectedXmlHash,sellerSignatureHash:s.expectedSignatureHash,sourceBuyerNameMismatchRequired:s.sourceBuyerNameMismatchAcknowledgmentRequired}}
 async function currentProof(s:Source,buyerHash?:string,expectedBuyerInnHash?:string){
  if(!signatureAvailable||typeof s.sourceBuyerNameMismatchAcknowledgmentRequired!=="boolean"||signatureOnly&&(!signatureStateMatches(workflow.current)||(workflow.current as any)?.sourceHash!==s.expectedXmlHash))throw Error('Новый маршрут подписи не подключён');
  const r=await invoke('readiness');
  const checked=verifiedReadinessReply(r,documentKey,{...expectedSource(s),buyerHash,expectedBuyerInnHash});
  if(!checked||signatureOnly&&(!signatureStateMatches(r)||checked.buyerHash!==exactHistorical?.authorizedBuyerHash||checked.buyerHash!==(workflow.current as any)?.buyerHash))throw Error('Титул, полномочия или отсутствие события не подтверждены. Требуется проверка.');
  return checked;
 }
 async function getBuyer(s:Source){
  const checked=await currentProof(s);setStage('Получаем актуальный титул покупателя…');const b=await invoke('buyer_payload',{confirmed:true}) as Buyer;
  const payload=validateTitleProof(b.titleProof,documentKey,{...expectedSource(s),buyerHash:b.buyerHash,expectedBuyerInnHash:b.expectedBuyerInnHash});
  if(!sameTitleIdentity(checked,payload)||signatureOnly&&(!signatureScope(b,documentKey)||b.authorizedBuyerHash!==exactHistorical?.authorizedBuyerHash||b.buyerHash!==exactHistorical?.authorizedBuyerHash)||b.sendEnabled!==true||b.confirmMode!=='operator_mchd_valid_at_signing'||!hex(b.buyerHash)||!hex(b.sellerHash)||!hex(b.expectedBuyerInnHash)||!Number.isFinite(b.expiresAt)||b.expiresAt<=Date.now()||b.expiresAt!==payload?.buyerExpiresAt||b.sellerHash!==s.expectedXmlHash||await hashBytes(decodeBytes(b.xmlBase64,256*1024))!==b.buyerHash)throw Error('Титул покупателя не подтверждён');
  setStatus('pinned_for_manual_review');setStage('Ищем сертификат владельца…');const list=await runCryptoStep('чтение сертификатов',getCryptoProCertificates,30000);const eligible:CryptoProCertificateInfo[]=[];
  for(const cert of list)if(cert.hasPrivateKey&&Date.parse(cert.validFrom)<=Date.now()&&Date.parse(cert.validTo)>Date.now()&&await personalInnHash(cert.subjectName)===b.expectedBuyerInnHash)eligible.push(cert);
  if(!eligible.length)throw Error('Не найден действующий сертификат владельца с закрытым ключом.');
  setBuyer(b);setTitleProof(payload);setCerts(eligible);setThumb(eligible.length===1?eligible[0].thumbprint:'');
 }
 async function signAndDispatch(s:Source,b:Buyer,cert:CryptoProCertificateInfo){
  if(!signatureAvailable||!historySendAllowed||!PILOT_SEND_ENABLED||attempt.current||b.expiresAt<=Date.now()||!titleProof||!proofFresh(titleProof))throw Error('Срок титула истёк или отправка уже началась. Повторять нельзя.');
  const checked=await currentProof(s,b.buyerHash,b.expectedBuyerInnHash);
  if(!sameTitleIdentity(titleProof,checked)||await hashBytes(decodeBytes(b.xmlBase64,256*1024))!==checked.buyerHash)throw Error('Титул изменился. Повторите отдельную проверку.');
  if(!window.confirm('Подписать и отправить именно этот текущий проверенный УПД № '+s.number+'?'))return;
  if(!cert.hasPrivateKey||Date.parse(cert.validFrom)>Date.now()||Date.parse(cert.validTo)<=Date.now()||await personalInnHash(cert.subjectName)!==checked.expectedBuyerInnHash)throw Error('Сертификат владельца изменился или истёк');
  const {api:ownerPlugin}=await runCryptoStep('загрузка расширения',getCryptoProVerificationApi,25000);
  await verifyOwnerCertificateChain({plugin:ownerPlugin,info:cert,expectedInnHash:checked.expectedBuyerInnHash,onStage:setStage});
  const beforeSignature=await currentProof(s,b.buyerHash,b.expectedBuyerInnHash);
  if(!sameTitleIdentity(checked,beforeSignature))throw Error('Состояние титула изменилось. Подпись не выполнялась.');
  setStage('Ожидаем подпись Рутокеном…');const sig=await runCryptoStep('подпись владельца',()=>signDocumentBytesWithCryptoPro(b.xmlBase64,cert.thumbprint),120000);
  setStage('Проверяем созданную подпись…');const {api:plugin}=await runCryptoStep('загрузка расширения',getCryptoProVerificationApi,25000);
  await verifyExactPersonalSignature({plugin,onStage:setStage,contentBase64:b.xmlBase64,signatureBase64:sig,expectedXmlHash:b.buyerHash,expectedInnHash:b.expectedBuyerInnHash,expectedThumbprint:cert.thumbprint});
  const beforeDispatch=await currentProof(s,b.buyerHash,b.expectedBuyerInnHash);
  if(!sameTitleIdentity(beforeSignature,beforeDispatch))throw Error('Состояние титула изменилось после создания ЭП. Документ не отправлен.');
  attempt.current=true;setAttempted(true);setStatus('sending');setStage('Передаём в ЭДО Лайт…');
  try{const r=await invoke('dispatch',{confirmed:true,confirmMode:b.confirmMode,buyerHash:b.buyerHash,sellerHash:b.sellerHash,signature:sig,buyerLocalVerificationAttested:true});applyStatus(r);if(!successful(r.status)){setStage('Сверяем фактический статус оператора…');await refreshStatus()}}
  catch{setStatus('uncertain');setError('Ответ отправки не подтверждён. Не подписывайте повторно. Проверить статус можно безопасно.')}
 }
 async function observeUncertain(){
  if(exactHistorical?.route!=='historical_2'||!(status==='unknown'||status==='uncertain'&&attempt.current))throw Error('Сверка недоступна');
  setStage('Сверяем историю и неподписанные события оператора…');
  const {data,error:e}=await supabase.functions.invoke('edo-historical-uncertain-readonly',{body:{action:'observe_uncertain',documentKey}});
  if(e)throw Error(await edoInvokeErrorMessage(e));
  if(!data||data.readOnly!==true||data.repeatForbidden!==true||!Number.isInteger(data.upstreamStatus)||typeof data.titleSigned!=='boolean'||!Number.isSafeInteger(data.pendingBuyerTitleCount)||data.pendingBuyerTitleCount<0||data.pendingBuyerTitleCount>10000||!Number.isSafeInteger(data.otherUnsignedEventCount)||data.otherUnsignedEventCount<0||data.otherUnsignedEventCount>10000||![true,false,null].includes(data.exactBuyerHashMatch)||(data.pendingBuyerTitleCount===1)!==(typeof data.exactBuyerHashMatch==='boolean'))throw Error('Ответ точной сверки не подтверждён');
  const state=data.titleSigned?'Титул подписан по данным архива':data.upstreamStatus===3||data.upstreamStatus===13?'Архив всё ещё ожидает подпись':'Титул не подтверждён как подписанный';
  const title=data.pendingBuyerTitleCount===1?(data.exactBuyerHashMatch?'Найден неподписанный титул, его хэш совпадает.':'Найден неподписанный титул, хэш отличается.'):data.pendingBuyerTitleCount===0?'Неподписанный титул не найден (это не доказывает отказ в отправке).':'Найдено несколько титулов, нужна отдельная сверка.';
  setNotice(state+' (статус '+data.upstreamStatus+'). '+title+' Другие неподписанные события: '+data.otherUnsignedEventCount+'. Повторная подпись и отправка запрещены.');
 }
 async function refreshStatus(){const r=await invoke('status');applyStatus(r);return r}
 async function renewExpired(){
  if(!renewalAvailable||attempt.current)return;
  await work(async()=>{
   const existing=await refreshStatus();if(!canRenewIndividual(existing,documentKey))throw Error('Новый титул или статус не подтверждён. Ничего не изменено.');
   const s=await loadOriginal();if(typeof s.sourceBuyerNameMismatchAcknowledgmentRequired!=="boolean"||existing.sourceHash!==s.expectedXmlHash)throw Error('Точный исходник не подтверждён');
   if(!window.confirm('Обновить только просроченный неподписанный титул УПД № '+s.number+'? Оригинал продавца не изменится. Это не подпись, не отправка и не принятие услуг.'))return;
   const fresh=await refreshStatus();if(!canRenewIndividual(fresh,documentKey)||fresh.sourceHash!==existing.sourceHash||fresh.buyerHash!==existing.buyerHash)throw Error('Состояние титула изменилось. Ничего не обновлено.');
   const next=await invoke('renew_expired',{confirmed:true}) as Challenge&{status:string};validate(next);
   if(next.status!=='review'||!uuid(next.nonce)||!Number.isFinite(next.expiresAt)||next.expiresAt<=Date.now()||next.expectedXmlHash!==s.expectedXmlHash||next.expectedSignatureHash!==s.expectedSignatureHash||next.operatorPdfHash!==s.operatorPdfHash||next.sourceBuyerNameMismatchAcknowledgmentRequired!==s.sourceBuyerNameMismatchAcknowledgmentRequired)throw Error('Новая проверка не подтверждена. Закройте карточку и проверьте статус.');
   setBuyer(null);setProof(null);setTitleProof(null);setCerts([]);setThumb('');if(preparationOnly){const reset=await refreshStatus();if(!canPrepareIndividual(reset,documentKey)||reset.sourceHash!==s.expectedXmlHash)throw Error('Обновление не подтверждено. Проверьте статус.');}else{applyStatus(next);await refreshStatus();}
   setNotice('Старая подготовка закрыта. Отдельно проверьте оригинал и подготовьте новый титул; подпись и отправка не выполнены.');
  });
 }
 async function oneClick(){
  if(!renewalAvailable||!historyAllowed||!PILOT_PREPARE_ENABLED||attempt.current)return;
  await work(async()=>{
   const existing=await refreshStatus();if(terminal(existing.status))return;
   if(!canPrepareIndividual(existing,documentKey))throw Error('Сначала требуется обновить титул или подтвердить безопасный маршрут.');
   const s=await loadOriginal();if(typeof s.sourceBuyerNameMismatchAcknowledgmentRequired!=="boolean")throw Error('Проверка ФИО в источнике не подтверждена');
   const verified=await verifyOriginal(s),date=msk();
   const description=profile?profile.name+', '+formatMoney(profile.amountMinor):'УПД';
   const nameWarning=s.sourceBuyerNameMismatchAcknowledgmentRequired===true?'\n\nВ оригинале продавца ФИО покупателя заполнено некорректно, ИНН совпадает. Титул покупателя использует проверенное структурированное ФИО владельца; оригинал продавца не изменяется. При несогласии запросите исправленный УПД.':'';
   const message='Проверить и подготовить УПД № '+s.number+' '+description+'?\n\n'+(historical?'Первичный внешний акт совпал; ERP не содержит историю периода. Текущая задолженность не подтверждена. Я явно принимаю услугу с этой оговоркой '+date+'.':'Подтверждаю фактическое принятие услуг без расхождений '+date+'.')+' Принимаю подтверждение доверенности от оператора ЭДО (независимая проверка реестра ФНС не выполнена).'+(delegated?'':' Дата идентификатора исходного файла отличается от даты информации продавца; оригинал сохранён без изменений.')+nameWarning+' Подпись и отправка выполняются отдельно.';
   if(!window.confirm(message)){setNotice('Подготовка отменена. Ничего не отправлено.');return}
   const {c,r}=verified;if(!verified||c.expiresAt<=Date.now()||date!==msk())throw Error('Время проверки истекло. Начните проверку заново.');
   setStage('Готовим титул покупателя…');const review={nonce:c.nonce,explicitOwnerAttestation:true,localCryptoProExactBytesValid:true,localCryptoProChainValid:true,localCryptoProRepresentativeInnMatch:true,operatorPdfHash:s.operatorPdfHash,operatorAuthorityAttestationAccepted:true,sourceDateMismatchAcknowledged:!delegated,sourceBuyerNameMismatchAcknowledged:s.sourceBuyerNameMismatchAcknowledgmentRequired,sellerHash:r.xmlHash,sellerSignatureHash:r.signatureHash,certThumbprint:r.certThumbprint,authorityConfirmed:true,acceptanceBasis:historical?'historical_external_act_verified_erp_period_unavailable':'actual_services_without_discrepancy',acceptanceDate:date};
   const prepared=await invoke('prepare',{review});if(prepared.status!=='pinned_for_manual_review'||!hex(prepared.buyerHash)||preparationOnly&&(prepared.sendEnabled!==false||prepared.localReviewAttested!==true||prepared.buyerIssueDate!==date||!Number.isFinite(prepared.buyerExpiresAt)||prepared.buyerExpiresAt<=Date.now()))throw Error('Титул не подтверждён');
   setBuyer(null);setTitleProof(null);setCerts([]);setThumb('');const refreshed=await refreshStatus();if(preparationOnly&&(refreshed.status!=='pinned_for_manual_review'||refreshed.buyerHash!==prepared.buyerHash||refreshed.sourceHash!==s.expectedXmlHash||refreshed.localReviewAttested!==true||refreshed.buyerIssueDate!==date||refreshed.buyerExpiresAt!==prepared.buyerExpiresAt||refreshed.eventKnown!==false||refreshed.providerStatus!==null))throw Error('Подготовленный титул требует повторной проверки');setNotice(preparationOnly?'Титул подготовлен. Подпись и отправка пока выключены.':'Титул подготовлен. Отдельно проверьте его актуальность; подпись и отправка не выполнены.');
  });
 }
 async function checkBuyerTitle(){
  if(!signatureAvailable||attempt.current)return;
  await work(async()=>{const existing=await refreshStatus();if(!hasCurrentTitleWorkflow(existing,documentKey)||signatureOnly&&!signatureStateMatches(existing)||existing.status!=='pinned_for_manual_review'||expiredPinnedStatus(existing))throw Error('Требуется обновить титул');const s=await loadOriginal();await getBuyer(s);setNotice('Титул и текущая готовность подтверждены. Подпись и отправка ещё не выполнялись.');});
 }
 useEffect(()=>{if(renewalAvailable||signatureAvailable)void work(async()=>{await refreshStatus()})},[documentKey,historyAllowed,renewalAvailable,signatureAvailable]);
 useEffect(()=>{if(!signatureOnly||!titleProof)return;const timer=window.setInterval(()=>{if(lock.current)return;if(!proofFresh(titleProof)){setBuyer(null);setTitleProof(null);setCerts([]);setThumb('');setNotice('Срок текущей проверки истёк. Проверьте титул снова.')}},2000);return()=>window.clearInterval(timer)},[signatureOnly,titleProof]);
 const signatureStatusOK=signatureOnly&&signatureStateMatches(workflowStatus)&&Number.isFinite(workflowStatus?.buyerExpiresAt)&&workflowStatus.buyerExpiresAt>Date.now()&&!expiredPinnedStatus(workflowStatus)&&workflowStatus?.buyerIssueDate===msk();
 const expiry=signatureStatusOK&&Number.isFinite(workflowStatus?.buyerExpiresAt)?new Date(workflowStatus.buyerExpiresAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit',year:'numeric'}):null;
 const verifiedForSignature=!!buyer&&!!thumb&&!!titleProof&&proofFresh(titleProof)&&certs.some(c=>c.thumbprint===thumb&&c.hasPrivateKey&&Date.parse(c.validFrom)<=Date.now()&&Date.parse(c.validTo)>Date.now());
 return <div className="edo-archive__detail edo-archive__signature"><div className="edo-archive__head"><b>{historical?signatureOnly?"Исторический УПД · отдельная подпись":preparationOnly?"Исторический УПД · подготовка титула":"Исторический УПД · ручная подпись":profile?"Ручная подпись · Ozon "+formatMoney(profile.amountMinor):"Электронная подпись УПД"}</b><small role="status">{statusLabels[status]}</small></div>
  {signatureOnly&&<div className="edo-archive__detail"><b>УПД № {exactHistorical?.number} · только этот титул</b><small>Номер в списке оператора отличается; исходный номер УПД установлен отдельной защищённой сверкой. Оригинал продавца не изменён.</small>{signatureStatusOK&&expiry?<p role="status">Титул подготовлен до {expiry} МСК. Подготовка выключена. Проверьте актуальность перед подписью.</p>:!terminal(status)&&!busy?<p role="status" className="edo-archive__warn">Текущая готовность к подписи не подтверждена. Повторная подготовка и отправка недоступны.</p>:null}{verifiedForSignature&&<p role="status" style={{color:"#16803c",fontWeight:700}}>Текущий титул и подходящий сертификат подтверждены. Можно отдельно подтвердить подпись и отправку.</p>}</div>}
  {preparationOnly&&<p role="status">Доступна только подготовка титула. Подпись и отправка выключены.</p>}
  {historical&&!historyAllowed&&<p role="status">Маршрут подготовки и отправки выключен до проверки доверия. Исторические суммы не считаются текущей задолженностью.</p>}
  {busy&&<small role="status">{stage||'Проверяем…'}</small>}{error&&<small role="alert" className="edo-archive__warn">{error}</small>}{notice&&<small role="status">{notice}</small>}
  {successful(status)&&<p role="status" style={{color:'#16803c',fontWeight:700}}>✓ Документ подписан; повторная отправка не нужна.</p>}
  {!renewalAvailable&&!signatureAvailable&&!terminal(status)&&<p role="status" className="edo-archive__warn">Требуется обновить титул. Новый маршрут ещё не подключён; подпись недоступна, оригинал можно проверить.</p>}
  {renewalAvailable&&expiredPinnedStatus(workflowStatus)&&<p role="status">Старый неподписанный титул истёк. Подписывать его нельзя.</p>}
  {renewalAvailable&&canRenewIndividual(workflowStatus,documentKey)&&!attempted&&<button type="button" className="edo-archive__primary" disabled={disabled||busy} onClick={()=>void renewExpired()}>{preparationOnly?"Обновить титул":"Обновить просроченный титул"}</button>}
  {renewalAvailable&&canPrepareIndividual(workflowStatus,documentKey)&&!attempted&&!buyer&&<button className="edo-archive__primary" type="button" disabled={disabled||busy} onClick={()=>void oneClick()}>{preparationOnly?"Подготовить титул":"Проверить и подготовить"}</button>}
  {signatureAvailable&&(!signatureOnly||signatureStatusOK)&&status==='pinned_for_manual_review'&&!expiredPinnedStatus(workflowStatus)&&!attempted&&!buyer&&<button className="edo-archive__primary" type="button" disabled={disabled||busy} onClick={()=>void checkBuyerTitle()}>Проверить актуальность титула</button>}
  {signatureAvailable&&buyer&&!attempted&&certs.length>1&&<label>Сертификат владельца<select value={thumb} onChange={e=>setThumb(e.target.value)} disabled={busy}><option value="">Выберите УКЭП</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName} · до {new Date(c.validTo).toLocaleDateString('ru-RU')}</option>)}</select></label>}
  {signatureAvailable&&buyer&&!attempted&&<button className="edo-archive__primary" disabled={disabled||busy||!source||!verifiedForSignature} onClick={()=>void work(async()=>{const cert=certs.find(c=>c.thumbprint===thumb);if(source&&cert)await signAndDispatch(source,buyer,cert)})}>Подписать и отправить Рутокеном</button>}
  {exactHistorical?.route==='historical_2'&&(status==='unknown'||status==='uncertain'&&attempted)&&<button type="button" disabled={disabled||busy} onClick={()=>void work(observeUncertain)}>Проверить состояние отправки (только чтение)</button>}
  {(renewalAvailable||signatureAvailable)&&terminal(status)&&!successful(status)&&<button type="button" disabled={disabled||busy} onClick={()=>void work(async()=>{await refreshStatus()})}>Проверить статус</button>}
  <details><summary>Оригинал и детали проверки</summary>
   {source?<><p>УПД № {source.number} · исходные байты и хэши совпали.</p><div className="edo-archive__review-actions"><a href={urls[0]} download={source.sellerFilename}>Скачать XML</a><a href={urls[1]} download={source.sellerFilename+'.sig'}>Скачать ЭП продавца</a></div></>:!attempted&&<button disabled={disabled||busy||!historyAllowed} onClick={()=>void work(async()=>{await loadOriginal()})}>Получить оригинал</button>}
   {source?.sourceBuyerNameMismatchAcknowledgmentRequired===true&&<p role="alert">ФИО в оригинале продавца заполнено некорректно; ИНН совпадает. Оригинал не изменяется. При несогласии запросите исправленный УПД.</p>}
   {proof&&<p>КриптоПро подтвердил точные байты, личность подписанта и доверенную цепочку.</p>}
   <small>Проверка доверенности по ответу оператора; независимый реестр ФНС не подтверждён. Подпись и отправка только после вашего явного подтверждения.</small>
  </details>
 </div>
}
