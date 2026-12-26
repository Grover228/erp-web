import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {getCryptoProCertificates,getCryptoProVerificationApi,signDocumentBytesWithCryptoPro} from '../integrations/cryptoproTest';
import type {CryptoProCertificateInfo} from '../integrations/cryptopro';
import {verifyExactPersonalSignature,personalInnHash,decodeBytes,hashBytes,runCryptoStep,cryptoErrorMessage} from '../integrations/edoRepresentativeCryptoReview.mjs';
import {edoInvokeErrorMessage} from './edoInvokeError.mjs';
import {batchConsent,formatMoney,type SigningCandidate} from './edoSigningProfiles.mjs';
import './edo-archive.css';
type Proof=Awaited<ReturnType<typeof verifyExactPersonalSignature>>;
type Prepared={candidate:SigningCandidate;source:any;proof:Proof;challenge:any|null;ownerHash:string};
const hex=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uuid=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
const signed=(s:string)=>['provider_confirmed','provider_confirmed_archive'].includes(s);
const archiveOnly=(s:string)=>s==='provider_signed_archive';
const msk=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
async function invoke(c:SigningCandidate,action:string,extra:Record<string,unknown>={}){
 const {data,error}=await supabase.functions.invoke(c.endpoint,{body:{action,documentKey:c.documentKey,...extra}});
 if(error)throw Error(await edoInvokeErrorMessage(error));if(!data||data.error)throw Error(data?.error||'Ответ ЭДО не подтверждён');return data;
}
function validateSource(c:SigningCandidate,s:any){
 if(s?.documentKey!==c.documentKey||s.number!==c.number||s.localOnly!==true||s.serverSellerSignatureVerified!==false||!hex(s.expectedXmlHash)||!hex(s.expectedSignatureHash)||!hex(s.expectedRepresentativeInnHash)||!hex(s.operatorPdfHash)||!(/^[a-f0-9]{40}$/i.test(s.expectedCertificateThumbprint||''))||s.operatorAttestedValidAtSignature!==true||s.independentRegistryVerified!==false||s.authorityMode!=='operator_mchd_valid_at_signing'||s.sourceDateMismatchAcknowledgmentRequired!==false||!/^ON_NSCHFDOPPR_[A-Za-z0-9_.-]+\.xml$/i.test(s.sellerFilename))throw Error('Документ № '+c.number+': исходные данные не подтверждены');
}
export default function EdoBatchSigning({candidates,onClose,onUpdated,initialSelected=[]}:{candidates:SigningCandidate[];onClose:()=>void;onUpdated?:()=>void;initialSelected?:string[]}){
 const dialog=useRef<HTMLDialogElement|null>(null),lock=useRef(false),activeKey=useRef<string|null>(null);
 // Freeze the original list for this modal session. Live archive refresh may remove signed rows.
 const [rows]=useState(()=>candidates.map(c=>({...c})));
 const [selected,setSelected]=useState<string[]>(()=>initialSelected.filter(k=>rows.some(c=>c.documentKey===k))),[busy,setBusy]=useState(false),[stage,setStage]=useState(''),[error,setError]=useState(''),[done,setDone]=useState<string[]>([]),[prepared,setPrepared]=useState<Prepared[]>([]),[certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState(''),[failedKey,setFailedKey]=useState<string|null>(null),[verifiedKeys,setVerifiedKeys]=useState<string[]>([]),[finished,setFinished]=useState(false),[sendStopped,setSendStopped]=useState(false);
 useEffect(()=>{dialog.current?.showModal()},[]);
 const actual=rows.filter(c=>selected.includes(c.documentKey)&&!done.includes(c.documentKey));
 const close=()=>{if(!lock.current)onClose()};
 const rememberDone=(key:string)=>setDone(prev=>prev.includes(key)?prev:[...prev,key]);
 const cancelPreparation=()=>{setPrepared([]);setCerts([]);setThumb('');setVerifiedKeys([]);setFailedKey(null);setError('')};
 async function work(fn:()=>Promise<void>,sending=false){if(lock.current)return;lock.current=true;setBusy(true);setError('');setFailedKey(null);activeKey.current=null;try{await fn()}catch(e){setError(e instanceof Error?e.message:cryptoErrorMessage(e,window.cadesplugin));setFailedKey(activeKey.current);if(sending)setSendStopped(true)}finally{activeKey.current=null;lock.current=false;setBusy(false);setStage('')}}
 async function finish(items:Prepared[],cert:CryptoProCertificateInfo){
  const date=msk();if(!items.length||items.some(x=>x.challenge&&x.challenge.expiresAt<=Date.now()))throw Error('Время проверки истекло, проверьте документы заново.');
  if(!window.confirm(batchConsent(items.map(x=>x.candidate),date)))return;
  const {api:plugin}=await runCryptoStep('подключение КриптоПро',getCryptoProVerificationApi,25000);
  const titles:Array<{item:Prepared;b:any}>=[];
  for(let i=0;i<items.length;i++){
   const {candidate:c,source:s,proof:r,challenge:k,ownerHash}=items[i];activeKey.current=c.documentKey;setStage('Готовим титул '+(i+1)+' из '+items.length+' · №'+c.number);
   if(date!==msk()||(k&&k.expiresAt<=Date.now()))throw Error('Истекло время проверки. Уже подтверждённые документы повторять не нужно.');
   const status=await invoke(c,'status');if(archiveOnly(status.status))throw Error('ЭДО уже показывает подпись №'+c.number+', но точный титул ещё не подтверждён. Повторять нельзя.');if(signed(status.status)){rememberDone(c.documentKey);continue}
   if(k){if(!['review','not_started'].includes(status.status))throw Error('Статус документа изменился: №'+c.number);
    const review={nonce:k.nonce,explicitOwnerAttestation:true,localCryptoProExactBytesValid:true,localCryptoProChainValid:true,localCryptoProRepresentativeInnMatch:true,operatorPdfHash:s.operatorPdfHash,operatorAuthorityAttestationAccepted:true,sourceDateMismatchAcknowledged:false,sellerHash:r.xmlHash,sellerSignatureHash:r.signatureHash,certThumbprint:r.certThumbprint,authorityConfirmed:true,acceptanceBasis:c.historical?'historical_external_act_verified_erp_period_unavailable':'actual_services_without_discrepancy',acceptanceDate:date};
    const p=await invoke(c,'prepare',{review});if(p.status!=='pinned_for_manual_review')throw Error('Титул не подготовлен: №'+c.number);
   }else if(status.status!=='pinned_for_manual_review')throw Error('Статус изменился: №'+c.number);
   const b=await invoke(c,'buyer_payload',{confirmed:true});
   if(b.sendEnabled!==true||b.confirmMode!=='operator_mchd_valid_at_signing'||!hex(b.buyerHash)||b.sellerHash!==s.expectedXmlHash||b.expectedBuyerInnHash!==ownerHash||!Number.isFinite(b.expiresAt)||b.expiresAt<=Date.now()||await hashBytes(decodeBytes(b.xmlBase64,256*1024))!==b.buyerHash)throw Error('Титул покупателя не подтверждён: №'+c.number);
   titles.push({item:items[i],b});
  }
  // No native legal signature starts until all selected titles are generated and checked.
  for(const {item,b} of titles){const {candidate:c,source:s,ownerHash}=item;activeKey.current=c.documentKey;if(b.expiresAt<=Date.now()||date!==msk())throw Error('Титул истёк: №'+c.number);setStage('Подпись владельца · №'+c.number);const signature=await runCryptoStep('подпись Рутокеном',()=>signDocumentBytesWithCryptoPro(b.xmlBase64,cert.thumbprint),120000);
   await verifyExactPersonalSignature({plugin,contentBase64:b.xmlBase64,signatureBase64:signature,expectedXmlHash:b.buyerHash,expectedInnHash:ownerHash,expectedThumbprint:cert.thumbprint,onStage:x=>setStage(x+' · №'+c.number)});
   setStage('Отправляем №'+c.number);let result;
   try{result=await invoke(c,'dispatch',{confirmed:true,confirmMode:b.confirmMode,buyerHash:b.buyerHash,sellerHash:b.sellerHash,signature,buyerLocalVerificationAttested:true});if(!signed(result.status)){result=await invoke(c,'status');if(!signed(result.status)&&!archiveOnly(result.status)&&result.eventKnown)result=await invoke(c,'reconcile')}}
   catch{throw Error('Ответ отправки №'+c.number+' не подтверждён. Не подписывайте повторно; проверьте статус в карточке.')}
   if(!signed(result.status))throw Error('Статус №'+c.number+' требует сверки. Повторная отправка запрещена. Остальные документы не подписаны.');
   rememberDone(c.documentKey);window.dispatchEvent(new Event('erp:signature-updated'));onUpdated?.();
  }
  setPrepared([]);setCerts([]);setThumb('');setFinished(true);
 }
 async function verify(){await work(async()=>{
  setPrepared([]);setCerts([]);setThumb('');setVerifiedKeys([]);const list=actual.slice();if(!list.length)return;const {api:plugin}=await runCryptoStep('подключение КриптоПро',getCryptoProVerificationApi,25000);let items:Prepared[]=[];
  for(const c of list){activeKey.current=c.documentKey;setStage('Проверяем оригинал №'+c.number);const status=await invoke(c,'status');if(archiveOnly(status.status))throw Error('ЭДО уже показывает подпись №'+c.number+', но точный титул ещё не подтверждён. Повторять нельзя.');if(signed(status.status)){rememberDone(c.documentKey);continue}if(!['not_started','review','pinned_for_manual_review'].includes(status.status)||!hex(status.expectedBuyerInnHash)||(c.historical&&(status.prepareEnabled!==true||status.sendEnabled!==true)))throw Error('Сначала уточните статус №'+c.number);
   const source=await invoke(c,'source');validateSource(c,source);const k=status.status==='pinned_for_manual_review'?null:await invoke(c,'begin_review');
   const checked=k||source;validateSource(c,checked);if(k&&(!uuid(k.nonce)||k.expiresAt<=Date.now()||k.expectedXmlHash!==source.expectedXmlHash||k.expectedSignatureHash!==source.expectedSignatureHash||k.operatorPdfHash!==source.operatorPdfHash||k.expectedRepresentativeInnHash!==source.expectedRepresentativeInnHash||k.expectedCertificateThumbprint!==source.expectedCertificateThumbprint))throw Error('Повторная сверка не совпала: №'+c.number);
   const proof=await verifyExactPersonalSignature({plugin,contentBase64:checked.contentBase64,signatureBase64:checked.signatureBase64,expectedXmlHash:checked.expectedXmlHash,expectedSignatureHash:checked.expectedSignatureHash,expectedInnHash:checked.expectedRepresentativeInnHash,expectedThumbprint:checked.expectedCertificateThumbprint,sourceFormat:'cades-bes',onStage:x=>setStage(x+' · №'+c.number)});
   items.push({candidate:c,source,proof,challenge:k,ownerHash:status.expectedBuyerInnHash});setVerifiedKeys(prev=>prev.includes(c.documentKey)?prev:[...prev,c.documentKey]);
  }
  if(!items.length){setFinished(true);return}if(new Set(items.map(x=>x.ownerHash)).size!==1)throw Error('Сертификат владельца не совпал');
  activeKey.current=null;setStage('Ищем сертификат владельца');const all=await runCryptoStep('чтение сертификатов',getCryptoProCertificates,30000),eligible:CryptoProCertificateInfo[]=[];
  for(const c of all)if(c.hasPrivateKey&&Date.parse(c.validFrom)<=Date.now()&&Date.parse(c.validTo)>Date.now()&&await personalInnHash(c.subjectName)===items[0].ownerHash)eligible.push(c);
  if(!eligible.length)throw Error('Не найден действующий сертификат владельца с закрытым ключом.');
  setPrepared(items);setCerts(eligible);setThumb(eligible.length===1?eligible[0].thumbprint:'');
  // Distinct user click and explicit confirmation are required for legal signature.
 })}
 const selectedRows=rows.filter(c=>selected.includes(c.documentKey));
 const signedRows=rows.filter(c=>done.includes(c.documentKey));
 const resultTitle=finished?'Подписание завершено':sendStopped?'Подписание остановлено':'Подписание документов';
 return <dialog ref={dialog} className="edo-archive__modal" aria-labelledby="edo-batch-title" onCancel={e=>{e.preventDefault();close()}}><div className="edo-archive__modal-shell">
 <header className="edo-archive__modal-header"><div><h2 id="edo-batch-title">{resultTitle}</h2><small>Проверка оригиналов и отдельное подтверждение вашей УКЭП.</small></div><button onClick={close} type="button" disabled={busy} aria-label="Закрыть подписание">✕</button></header>
 <div className="edo-archive__modal-body">
 {!finished&&!sendStopped&&<div className="edo-archive__review-actions"><button type="button" disabled={busy||!!prepared.length} onClick={()=>{setSelected(rows.filter(c=>!done.includes(c.documentKey)).map(c=>c.documentKey));setVerifiedKeys([])}}>Выбрать все</button><button type="button" disabled={busy||!!prepared.length} onClick={()=>{setSelected([]);setVerifiedKeys([])}}>Снять выбор</button></div>}
 {rows.map(c=>{const isDone=done.includes(c.documentKey),isFailed=failedKey===c.documentKey,isVerified=verifiedKeys.includes(c.documentKey),kind=isDone?'signed':isFailed?'error':isVerified?'verified':'pending';
  const label=isDone?'✓ Подписан и подтверждён оператором ЭДО':isFailed?'✕ Ошибка: '+(sendStopped?'проверьте статус в карточке':'повторите проверку'):isVerified?'✓ Оригинал, подпись продавца и цепочка проверены':finished||sendStopped?'Не подписан':'Экономически сверено · нужна проверка УКЭП';
  return <label key={c.documentKey} className={'edo-archive__batch-row edo-archive__batch-row--'+kind}><input type="checkbox" disabled={busy||!!prepared.length||isDone||finished||sendStopped} checked={selected.includes(c.documentKey)||isDone} onChange={()=>{setSelected(p=>p.includes(c.documentKey)?p.filter(k=>k!==c.documentKey):[...p,c.documentKey]);setVerifiedKeys([]);setFailedKey(null);setError('')}}/><span><b>№ {c.number} · {c.name}</b><small className="edo-archive__batch-status">{label}</small>{c.historical&&<small>Историческая услуга: внешний акт совпал; ERP до мая нет. Текущая задолженность не подтверждена.</small>}</span><strong>{formatMoney(c.amountMinor)}</strong></label>
 })}
 {signedRows.length>0&&<div role="status" className="edo-archive__batch-result edo-archive__batch-result--success"><b>✓ Подписано и подтверждено: {signedRows.length} из {selectedRows.length||signedRows.length}</b><span>{formatMoney(signedRows.reduce((sum,c)=>sum+c.amountMinor,0))}</span></div>}
 {finished&&<p role="status" className="edo-archive__batch-result edo-archive__batch-result--success">Выбранные документы проверены и подтверждены в ЭДО. Повторная отправка не нужна.</p>}
 {busy&&<p role="status">{stage||'Проверяем…'}</p>}
 {error&&<div role="alert" className="edo-archive__batch-result edo-archive__batch-result--error"><b>{error}</b><small>{sendStopped?'Повторно не подписывайте. Закройте окно, обновите архив и проверьте статус указанного документа. Уже подтверждённые документы повторять нельзя.':'Ничего нового не подписано. Устраните причину и повторите проверку.'}</small></div>}
 {!!prepared.length&&!busy&&!finished&&!sendStopped&&<><div role="status" className="edo-archive__batch-result edo-archive__batch-result--success"><b>✓ Проверено документов: {prepared.length}</b><small>Доверенность подтверждена оператором на дату подписи. Независимая проверка реестра ФНС не выполнена. Подпись пока не выполнялась.</small></div><label>Сертификат УКЭП<select value={thumb} onChange={e=>setThumb(e.target.value)}><option value="">Выберите сертификат</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName}</option>)}</select></label><button type="button" onClick={cancelPreparation}>Отменить подготовку</button></>}
 </div><footer className="edo-archive__modal-footer"><b>{finished||sendStopped?signedRows.length+' подтверждено · '+formatMoney(signedRows.reduce((sum,c)=>sum+c.amountMinor,0)):actual.length+' док. · '+formatMoney(actual.reduce((sum,c)=>sum+c.amountMinor,0))}</b>
 {finished||sendStopped?<button type="button" className="edo-archive__primary" disabled={busy} onClick={close}>Закрыть</button>:prepared.length?<button type="button" className="edo-archive__primary" disabled={busy||!thumb} onClick={()=>void work(async()=>{const c=certs.find(x=>x.thumbprint===thumb);if(c)await finish(prepared,c)},true)}>Подписать и отправить {prepared.length}</button>:<button type="button" className="edo-archive__primary" disabled={busy||!actual.length} onClick={()=>void verify()}>Проверить выбранные</button>}
 </footer></div></dialog>
}
