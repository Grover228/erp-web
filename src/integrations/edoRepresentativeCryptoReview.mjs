import {extractPlainSellerCertificate} from './edoPlainCms.mjs';
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export function personalInn(subject){if(typeof subject!=='string'||subject.length>4096)return null;const hits=[...subject.matchAll(/(?:^|[,;])\s*(?:ИНН|INN|OID\.1\.2\.643\.3\.131\.1\.1|1\.2\.643\.3\.131\.1\.1)\s*=\s*"?(\d{12})"?(?=\s*(?:[,;]|$))/giu)].map(x=>x[1]);return new Set(hits).size===1?hits[0]:null;}
export async function hashBytes(bytes){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('')}
export const personalInnHash=async(subject)=>{const inn=personalInn(subject);return inn?hashBytes(new TextEncoder().encode(inn)):null;};
export function decodeBytes(s,max){if(typeof s!=='string'||s.length%4||s.length>Math.ceil(max*4/3)+4||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))throw Error('Неверный формат бинарных данных');const b=Uint8Array.from(atob(s),x=>x.charCodeAt(0));if(!b.length||b.length>max)throw Error('Недопустимый размер данных');return b;}
export function cryptoErrorMessage(cause,plugin){
 let native;try{native=plugin?.getLastError?.(cause)}catch{}
 const fields=[native,cause?.message,cause?.description,cause?.error,cause];
 const detail=fields.find(x=>typeof x==='string'&&x.trim()&&x!=='[object Object]');
 const numeric=typeof cause==='number'?cause:cause?.number??cause?.code??cause?.hresult;
 const code=Number.isInteger(numeric)?'0x'+(numeric>>>0).toString(16).toUpperCase().padStart(8,'0'):typeof numeric==='string'?numeric.slice(0,80):'';
 return [detail||'КриптоПро вернул неизвестную ошибку',code&&(!detail||!detail.toUpperCase().includes(code.toUpperCase()))?code:''].filter(Boolean).join(' · ').replace(/[\r\n]+/g,' ').slice(0,400);
}
export async function runCryptoStep(label,task,timeoutMs=25000,plugin=globalThis.window?.cadesplugin){
 let timer;try{return await Promise.race([Promise.resolve().then(task),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("КриптоПро не ответил: "+label)),timeoutMs)})])}catch(cause){if(cause instanceof Error&&cause.message.startsWith('КриптоПро не ответил:'))throw cause;throw Error('КриптоПро: '+label+' — '+cryptoErrorMessage(cause,plugin));}finally{clearTimeout(timer)}
}
export async function verifyExactPersonalSignature({plugin,contentBase64,signatureBase64,expectedXmlHash,expectedSignatureHash,expectedInnHash,expectedThumbprint,sourceFormat='cades-bes',onStage=()=>{}}){
 const xml=decodeBytes(contentBase64,2*1024*1024),sig=decodeBytes(signatureBase64,256*1024),xmlHash=await hashBytes(xml),signatureHash=await hashBytes(sig);if(!hex(expectedXmlHash)||xmlHash!==expectedXmlHash||(expectedSignatureHash!==undefined&&(!hex(expectedSignatureHash)||signatureHash!==expectedSignatureHash))||!hex(expectedInnHash)||!(/^[a-f0-9]{40}$/i.test(expectedThumbprint))||!plugin?.CreateObjectAsync)throw Error('Оригинал, сертификат или хэш подписи не подтверждены');
 // The incoming operator original is a plain CMS, not CAdES-BES; require the exact pinned hash plus structural proof. The buyer's new signature MUST remain CAdES-BES.
 const plain=sourceFormat==='pkcs7-seller';if(!plain&&sourceFormat!=='cades-bes')throw Error('Неизвестный формат подписи');
 if(plain&&!hex(expectedSignatureHash))throw Error('PKCS#7 допускается только для проверенного оригинала с закреплённым хэшем');
 const certBase64=plain?extractPlainSellerCertificate(sig):null;
 const signatureType=plain?0xffff:plugin.CADESCOM_CADES_BES;
 onStage('Проверяем исходную ЭП…');const sd=await runCryptoStep('создание объекта проверки',()=>plugin.CreateObjectAsync('CAdESCOM.CadesSignedData'));await runCryptoStep('установка формата подписи',()=>sd.propset_ContentEncoding(plugin.CADESCOM_BASE64_TO_BINARY));await runCryptoStep('чтение оригинала',()=>sd.propset_Content(contentBase64));await runCryptoStep('проверка точной откреплённой подписи',()=>sd.VerifyCades(signatureBase64,signatureType,true),40000);
 onStage('Проверяем сертификат подписанта…');let cert;
 // VerifyCades with PKCS7_TYPE verifies the exact detached data. A single certificate was matched to the signer issuer+serial from the exact CMS above; check it in a temporary COM object rather than requiring a CAdES-specific status on a plain PKCS#7 message.
 if(plain){cert=await runCryptoStep('импорт вложенного сертификата без установки',async()=>{const c=await plugin.CreateObjectAsync('CAdESCOM.Certificate');await c.Import(certBase64);return c;});}
 else{const [c,verified]=await runCryptoStep('сведения о подписанте',async()=>{const signers=await sd.Signers;if(Number(await signers.Count)!==1)throw Error('Неоднозначное число подписантов');const signer=await signers.Item(1);const status=await signer.SignatureStatus;return [await signer.Certificate,await status.IsValid]});if(verified!==true)throw Error('Подпись не подтверждена');cert=c;}
 onStage('Проверяем доверенную цепочку…');const chainOk=await runCryptoStep('цепочка сертификата',async()=>{const chain=await cert.IsValid();return await chain.Result},40000);if(chainOk!==true)throw Error('КриптоПро не подтвердил доверенную цепочку сертификата');const [thumb,innHash]=await runCryptoStep('личность подписанта',async()=>[String(await cert.Thumbprint||'').replace(/\s+/g,'').toLowerCase(),await personalInnHash(await cert.SubjectName)]);if(thumb!==expectedThumbprint.toLowerCase()||innHash!==expectedInnHash)throw Error('Подписант не совпал');return {localOwnerReview:true,cryptographicBytesMatch:true,chainValidatedLocally:true,personalInnMatch:true,xmlHash,signatureHash,certThumbprint:thumb,serverTrustConfirmed:false};
}

