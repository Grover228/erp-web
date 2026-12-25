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
 const dialog=useRef<HTMLDialogElement|null>(null),lock=useRef(false);
 const [selected,setSelected]=useState<string[]>(initialSelected),[busy,setBusy]=useState(false),[stage,setStage]=useState(''),[error,setError]=useState(''),[done,setDone]=useState<string[]>([]),[prepared,setPrepared]=useState<Prepared[]>([]),[certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState('');
 useEffect(()=>{dialog.current?.showModal()},[]);
 const actual=candidates.filter(c=>selected.includes(c.documentKey)&&!done.includes(c.documentKey));
 const close=()=>{if(!lock.current)onClose()};
 async function work(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await fn()}catch(e){setError(e instanceof Error?e.message:cryptoErrorMessage(e,window.cadesplugin))}finally{lock.current=false;setBusy(false);setStage('')}}
 async function finish(items:Prepared[],cert:CryptoProCertificateInfo){
  const date=msk();if(!items.length||items.some(x=>x.challenge&&x.challenge.expiresAt<=Date.now()))throw Error('Время проверки истекло, проверьте документы заново.');
  if(!window.confirm(batchConsent(items.map(x=>x.candidate),date))){setPrepared([]);setCerts([]);setThumb('');return}
  const {api:plugin}=await runCryptoStep('подключение КриптоПро',getCryptoProVerificationApi,25000);
  const titles:Array<{item:Prepared;b:any}>=[];
  for(let i=0;i<items.length;i++){
   const {candidate:c,source:s,proof:r,challenge:k,ownerHash}=items[i];setStage('Готовим титул '+(i+1)+' из '+items.length+' · №'+c.number);
   if(date!==msk()||(k&&k.expiresAt<=Date.now()))throw Error('Истекло время проверки. Уже подтверждённые документы повторять не нужно.');
   const status=await invoke(c,'status');if(archiveOnly(status.status))throw Error('ЭДО уже показывает подпись №'+c.number+', но точный титул ещё не подтверждён. Повторять нельзя.');if(signed(status.status)){setDone(prev=>[...prev,c.documentKey]);continue}
   if(k){if(!['review','not_started'].includes(status.status))throw Error('Статус документа изменился: №'+c.number);
    const review={nonce:k.nonce,explicitOwnerAttestation:true,localCryptoProExactBytesValid:true,localCryptoProChainValid:true,localCryptoProRepresentativeInnMatch:true,operatorPdfHash:s.operatorPdfHash,operatorAuthorityAttestationAccepted:true,sourceDateMismatchAcknowledged:false,sellerHash:r.xmlHash,sellerSignatureHash:r.signatureHash,certThumbprint:r.certThumbprint,authorityConfirmed:true,acceptanceBasis:'actual_services_without_discrepancy',acceptanceDate:date};
    const p=await invoke(c,'prepare',{review});if(p.status!=='pinned_for_manual_review')throw Error('Титул не подготовлен: №'+c.number);
   }else if(status.status!=='pinned_for_manual_review')throw Error('Статус изменился: №'+c.number);
   const b=await invoke(c,'buyer_payload',{confirmed:true});
   if(b.sendEnabled!==true||b.confirmMode!=='operator_mchd_valid_at_signing'||!hex(b.buyerHash)||b.sellerHash!==s.expectedXmlHash||b.expectedBuyerInnHash!==ownerHash||!Number.isFinite(b.expiresAt)||b.expiresAt<=Date.now()||await hashBytes(decodeBytes(b.xmlBase64,256*1024))!==b.buyerHash)throw Error('Титул покупателя не подтверждён: №'+c.number);
   titles.push({item:items[i],b});
  }
  // No native legal signature starts until all selected titles are generated and checked.
  for(const {item,b} of titles){const {candidate:c,source:s,ownerHash}=item;if(b.expiresAt<=Date.now()||date!==msk())throw Error('Титул истёк: №'+c.number);setStage('Подпись владельца · №'+c.number);const signature=await runCryptoStep('подпись Рутокеном',()=>signDocumentBytesWithCryptoPro(b.xmlBase64,cert.thumbprint),120000);
   await verifyExactPersonalSignature({plugin,contentBase64:b.xmlBase64,signatureBase64:signature,expectedXmlHash:b.buyerHash,expectedInnHash:ownerHash,expectedThumbprint:cert.thumbprint,onStage:x=>setStage(x+' · №'+c.number)});
   setStage('Отправляем №'+c.number);let result;
   try{result=await invoke(c,'dispatch',{confirmed:true,confirmMode:b.confirmMode,buyerHash:b.buyerHash,sellerHash:b.sellerHash,signature,buyerLocalVerificationAttested:true});if(!signed(result.status)){result=await invoke(c,'status');if(!signed(result.status)&&!archiveOnly(result.status)&&result.eventKnown)result=await invoke(c,'reconcile')}}
   catch{throw Error('Ответ отправки №'+c.number+' не подтверждён. Не подписывайте повторно; проверьте статус в карточке.')}
   if(!signed(result.status))throw Error('Статус №'+c.number+' требует сверки. Повторная отправка запрещена. Остальные документы не подписаны.');
   setDone(prev=>[...prev,c.documentKey]);window.dispatchEvent(new Event('erp:signature-updated'));onUpdated?.();
  }
  setPrepared([]);setCerts([]);setThumb('');setSelected([]);
 }
 async function verify(){await work(async()=>{
  setPrepared([]);setCerts([]);setThumb('');const list=actual.slice();if(!list.length)return;const {api:plugin}=await runCryptoStep('подключение КриптоПро',getCryptoProVerificationApi,25000);let items:Prepared[]=[];
  for(const c of list){setStage('Проверяем оригинал №'+c.number);const status=await invoke(c,'status');if(archiveOnly(status.status))throw Error('ЭДО уже показывает подпись №'+c.number+', но точный титул ещё не подтверждён. Повторять нельзя.');if(signed(status.status)){setDone(prev=>[...prev,c.documentKey]);continue}if(!['not_started','review','pinned_for_manual_review'].includes(status.status)||!hex(status.expectedBuyerInnHash))throw Error('Сначала уточните статус №'+c.number);
   const source=await invoke(c,'source');validateSource(c,source);const k=status.status==='pinned_for_manual_review'?null:await invoke(c,'begin_review');
   const checked=k||source;validateSource(c,checked);if(k&&(!uuid(k.nonce)||k.expiresAt<=Date.now()||k.expectedXmlHash!==source.expectedXmlHash||k.expectedSignatureHash!==source.expectedSignatureHash||k.operatorPdfHash!==source.operatorPdfHash||k.expectedRepresentativeInnHash!==source.expectedRepresentativeInnHash||k.expectedCertificateThumbprint!==source.expectedCertificateThumbprint))throw Error('Повторная сверка не совпала: №'+c.number);
   const proof=await verifyExactPersonalSignature({plugin,contentBase64:checked.contentBase64,signatureBase64:checked.signatureBase64,expectedXmlHash:checked.expectedXmlHash,expectedSignatureHash:checked.expectedSignatureHash,expectedInnHash:checked.expectedRepresentativeInnHash,expectedThumbprint:checked.expectedCertificateThumbprint,sourceFormat:'cades-bes',onStage:x=>setStage(x+' · №'+c.number)});
   items.push({candidate:c,source,proof,challenge:k,ownerHash:status.expectedBuyerInnHash});
  }
  if(!items.length)return;if(new Set(items.map(x=>x.ownerHash)).size!==1)throw Error('Сертификат владельца не совпал');
  setStage('Ищем сертификат владельца');const all=await runCryptoStep('чтение сертификатов',getCryptoProCertificates,30000),eligible:CryptoProCertificateInfo[]=[];
  for(const c of all)if(c.hasPrivateKey&&Date.parse(c.validFrom)<=Date.now()&&Date.parse(c.validTo)>Date.now()&&await personalInnHash(c.subjectName)===items[0].ownerHash)eligible.push(c);
  if(!eligible.length)throw Error('Не найден действующий сертификат владельца с закрытым ключом.');
  if(eligible.length===1){await finish(items,eligible[0]);return}
  setPrepared(items);setCerts(eligible);
 })}
 return <dialog ref={dialog} className="edo-archive__modal" aria-labelledby="edo-batch-title" onCancel={e=>{e.preventDefault();close()}}><div className="edo-archive__modal-shell"><header className="edo-archive__modal-header"><div><h2 id="edo-batch-title">Подписание документов</h2><small>Только сверенные оригиналы. Подписываете вы своим Рутокеном.</small></div><button onClick={close} type="button" disabled={busy} aria-label="Закрыть подписание">✕</button></header><div className="edo-archive__modal-body"><div className="edo-archive__review-actions"><button type="button" disabled={busy||!!prepared.length} onClick={()=>setSelected(candidates.filter(c=>!done.includes(c.documentKey)).map(c=>c.documentKey))}>Выбрать все</button><button type="button" disabled={busy||!!prepared.length} onClick={()=>setSelected([])}>Снять выбор</button></div>
 {candidates.map(c=><label key={c.documentKey} className="edo-archive__batch-row"><input type="checkbox" disabled={busy||!!prepared.length||done.includes(c.documentKey)} checked={selected.includes(c.documentKey)} onChange={()=>setSelected(p=>p.includes(c.documentKey)?p.filter(k=>k!==c.documentKey):[...p,c.documentKey])}/><span><b>№ {c.number} · {c.name}</b><small>{done.includes(c.documentKey)?"Подписан в ЭДО":"Сверено, проверим УКЭП перед отправкой"}</small></span><strong>{formatMoney(c.amountMinor)}</strong></label>)}
 {done.length>0&&<p role="status">Документов подтверждено: {done.length}</p>}
 {busy&&<p role="status">{stage||'Проверяем…'}</p>}{error&&<p role="alert" className="edo-archive__warn">{error}</p>}
 {!!prepared.length&&!busy&&<><label>Сертификат УКЭП<select value={thumb} onChange={e=>setThumb(e.target.value)}><option value="">Выберите сертификат</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName}</option>)}</select></label><button disabled={!thumb} onClick={()=>void work(async()=>{const c=certs.find(x=>x.thumbprint===thumb);if(c)await finish(prepared,c)})}>Подписать выбранным сертификатом</button><button type="button" onClick={()=>{setPrepared([]);setCerts([]);setThumb('')}}>Отменить подготовку</button></>}
 </div><footer className="edo-archive__modal-footer"><b>{actual.length} док. · {formatMoney(actual.reduce((sum,c)=>sum+c.amountMinor,0))}</b><button type="button" className="edo-archive__primary" disabled={busy||!actual.length||!!prepared.length} onClick={()=>void verify()}>Проверить и подписать выбранные</button></footer></div></dialog>
}
