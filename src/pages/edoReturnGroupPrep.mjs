// Current-title prep-only workflow. No signature or dispatch; no raw document bytes retained.
import {groupInspectRequest} from './edoReturnGroupInspect.mjs';
const VERSION='current-return-group-v1';
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s);
export const RETURN_GROUP_PREPARATION_AVAILABLE=true;
const must=(v,message='Подтверждённый состав группы изменился. Подготовка остановлена.')=>{if(!v)throw Error(message);};
export const moscowDay=(now=Date.now())=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
function exactKeys(rows,group){return Array.isArray(rows)&&rows.length===group.count&&new Set(rows.map(x=>x?.documentKey)).size===group.count&&rows.every(x=>group.keys.includes(x?.documentKey));}
export function prepGroupRequest(group){
 const req=groupInspectRequest(group);
 if(!RETURN_GROUP_PREPARATION_AVAILABLE||!req||group.preparationAvailable!==true||!exactKeys(group.members,group)||!group.members.every(x=>typeof x.number==='string'&&x.number.length>0&&x.number.length<=120&&date(x.receiptDate)&&typeof x.name==='string'&&x.name.length<=180&&Number.isSafeInteger(x.amountMinor)&&x.amountMinor>=0))return null;
 return req;
}
export function exactPrepPacket(groups){
 if(!Array.isArray(groups)||groups.length!==2||groups.some(g=>!prepGroupRequest(g))||new Set(groups.map(g=>g.kind)).size!==2||new Set(groups.map(g=>g.batchId)).size!==2||new Set(groups.flatMap(g=>g.keys)).size!==11)return null;
 return groups.slice().sort((a,b)=>a.count-b.count);
}
export function validatePrepStatus(r,group,now=Date.now()){
 const req=prepGroupRequest(group);if(!req||r?.version!==VERSION||r.readOnly!==true||r.kind!==group.kind||r.batchId!==group.batchId||r.size!==group.count||r.prepareEnabled!==true||r.sendEnabled!==false||r.profileProvisionEnabled!==true||r.profileEnableEnabled!==true||r.readyForOwnerSignature!==false||!exactKeys(r.rows,group)||![[0,0],[group.count,0],[group.count,group.count]].some(([a,b])=>r.profilesProvisioned===a&&r.profilesEnabled===b))return null;
 const today=moscowDay(now),eligible=r.rows.every(x=>x.state==='pinned_for_manual_review'&&x.eventKnown===false&&x.providerStatus===null&&hex(x.buyerHash)&&date(x.buyerIssueDate)&&x.buyerIssueDate<today&&Number.isFinite(x.buyerExpiresAt)&&x.buyerExpiresAt<=now);
 const prepared=r.profilesEnabled===group.count&&r.rows.every(x=>x.state==='pinned_for_manual_review'&&x.eventKnown===false&&x.providerStatus===null&&hex(x.buyerHash)&&x.buyerIssueDate===today&&Number.isFinite(x.buyerExpiresAt)&&x.buyerExpiresAt>now);
 return {provisioned:r.profilesProvisioned,enabled:r.profilesEnabled,eligible,prepared};
}
export function validatePrepSource(s,member,group){
 return !!s&&s.documentKey===member.documentKey&&s.number===member.number&&s.batchId===group.batchId&&s.receiptDate===member.receiptDate&&s.localOnly===true&&s.serverSellerSignatureVerified===false&&s.sendEnabled===false&&typeof s.prepareEnabled==='boolean'&&hex(s.expectedXmlHash)&&hex(s.expectedSignatureHash)&&hex(s.expectedRepresentativeInnHash)&&hex(s.expectedBuyerInnHash)&&hex(s.operatorPdfHash)&&/^[a-f0-9]{40}$/i.test(s.expectedCertificateThumbprint||'')&&s.sourceFormat==='cades-bes'&&s.authorityMode==='operator_mchd_valid_at_signing'&&s.sourceDateMismatchAcknowledgmentRequired===false&&s.operatorAttestedValidAtSignature===true&&s.independentRegistryVerified===false&&typeof s.sourceBuyerNameMismatchAcknowledgmentRequired==='boolean'&&/^ON_NSCHFDOPPR_[A-Za-z0-9_.-]+\.xml$/i.test(s.sellerFilename)&&typeof s.contentBase64==='string'&&typeof s.signatureBase64==='string'&&(group.kind!=='return_documentary'||s.caveatVersion==='garment-documentary-receipt-no-kiz-v1'&&s.markingMovementConfirmed===false);
}
export function validatedSellerReview(s,proof,member,group){
 if(!validatePrepSource(s,member,group)||proof?.localOwnerReview!==true||proof.cryptographicBytesMatch!==true||proof.chainValidatedLocally!==true||proof.personalInnMatch!==true||proof.serverTrustConfirmed!==false||proof.xmlHash!==s.expectedXmlHash||proof.signatureHash!==s.expectedSignatureHash||proof.certThumbprint!==s.expectedCertificateThumbprint.toLowerCase())return null;
 return {documentKey:member.documentKey,sourceHash:proof.xmlHash,sellerCmsHash:proof.signatureHash,receiptDate:member.receiptDate,operatorPdfHash:s.operatorPdfHash,certThumbprint:proof.certThumbprint,sourceNameAckRequired:s.sourceBuyerNameMismatchAcknowledgmentRequired,expectedBuyerInnHash:s.expectedBuyerInnHash};
}
export function validateRenewedGroup(r,group,now=Date.now()){
 if(r?.status!=='review'||r.count!==group.count||r.sendEnabled!==false||!exactKeys(r.challenges,group)||!r.challenges.every(x=>uuid(x.nonce)&&Number.isSafeInteger(x.expiresAt)&&x.expiresAt>now&&x.expiresAt<=now+300000+10000))return null;
 return r.challenges;
}
export function buildGroupReviews(group,reviewed,challenges,consent,now=Date.now()){
 if(!exactKeys(reviewed,group)||!exactKeys(challenges,group)||consent?.actualGoods!==true||consent?.authority!==true||consent?.noPaymentOrDebt!==true||consent?.documentaryCaveat!==true||reviewed.some(x=>x.sourceNameAckRequired)&&consent?.nameCaveat!==true)return null;
 const byKey=Object.create(null);
 for(const x of reviewed){const ch=challenges.find(c=>c.documentKey===x.documentKey);if(!ch||!uuid(ch.nonce)||ch.expiresAt<=now||!hex(x.sourceHash)||!hex(x.sellerCmsHash)||!hex(x.operatorPdfHash)||!/^[a-f0-9]{40}$/.test(x.certThumbprint)||typeof x.sourceNameAckRequired!=='boolean'||x.receiptDate!==group.members.find(m=>m.documentKey===x.documentKey)?.receiptDate)return null;
  byKey[x.documentKey]={nonce:ch.nonce,explicitOwnerAttestation:true,localCryptoProExactBytesValid:true,localCryptoProChainValid:true,localCryptoProRepresentativeInnMatch:true,operatorAuthorityAttestationAccepted:true,confirmedActualGoods:true,receiptWithoutDiscrepancy:true,noPaymentOrDebt:true,sourceHash:x.sourceHash,sellerCmsHash:x.sellerCmsHash,receiptDate:x.receiptDate,sourceBuyerNameMismatchAcknowledged:x.sourceNameAckRequired,documentaryCaveatAcknowledged:group.kind==='return_documentary',noMarkingMovementClaim:true,operatorAutomaticGisForwardingPossible:group.kind==='return_documentary',operatorPdfHash:x.operatorPdfHash,certThumbprint:x.certThumbprint};
 }
 return byKey;
}
export function validatePreparedGroup(r,group,now=Date.now()){
 const today=moscowDay(now);if(r?.status!=='pinned_for_manual_review'||r.count!==group.count||r.sendEnabled!==false||r.legalReady!==false||!exactKeys(r.titles,group)||!r.titles.every(x=>hex(x.buyerHash)&&x.issueDate===today&&x.acceptanceDate===group.members.find(m=>m.documentKey===x.documentKey)?.receiptDate&&typeof x.expiresAt==='string'&&Number.isFinite(Date.parse(x.expiresAt))&&Date.parse(x.expiresAt)>now&&moscowDay(Date.parse(x.expiresAt))===today))return null;
 return r.titles.map(x=>({documentKey:x.documentKey,expiresAt:Date.parse(x.expiresAt)}));
}
async function call(group,action,extra,invoke){
 const req=prepGroupRequest(group);must(req);
 const body=action==='source'?{action,documentKey:extra.documentKey}:{...req.body,action,...extra};
 must(['group_status','source','provision_group','enable_group','renew_group','prepare_group'].includes(action));
 const r=await invoke(req.endpoint,body);
 if(r?.error||!r?.data||r.data.error)throw Error('Ответ группы не подтверждён. Обновите статус; не повторяйте подготовку автоматически.');
 return r.data;
}
export async function readPrepStatus(group,invoke,now=()=>Date.now()){
 const s=validatePrepStatus(await call(group,'group_status',{},invoke),group,now());must(s,'Статус и технические профили группы не подтверждены.');return s;
}
export async function checkAllSellerSources(packet,invoke,verifySeller,verifyOwner,onProgress=()=>{},now=()=>Date.now(),onStage=()=>{}){
 const groups=exactPrepPacket(packet);must(groups,'Не подтверждены все 11 возвратов.');
 const statuses=[];for(const g of groups){const s=await readPrepStatus(g,invoke,now);must(s.eligible||s.prepared,'Титулы этой группы требуют отдельной сверки; повторная подготовка заблокирована.');statuses.push({group:g,status:s});}
 const reviews=[];let ownerHash=null;let verified=0;
 for(const {group:g,status} of statuses)if(!status.prepared)for(const member of g.members){
  onStage(verified+1,member);
  const source=await call(g,'source',{documentKey:member.documentKey},invoke);must(validatePrepSource(source,member,g),'Оригинал № '+member.number+' не подтверждён.');
  if(ownerHash===null){ownerHash=source.expectedBuyerInnHash;await verifyOwner(ownerHash);}must(ownerHash===source.expectedBuyerInnHash,'Сертификат владельца не совпадает.');
  const proof=await verifySeller(source,member),review=validatedSellerReview(source,proof,member,g);must(review,'ЭП продавца № '+member.number+' не подтверждена.');
  reviews.push(review);onProgress(++verified,member);
 }
 return {statuses,reviews,checkedDay:moscowDay(now())};
}
// Explicit owner consent required. Each write is exact whole group. Never retries.
export async function prepareAllGroups(packet,checked,consent,invoke,onStage=()=>{},now=()=>Date.now()){
 const groups=exactPrepPacket(packet);must(groups&&checked?.checkedDay===moscowDay(now())&&consent?.actualGoods===true&&consent.authority===true&&consent.noPaymentOrDebt===true&&consent.documentaryCaveat===true,'Приёмка, полномочия и оговорки не подтверждены.');
 const statuses=[];for(const g of groups){const s=await readPrepStatus(g,invoke,now);must(s.eligible||s.prepared,'Статус группы изменился. Нужна отдельная сверка.');const reviewed=checked.reviews.filter(x=>g.keys.includes(x.documentKey));must(s.prepared||exactKeys(reviewed,g),'Сначала проверьте все оригиналы и УКЭП продавцов.');must(!reviewed.some(x=>x.sourceNameAckRequired)||consent.nameCaveat===true,'Расхождение в ФИО не подтверждено.');statuses.push({group:g,status:s,reviewed});}
 // Finish technical setup for both groups before any five-minute renewal nonce.
 for(const entry of statuses){
  const g=entry.group;if(entry.status.prepared)continue;
  let s=entry.status;
  if(s.provisioned===0){onStage({kind:g.kind,phase:'provision'});const r=await call(g,'provision_group',{confirmed:true},invoke);must(r?.status==='disabled_profiles'&&r.count===g.count&&r.prepareEnabled===false&&r.sendEnabled===false,'Создание профилей не подтверждено.');s=await readPrepStatus(g,invoke,now);must(s.eligible&&s.provisioned===g.count&&s.enabled===0);}
  if(s.enabled===0){onStage({kind:g.kind,phase:'enable'});const r=await call(g,'enable_group',{confirmed:true},invoke);must(r?.status==='enabled_profiles'&&r.count===g.count&&r.sendEnabled===false,'Включение профилей не подтверждено.');s=await readPrepStatus(g,invoke,now);}
  must(s.eligible&&s.provisioned===g.count&&s.enabled===g.count,'Технические профили не подтверждены.');entry.status=s;
 }
 const prepared=[];
 for(const {group:g,status,reviewed} of statuses){
  if(status.prepared){prepared.push({kind:g.kind,count:g.count,already:true});onStage({kind:g.kind,phase:'prepared',count:g.count,already:true});continue;}
  must(checked.checkedDay===moscowDay(now()),'Дата Москвы изменилась. Требуется повторная сверка.');
  onStage({kind:g.kind,phase:'renew'});const challenges=validateRenewedGroup(await call(g,'renew_group',{confirmed:true},invoke),g,now());must(challenges,'Обновление группы не подтверждено. Не повторяйте без сверки.');
  const reviewByKey=buildGroupReviews(g,reviewed,challenges,consent,now());must(reviewByKey,'Истекла проверка группы. Нужна отдельная сверка, не повторяйте автоматически.');
  onStage({kind:g.kind,phase:'prepare'});const titles=validatePreparedGroup(await call(g,'prepare_group',{confirmed:true,reviewByKey},invoke),g,now());must(titles,'Подготовка всей группы не подтверждена. Обновите статус.');
  prepared.push({kind:g.kind,count:g.count,titles});onStage({kind:g.kind,phase:'prepared',count:g.count});
 }
 return prepared;
}
