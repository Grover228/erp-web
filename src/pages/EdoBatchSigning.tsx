import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {getCryptoProCertificates,getCryptoProVerificationApi,signDocumentBytesWithCryptoPro} from '../integrations/cryptoproTest';
import type {CryptoProCertificateInfo} from '../integrations/cryptopro';
import {verifyExactPersonalSignature,personalInnHash,decodeBytes,hashBytes,runCryptoStep,cryptoErrorMessage,verifyOwnerCertificateChain,ownerCertificateLabel} from '../integrations/edoRepresentativeCryptoReview.mjs';
import {edoInvokeErrorDetails} from './edoInvokeError.mjs';
import {batchConsent,formatMoney,formatBatchTotals,normalizeBatchSelection,readyTitleCandidates,CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE,type SigningCandidate} from './edoSigningProfiles.mjs';
import {preflightSelected,dispatchSelected,diagnoseSources,retryBuyerPayload,type EdoSourceDiagnosticResult} from './edoBatchFlow.mjs';
import './edo-archive.css';
type Proof=Awaited<ReturnType<typeof verifyExactPersonalSignature>>;
type Prepared={candidate:SigningCandidate;source:any;proof:Proof;challenge:any|null;ownerHash:string;ownerId?:string};
const hex=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uuid=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
const CAVEAT_VERSION='garment-documentary-receipt-no-kiz-v1';
const CAVEAT_TEXT='В исходных УПД отсутствуют КИЗ. Подтверждается только фактическое получение товаров; переход конкретных кодов не подтверждён. Оператор ЭДО может автоматически передать документ в ГИС МТ. Маркировку при необходимости уточнить отдельно.';
const caveatBody={version:CAVEAT_VERSION,explicitOwnerAcceptance:true,automaticGisForwardingAcknowledged:true,noKizOrMarkingMovementClaim:true};
const signed=(s:string)=>['provider_confirmed','provider_confirmed_archive'].includes(s);
const archiveOnly=(s:string)=>s==='provider_signed_archive';
const msk=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
async function invoke(c:SigningCandidate,action:string,extra:Record<string,unknown>={}){
 if(!CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE&&!["source","status"].includes(action))throw Error("Требуется обновить титул");
 const {data,error}=await supabase.functions.invoke(c.endpoint,{body:{action,documentKey:c.documentKey,...extra}});
 if(error){const details=await edoInvokeErrorDetails(error);throw Object.assign(Error(details.message),{readRetryAllowed:details.readRetryAllowed});}if(!data||data.error)throw Error(data?.error||'Ответ ЭДО не подтверждён');return data;
}
function validateSource(c:SigningCandidate,s:any){
 if(c.garmentDocumentary&&(s?.caveatVersion!==CAVEAT_VERSION||s.markingMovementConfirmed!==false||s.caveatText!==CAVEAT_TEXT))throw Error('Оговорка по маркировке не совпала');
 if(s?.documentKey!==c.documentKey||s.number!==c.number||s.localOnly!==true||s.serverSellerSignatureVerified!==false||!hex(s.expectedXmlHash)||!hex(s.expectedSignatureHash)||!hex(s.expectedRepresentativeInnHash)||!hex(s.operatorPdfHash)||!(/^[a-f0-9]{40}$/i.test(s.expectedCertificateThumbprint||''))||s.operatorAttestedValidAtSignature!==true||s.independentRegistryVerified!==false||s.authorityMode!=='operator_mchd_valid_at_signing'||s.sourceDateMismatchAcknowledgmentRequired!==false||!/^ON_NSCHFDOPPR_[A-Za-z0-9_.-]+\.xml$/i.test(s.sellerFilename))throw Error('Документ № '+c.number+': исходные данные не подтверждены');
}
export default function EdoBatchSigning({candidates,onClose,onUpdated,initialSelected=[]}:{candidates:SigningCandidate[];onClose:()=>void;onUpdated?:()=>void;initialSelected?:string[]}){
 const dialog=useRef<HTMLDialogElement|null>(null),lock=useRef(false),activeKey=useRef<string|null>(null),legalStarted=useRef(false);
 // Freeze the original list for this modal session. Live archive refresh may remove signed rows.
 const [rows]=useState(()=>readyTitleCandidates(candidates).map(c=>({...c})));
 const [selected,setSelected]=useState<string[]>(()=>normalizeBatchSelection(rows,initialSelected)),[busy,setBusy]=useState(false),[stage,setStage]=useState(''),[error,setError]=useState(''),[done,setDone]=useState<string[]>([]),[prepared,setPrepared]=useState<Prepared[]>([]),[certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState(''),[failedKey,setFailedKey]=useState<string|null>(null),[verifiedKeys,setVerifiedKeys]=useState<string[]>([]),[finished,setFinished]=useState(false),[sendStopped,setSendStopped]=useState(false);
 useEffect(()=>{dialog.current?.showModal()},[]);
 const [caveatAccepted,setCaveatAccepted]=useState(false);
 const [sourceResults,setSourceResults]=useState<EdoSourceDiagnosticResult[]>([]);
 const actual=rows.filter(c=>selected.includes(c.documentKey)&&!done.includes(c.documentKey));
 const needsCaveat=actual.some(c=>c.garmentDocumentary);
 const gated=(c:SigningCandidate,extra:Record<string,unknown>={})=>c.garmentDocumentary?(caveatAccepted?{...extra,caveat:caveatBody}:(()=>{throw Error('Сначала подтвердите оговорку о КИЗ')})()):extra;
 const close=()=>{if(!lock.current)onClose()};
 const rememberDone=(key:string)=>setDone(prev=>prev.includes(key)?prev:[...prev,key]);
 const cancelPreparation=()=>{setPrepared([]);setCerts([]);setThumb('');setVerifiedKeys([]);setFailedKey(null);setError('')};
 async function work(fn:()=>Promise<void>,sending=false){if(lock.current)return;lock.current=true;setBusy(true);setError('');setFailedKey(null);activeKey.current=null;legalStarted.current=false;try{await fn()}catch(e){const number=rows.find(c=>c.documentKey===activeKey.current)?.number;setError((number?'№ '+number+': ':'')+(e instanceof Error?e.message:cryptoErrorMessage(e,window.cadesplugin)));setFailedKey(activeKey.current);if(sending&&legalStarted.current)setSendStopped(true)}finally{activeKey.current=null;lock.current=false;setBusy(false);setStage('')}}
 async function finish(items:Prepared[],cert:CryptoProCertificateInfo){
  if(!CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE)throw Error("Требуется обновить титул");
  const date=msk();if(!items.length)throw Error('Нет выбранных документов.');
  if(items.some(x=>x.candidate.garmentDocumentary)&&!caveatAccepted)throw Error('Подтвердите оговорку по маркировке');
  if(!window.confirm(batchConsent(items.map(x=>x.candidate),date)))return;
  const {api:plugin}=await runCryptoStep('подключение КриптоПро',getCryptoProVerificationApi,25000);
  await verifyOwnerCertificateChain({plugin,info:cert,expectedInnHash:items[0].ownerHash,onStage:setStage});
  const returns=items.filter(x=>x.candidate.returnGoods);
  const returnBatches=new Map<string,any>();
  for(const id of new Set(returns.map(x=>x.candidate.batchId))){
   const group=returns.filter(x=>x.candidate.batchId===id), garment=!!group[0]?.candidate.garmentDocumentary,n=garment?8:3;
   if(!uuid(id)||group.length!==n||!uuid(group[0].ownerId)||group.some(x=>x.ownerId!==group[0].ownerId||!!x.candidate.garmentDocumentary!==garment))throw Error('Состав возвратного пакета не подтверждён');
   const attests=group.map(({candidate:c,source:s})=>({documentKey:c.documentKey,sellerHash:s.expectedXmlHash,confirmedActualGoods:true,receiptWithoutDiscrepancy:true,operatorAuthorityAccepted:true,noPaymentOrDebt:true,receiptDate:c.receiptDate,...(garment?{noKizOrMarkingMovementClaim:true}:{})}));
   returnBatches.set(id!,{explicitOwnerApproval:true,ownerId:group[0].ownerId,batchId:id,expiresAt:Date.now()+300000,items:attests,...(garment?{caveatVersion:CAVEAT_VERSION,automaticGisForwardingAcknowledged:true,noKizOrMarkingMovementClaim:true}:{})});
  }
  let prepIndex=0;
  const titles=await preflightSelected<Prepared,any>(items,{
   async prepareOne(item){
    const {candidate:c,source:s,proof:r,challenge:k}=item;const returnBatch=c.batchId?returnBatches.get(c.batchId):null;activeKey.current=c.documentKey;setStage('Готовим титул '+(++prepIndex)+' из '+items.length+' · №'+c.number);
    if(date!==msk())throw Error('Истекло время проверки. Уже подтверждённые документы повторять не нужно.');
    const status=await invoke(c,'status');if(archiveOnly(status.status))throw Error('ЭДО уже показывает подпись №'+c.number+', но точный титул ещё не подтверждён. Повторять нельзя.');
    if(signed(status.status)){if(c.returnGoods)throw Error('Состояние возвратного пакета изменилось. Обновите архив.');rememberDone(c.documentKey);return false}
    if(c.returnGoods&&(!returnBatch||status.batchId!==c.batchId||status.ownerId!==returnBatch.ownerId||status.prepareEnabled!==true||status.sendEnabled!==true))throw Error('Возвратный маршрут изменился: №'+c.number);
    if(status.status==='pinned_for_manual_review'){
     // A previous preflight may have pinned this exact source. Recheck the payload below; never prepare it again.
     if(!hex(status.buyerHash)||status.sourceHash!==s.expectedXmlHash||status.eventKnown!==false)throw Error('Сохранённый титул или исходник изменился: №'+c.number);
     setPrepared(prev=>prev.map(x=>x.candidate.documentKey===c.documentKey?{...x,challenge:null}:x));
    }else if(k){
     if(k.expiresAt<=Date.now()||!['review','not_started'].includes(status.status))throw Error('Проверка истекла или статус документа изменился: №'+c.number);
     let p:any;
     if(c.returnGoods){const attestation=returnBatch?.items.find((x:any)=>x.documentKey===c.documentKey);if(!attestation||!returnBatch)throw Error('Приёмка не подтверждена');p=await invoke(c,'prepare',gated(c,{nonce:k.nonce,proof:r,batch:returnBatch,attestation}));}
     else{const review={nonce:k.nonce,explicitOwnerAttestation:true,localCryptoProExactBytesValid:true,localCryptoProChainValid:true,localCryptoProRepresentativeInnMatch:true,operatorPdfHash:s.operatorPdfHash,operatorAuthorityAttestationAccepted:true,sourceDateMismatchAcknowledged:false,sellerHash:r.xmlHash,sellerSignatureHash:r.signatureHash,certThumbprint:r.certThumbprint,authorityConfirmed:true,acceptanceBasis:c.historical?'historical_external_act_verified_erp_period_unavailable':'actual_services_without_discrepancy',acceptanceDate:date};p=await invoke(c,'prepare',{review});}
     if(p.status!=='pinned_for_manual_review')throw Error('Титул не подготовлен: №'+c.number);
     setPrepared(prev=>prev.map(x=>x.candidate.documentKey===c.documentKey?{...x,challenge:null}:x));
    }else if(status.status!=='pinned_for_manual_review')throw Error('Статус изменился: №'+c.number);
    return true;
   },
   async payloadOne(item){
    const {candidate:c,source:s,ownerHash}=item;activeKey.current=c.documentKey;setStage('Сверяем готовый титул №'+c.number);
    const b=await retryBuyerPayload(()=>invoke(c,'buyer_payload',c.returnGoods?gated(c,{confirmed:true,batchId:c.batchId}):{confirmed:true}),{onRetry:()=>setStage('Повторная безопасная сверка титула №'+c.number)});
    if(b.sendEnabled!==true||(c.returnGoods?b.batchId!==c.batchId:b.confirmMode!=='operator_mchd_valid_at_signing')||!hex(b.buyerHash)||b.sellerHash!==s.expectedXmlHash||b.expectedBuyerInnHash!==ownerHash||!Number.isFinite(b.expiresAt)||b.expiresAt<=Date.now()||await hashBytes(decodeBytes(b.xmlBase64,256*1024))!==b.buyerHash)throw Error('Титул покупателя не подтверждён: №'+c.number);
    return b;
   }
  });
  // Every selected unsigned title has now been verified. No native signature before this point.
  await dispatchSelected(titles,{
   async dispatchOne({item,b}){
    const {candidate:c,ownerHash}=item;activeKey.current=c.documentKey;if(b.expiresAt<=Date.now()||date!==msk())throw Error('Титул истёк: №'+c.number);setStage('Подпись владельца · №'+c.number);
    legalStarted.current=true;
    let signature:string;
    try{signature=await runCryptoStep('подпись Рутокеном',()=>signDocumentBytesWithCryptoPro(b.xmlBase64,cert.thumbprint),120000);
    await verifyExactPersonalSignature({plugin,contentBase64:b.xmlBase64,signatureBase64:signature,expectedXmlHash:b.buyerHash,expectedInnHash:ownerHash,expectedThumbprint:cert.thumbprint,onStage:x=>setStage('Ваша УКЭП: '+x+' · №'+c.number)});}catch(e){throw Error('Ваша УКЭП ('+ownerCertificateLabel(cert)+'): '+(e instanceof Error?e.message:cryptoErrorMessage(e,plugin)));}
    setStage('Отправляем №'+c.number);
    try{let result=await invoke(c,'dispatch',c.returnGoods?gated(c,{finalBatchConfirmed:true,batchId:c.batchId,buyerHash:b.buyerHash,sellerHash:b.sellerHash,signature,buyerLocalVerificationAttested:true}):{confirmed:true,confirmMode:b.confirmMode,buyerHash:b.buyerHash,sellerHash:b.sellerHash,signature,buyerLocalVerificationAttested:true});if(!signed(result.status)){result=await invoke(c,'status');if(!signed(result.status)&&!archiveOnly(result.status)&&result.eventKnown)result=await invoke(c,'reconcile')}if(!signed(result.status))throw Error('Статус требует сверки');return result;}
    catch{throw Error('Ответ отправки №'+c.number+' не подтверждён. Повторная отправка запрещена; проверьте статус в карточке. Остальные документы не подписаны.')}
   },
   onConfirmed({item}){rememberDone(item.candidate.documentKey);(window.dispatchEvent(new Event('erp:signature-updated')),window.dispatchEvent(new Event('erp:edo-incoming-updated')));onUpdated?.();}
  });
  setPrepared([]);setCerts([]);setThumb('');setFinished(true);
 }
 async function checkSources(){await work(async()=>{
  setSourceResults([]);const list=actual.slice();if(!list.length)return;setStage('Читаем исходники 0 из '+list.length);
  await diagnoseSources(list,{readSource:c=>invoke(c,'source'),async validate(c,source){
   validateSource(c,source);if(c.returnGoods&&(source.batchId!==c.batchId||source.receiptDate!==c.receiptDate||source.sourceFormat!=='cades-bes'))throw Error('Возвратный пакет не подтверждён');
   if(await hashBytes(decodeBytes(source.contentBase64,2*1024*1024))!==source.expectedXmlHash||await hashBytes(decodeBytes(source.signatureBase64,256*1024))!==source.expectedSignatureHash)throw Error('Хэш исходника или ЭП не совпал');
  },onProgress(row,n,total){setSourceResults(prev=>[...prev,row]);setStage('Читаем исходники '+n+' из '+total);}});
 })}
 async function verify(){if(!CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE)return;await work(async()=>{
  setPrepared([]);setCerts([]);setThumb('');setVerifiedKeys([]);const list=actual.slice();if(!list.length)return;if(list.some(c=>c.garmentDocumentary)&&!caveatAccepted)throw Error('Подтвердите оговорку по маркировке');const {api:plugin}=await runCryptoStep('подключение КриптоПро',getCryptoProVerificationApi,25000);let items:Prepared[]=[];
  // Verify the owner's exact eligible certificate chain before reading every seller archive.
  activeKey.current=null;setStage('Ищем ваш личный сертификат');
  const firstStatus=await invoke(list[0],'status'),ownerHash=firstStatus.expectedBuyerInnHash;if(!hex(ownerHash))throw Error('Сертификат владельца не подтверждён');
  const all=await runCryptoStep('чтение сертификатов',getCryptoProCertificates,30000),eligible:CryptoProCertificateInfo[]=[],problems:string[]=[];
  for(const cert of all)if(cert.hasPrivateKey&&Date.parse(cert.validFrom)<=Date.now()&&Date.parse(cert.validTo)>Date.now()&&await personalInnHash(cert.subjectName)===ownerHash){try{await verifyOwnerCertificateChain({plugin,info:cert,expectedInnHash:ownerHash,onStage:setStage});eligible.push(cert)}catch(e){problems.push(e instanceof Error?e.message:cryptoErrorMessage(e,plugin));}}
  if(!eligible.length)throw Error(problems[0]||'Не найден действующий сертификат владельца с закрытым ключом.');
  for(const c of list){activeKey.current=c.documentKey;setStage('Проверяем оригинал №'+c.number);const status=c===list[0]?firstStatus:await invoke(c,'status');if(status.expectedBuyerInnHash!==ownerHash)throw Error('Сертификат владельца не совпал');if(archiveOnly(status.status))throw Error('ЭДО уже показывает подпись №'+c.number+', но точный титул ещё не подтверждён. Повторять нельзя.');if(signed(status.status)){rememberDone(c.documentKey);continue}if(!['not_started','review','pinned_for_manual_review'].includes(status.status)||!hex(status.expectedBuyerInnHash)||((c.historical||c.returnGoods)&&(status.prepareEnabled!==true||status.sendEnabled!==true)))throw Error('Сначала уточните статус №'+c.number);
   const source=await invoke(c,'source');validateSource(c,source);if(c.returnGoods&&(!uuid(status.ownerId)||status.batchId!==c.batchId||source.batchId!==c.batchId||source.receiptDate!==c.receiptDate||source.sourceFormat!=='cades-bes'))throw Error('Возвратный пакет не подтверждён: №'+c.number);const k=status.status==='pinned_for_manual_review'?null:await invoke(c,'begin_review',gated(c));
   const checked=k||source;validateSource(c,checked);if(k&&(!uuid(k.nonce)||k.expiresAt<=Date.now()||k.expectedXmlHash!==source.expectedXmlHash||k.expectedSignatureHash!==source.expectedSignatureHash||k.operatorPdfHash!==source.operatorPdfHash||k.expectedRepresentativeInnHash!==source.expectedRepresentativeInnHash||k.expectedCertificateThumbprint!==source.expectedCertificateThumbprint||(c.returnGoods&&(k.batchId!==c.batchId||k.receiptDate!==c.receiptDate))))throw Error('Повторная сверка не совпала: №'+c.number);
   let proof:Proof;try{proof=await verifyExactPersonalSignature({plugin,contentBase64:checked.contentBase64,signatureBase64:checked.signatureBase64,expectedXmlHash:checked.expectedXmlHash,expectedSignatureHash:checked.expectedSignatureHash,expectedInnHash:checked.expectedRepresentativeInnHash,expectedThumbprint:checked.expectedCertificateThumbprint,sourceFormat:'cades-bes',onStage:x=>setStage('УКЭП продавца: '+x+' · №'+c.number)});}catch(e){throw Error('УКЭП продавца: '+(e instanceof Error?e.message:cryptoErrorMessage(e,plugin)));}
   items.push({candidate:c,source,proof,challenge:k,ownerHash:status.expectedBuyerInnHash,ownerId:c.returnGoods?status.ownerId:undefined});setVerifiedKeys(prev=>prev.includes(c.documentKey)?prev:[...prev,c.documentKey]);
  }
  if(!items.length){setFinished(true);return}if(new Set(items.map(x=>x.ownerHash)).size!==1)throw Error('Сертификат владельца не совпал');
  activeKey.current=null;
  setPrepared(items);setCerts(eligible);setThumb('');
  // Distinct user click and explicit confirmation are required for legal signature.
 })}
 const selectedRows=rows.filter(c=>selected.includes(c.documentKey));
 const signedRows=rows.filter(c=>done.includes(c.documentKey));
 const resultTitle=finished?'Подписание завершено':sendStopped?'Подписание остановлено':'Подписание документов';
 return <dialog ref={dialog} className="edo-archive__modal" aria-labelledby="edo-batch-title" onCancel={e=>{e.preventDefault();close()}}><div className="edo-archive__modal-shell">
 <header className="edo-archive__modal-header"><div><h2 id="edo-batch-title">{resultTitle}</h2><small>Проверка оригиналов и отдельное подтверждение вашей УКЭП.</small></div><button onClick={close} type="button" disabled={busy} aria-label="Закрыть подписание">✕</button></header>
 <div className="edo-archive__modal-body">
 {!finished&&!sendStopped&&<div className="edo-archive__review-actions"><button type="button" disabled={busy||!!prepared.length} onClick={()=>{setSelected(rows.filter(c=>!done.includes(c.documentKey)).map(c=>c.documentKey));setVerifiedKeys([]);setSourceResults([])}}>Выбрать все</button><button type="button" disabled={busy||!!prepared.length} onClick={()=>{setSelected([]);setVerifiedKeys([]);setSourceResults([])}}>Снять выбор</button></div>}
 {rows.map(c=>{const sourceResult=sourceResults.find(x=>x.documentKey===c.documentKey);const isDone=done.includes(c.documentKey),isFailed=failedKey===c.documentKey,isVerified=verifiedKeys.includes(c.documentKey),kind=isDone?'signed':isFailed?'error':isVerified?'verified':'pending';
  const label=isDone?'✓ Подписан и подтверждён оператором ЭДО':isFailed?'✕ Ошибка: '+(sendStopped?'проверьте статус в карточке':'повторите проверку'):isVerified?'✓ Оригинал, подпись продавца и цепочка проверены':finished||sendStopped?'Не подписан':'Экономически сверено · нужна проверка УКЭП';
  return <label key={c.documentKey} className={'edo-archive__batch-row edo-archive__batch-row--'+kind}><input type="checkbox" disabled={busy||!!prepared.length||isDone||finished||sendStopped} checked={selected.includes(c.documentKey)||isDone} onChange={()=>{setSelected(p=>normalizeBatchSelection(rows,p.includes(c.documentKey)?p.filter(k=>k!==c.documentKey):[...p,c.documentKey],c.documentKey));setVerifiedKeys([]);setFailedKey(null);setError('');setSourceResults([])}}/><span><b>№ {c.number} · {c.name}</b><small className="edo-archive__batch-status">{label}</small>{sourceResult&&<small role="status" className={'edo-archive__batch-status edo-archive__batch-result--'+(sourceResult.ok?'success':'error')}>{sourceResult.ok?'✓ ':'✕ '}{sourceResult.message}</small>}{c.historical&&<small>Историческая услуга: внешний акт совпал; ERP до мая нет. Текущая задолженность не подтверждена.</small>}{c.returnGoods&&<small>Получение {c.receiptDate} подтверждено. Оценка товара, не долг. Выбирается весь отдельный пакет. {c.garmentDocumentary?'КИЗ не указаны, переход не подтверждён.':''}</small>}</span><strong>{formatMoney(c.amountMinor)}</strong></label>
 })}
 {sourceResults.length>0&&<div role="status" className="edo-archive__batch-result"><b>Исходники: {sourceResults.filter(x=>x.ok).length} из {actual.length} подтверждены</b><small>Ошибки: {sourceResults.filter(x=>!x.ok).length}. Только чтение, УКЭП не выполнялась, документы не подписаны.</small></div>}
 {needsCaveat&&!finished&&!sendStopped&&<div role="alert" className="edo-archive__batch-result edo-archive__batch-result--error"><b>{CAVEAT_TEXT}</b><label><input type="checkbox" disabled={busy||!!prepared.length} checked={caveatAccepted} onChange={e=>{setCaveatAccepted(e.target.checked);setError('')}}/> Понимаю и подтверждаю: только фактическое получение, без подтверждения КИЗ; автоматическая передача в ГИС МТ возможна.</label></div>}
 {signedRows.length>0&&<div role="status" className="edo-archive__batch-result edo-archive__batch-result--success"><b>✓ Подписано и подтверждено: {signedRows.length} из {selectedRows.length||signedRows.length}</b><span>{formatBatchTotals(signedRows)}</span></div>}
 {finished&&<p role="status" className="edo-archive__batch-result edo-archive__batch-result--success">Выбранные документы проверены и подтверждены в ЭДО. Повторная отправка не нужна.</p>}
 {busy&&<p role="status">{stage||'Проверяем…'}</p>}
 {error&&<div role="alert" className="edo-archive__batch-result edo-archive__batch-result--error"><b>{error}</b><small>{sendStopped?'Повторно не подписывайте. Закройте окно, обновите архив и проверьте статус указанного документа. Уже подтверждённые документы повторять нельзя.':prepared.length?'Ни одна новая подпись не началась. После устранения причины можно снова нажать «Подписать и отправить»; сохранённые титулы сверятся заново.':'Ничего нового не подписано. Устраните причину и повторите проверку.'}</small></div>}
 {!!prepared.length&&!busy&&!finished&&!sendStopped&&<><div role="status" className="edo-archive__batch-result edo-archive__batch-result--success"><b>✓ Проверено документов: {prepared.length}</b><small>Доверенность подтверждена оператором на дату подписи. Независимая проверка реестра ФНС не выполнена. Подпись пока не выполнялась.</small></div><label>Сертификат УКЭП<select value={thumb} onChange={e=>setThumb(e.target.value)}><option value="">Выберите сертификат</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName} · {ownerCertificateLabel(c)}</option>)}</select></label><button type="button" onClick={cancelPreparation}>Отменить подготовку</button></>}
 </div><footer className="edo-archive__modal-footer"><b>{finished||sendStopped?signedRows.length+' подтверждено · '+formatBatchTotals(signedRows):actual.length+' док. · '+formatBatchTotals(actual)}</b>
 {!finished&&!sendStopped&&!prepared.length&&<button type="button" disabled={busy||!actual.length} onClick={()=>void checkSources()}>Проверить исходники</button>}
 {finished||sendStopped?<button type="button" className="edo-archive__primary" disabled={busy} onClick={close}>Закрыть</button>:prepared.length?<button type="button" className="edo-archive__primary" disabled={busy||!thumb||(needsCaveat&&!caveatAccepted)} onClick={()=>void work(async()=>{const c=certs.find(x=>x.thumbprint===thumb);if(c)await finish(prepared,c)},true)}>Подписать и отправить {prepared.length}</button>:<button type="button" className="edo-archive__primary" disabled={busy||!actual.length||(needsCaveat&&!caveatAccepted)} onClick={()=>void verify()}>Проверить выбранные</button>}
 </footer></div></dialog>
}