// Read-only preflight. CryptoPro's Certificate.IsValid().Result checks the chain using its configured defaults.
 // It is not a substitute for VerifyCades on the eventual exact buyer signature.
export function ownerCertificateLabel(info){
 const dn=typeof info?.issuerName==='string'?info.issuerName:'';
 const name=dn.match(/(?:^|[,;])\s*(?:CN|O)\s*=\s*(?:"([^"]+)"|([^,;]+))/i);
 const issuer=(name?.[1]||name?.[2]||dn||'УЦ не указан').replace(/[\r\n]+/g,' ').trim().slice(0,160);
 const date=typeof info?.validFrom==='string'&&/^\d{4}-\d{2}-\d{2}/.test(info.validFrom)?info.validFrom.slice(0,10):'дата не указана';
 return issuer+' · выдан '+date;
}
export async function verifyOwnerCertificateChain({plugin,info,expectedInnHash,now=Date.now(),onStage=()=>{}}){
 const thumb=String(info?.thumbprint||'').replace(/\s+/g,'').toUpperCase();
 if(!plugin?.CreateObjectAsync||!hex(expectedInnHash)||!(/^[a-f0-9]{40}$/i.test(thumb))||info.hasPrivateKey!==true||!Number.isFinite(Date.parse(info.validFrom))||Date.parse(info.validFrom)>now||!(Date.parse(info.validTo)>now)||await personalInnHash(info.subjectName)!==expectedInnHash)throw Error('Личный сертификат не соответствует владельцу или сроку действия');
 let store;
 try{
  onStage('Проверяем цепочку вашего сертификата');
  store=await runCryptoStep('открытие хранилища сертификатов',()=>plugin.CreateObjectAsync('CAdESCOM.Store'));
  await runCryptoStep('чтение личного хранилища',()=>store.Open(plugin.CAPICOM_CURRENT_USER_STORE,plugin.CAPICOM_MY_STORE,plugin.CAPICOM_STORE_OPEN_MAXIMUM_ALLOWED));
  const cert=await runCryptoStep('поиск выбранного сертификата',async()=>{const all=await store.Certificates;const found=await all.Find(plugin.CAPICOM_CERTIFICATE_FIND_SHA1_HASH,thumb);if(Number(await found.Count)!==1)throw Error('Сертификат не найден однозначно');return found.Item(1)});
  const [actualThumb,actualInn,hasKey,validFrom,validTo]=await runCryptoStep('личность и срок вашего сертификата',async()=>[String(await cert.Thumbprint||'').replace(/\s+/g,'').toUpperCase(),await personalInnHash(await cert.SubjectName),await cert.HasPrivateKey(),new Date(await cert.ValidFromDate).getTime(),new Date(await cert.ValidToDate).getTime()]);
  if(actualThumb!==thumb||actualInn!==expectedInnHash||hasKey!==true||!Number.isFinite(validFrom)||validFrom>now||!(validTo>now))throw Error('Выбранный личный сертификат изменился или истёк');
  const ok=await runCryptoStep('доверенная цепочка вашего сертификата',async()=>{const status=await cert.IsValid();return await status.Result},40000);
  if(ok!==true)throw Error('КриптоПро не подтвердил цепочку вашего сертификата. Проверьте актуальные списки отзыва УЦ.');
  return true;
 }catch(e){throw Error('Ваш сертификат ('+ownerCertificateLabel(info)+'): '+(e instanceof Error?e.message:cryptoErrorMessage(e,plugin)))}
 finally{if(store)try{await store.Close()}catch{}}
}
