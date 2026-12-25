// Local owner review only; never use this browser return value as server authorization.
const B64=/^[A-Za-z0-9+/]+={0,2}$/;
const HEX=/^[a-f0-9]{64}$/;
function bytes(s,max){
 if(typeof s!=="string"||s.length%4!==0||s.length>Math.ceil(max*4/3)+4||!B64.test(s))throw Error("Неверный формат бинарных данных");
 const b=Uint8Array.from(atob(s),c=>c.charCodeAt(0));if(!b.length||b.length>max)throw Error("Недопустимый размер файла");
 return b;
}
async function hash(b){return [...new Uint8Array(await crypto.subtle.digest("SHA-256",b))].map(x=>x.toString(16).padStart(2,"0")).join("")}
function organizationInn(dn){
 if(typeof dn!=="string"||dn.length>4000)return null;
 const matches=[...dn.matchAll(/(?:^|[,;])\s*(?:ИНН\s*ЮЛ|INNLE|OID\.1\.2\.643\.100\.4|1\.2\.643\.100\.4)\s*=\s*"?(\d{10})"?(?=\s*(?:[,;]|$))/giu)].map(x=>x[1]);
 return new Set(matches).size===1?matches[0]:null;
}
export async function verifyExactSellerBytesLocally({plugin,contentBase64,signatureBase64,expectedXmlHash,expectedSignatureHash,expectedSellerInn}){
 const xml=bytes(contentBase64,2*1024*1024),sig=bytes(signatureBase64,256*1024);
 const xmlHash=await hash(xml),signatureHash=await hash(sig);
 if(!HEX.test(expectedXmlHash)||!HEX.test(expectedSignatureHash)||xmlHash!==expectedXmlHash||signatureHash!==expectedSignatureHash)throw Error("Хэши документов отличаются");
 if(!/^\d{10}$/.test(expectedSellerInn)||!plugin?.CreateObjectAsync)throw Error("Не подтверждён КриптоПро или ИНН продавца");
 const signedData=await plugin.CreateObjectAsync("CAdESCOM.CadesSignedData");
 // IMPORTANT: caller-provided base64 contains exact archived bytes, no text decode/re-encode.
 await signedData.propset_ContentEncoding(plugin.CADESCOM_BASE64_TO_BINARY);
 await signedData.propset_Content(contentBase64);
 await signedData.VerifyCades(signatureBase64,plugin.CADESCOM_CADES_BES,true);
 const signers=await signedData.Signers;
 if(Number(await signers.Count)!==1)throw Error("Неоднозначное число подписантов");
 const signer=await signers.Item(1),signatureStatus=await signer.SignatureStatus;
 if(await signatureStatus.IsValid!==true)throw Error("Статус подписи не подтверждён");
 const cert=await signer.Certificate,chain=await cert.IsValid();
 if(await chain.Result!==true)throw Error("Цепочка сертификата не подтверждена");
 const inn=organizationInn(await cert.SubjectName);
 if(inn!==expectedSellerInn)throw Error("Сертификат не подтверждает требуемого продавца");
 // Never expose subjectName, certificate bytes, personal name, private key, or raw CMS.
 const certThumbprint=String(await cert.Thumbprint||"").toLowerCase();
 if(!/^[0-9a-f]{40,64}$/.test(certThumbprint))throw Error("Отпечаток сертификата не подтверждён");
 return {localOwnerReview:true,cryptographicBytesMatch:true,chainValidatedLocally:true,organizationInnMatch:true,xmlHash,signatureHash,certThumbprint,serverTrustConfirmed:false,legalReady:false};
}
