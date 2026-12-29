import {webcrypto} from 'node:crypto';globalThis.crypto??=webcrypto;
import test from 'node:test';import assert from 'node:assert/strict';
import {validateGreyDraft} from '../src/pages/greyWithdrawalPreview.mjs';
import {validateSigningStatus,runOwnerSigning,confirmedGreyPackage,refreshAccepted,canBegin} from '../src/pages/withdrawalOwnerSigning.mjs';
const hash=async x=>Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(x))).toString('hex');
const id='33333333-3333-4333-8333-333333333333',proofHash='a'.repeat(64),allocationDigest='b'.repeat(64),certificate='C'.repeat(40),session='44444444-4444-4444-8444-444444444444';
const totalMinor=12345678,docs=await Promise.all(Array.from({length:43},async(_,i)=>({id:'55555555-5555-4555-8555-'+String(i).padStart(12,'0'),date:'2026-09-20',reference:String(i+1),count:i===0?196:1,totalMinor:i===0?totalMinor-42:1,payloadHash:await hash('synthetic '+i),state:'prepared'})));
const manifestHash=await hash(JSON.stringify([id,proofHash,docs.map(d=>[d.id,d.payloadHash,d.count,d.totalMinor,d.date,d.reference])]));
const draft={prepared:true,signEnabled:false,sendEnabled:false,batch:{id,manifestHash,allocationDigest,proofHash,sourceHash:'d'.repeat(64),sealedAt:'2026-12-29T12:00:00Z',documents:docs}};
const scope={variant:'grey',expectedManifest:manifestHash,expectedAllocation:allocationDigest,expectedTotalMinor:totalMinor};
test('grey draft cryptographic metadata validates exact 43/238 and no extra raw, browser status pinned separately',async()=>{
 const d=await validateGreyDraft(draft);assert.equal(d.prepared,true);assert.equal(d.docs.length,43);assert.equal(d.totalMinor,totalMinor);
 assert.equal(await validateGreyDraft({...draft,batch:{...draft.batch,manifestHash:'e'.repeat(64)}}),null);
 const s={prepared:true,signEnabled:true,sendEnabled:true,ownerInnHash:'e'.repeat(64),batch:{id,manifestHash,allocationDigest,proofHash,documents:docs}};
 await assert.rejects(validateSigningStatus(s),/Пакет/);assert.equal((await validateSigningStatus(s,scope)).prepared,true);assert(canBegin(s));
});
test('only separate grey prefix, one consent for 43 mock docs, none on decline, no repeated submit',async()=>{
 const b={id,manifestHash,allocationDigest,proofHash,documents:docs.map(d=>({...d}))},s={prepared:true,signEnabled:true,sendEnabled:true,ownerInnHash:'e'.repeat(64),batch:b},calls=[];
 const invoke=async(action,v)=>{calls.push(action);assert(action.startsWith('withdrawal_grey_sign_'));if(action.endsWith('begin'))return {...b,session};if(action.endsWith('close'))return {closed:true};const i=b.documents.findIndex(d=>d.id===v.documentId),d=b.documents[i];if(action.endsWith('payload'))return {documentId:d.id,payloadHash:d.payloadHash,base64:Buffer.from('synthetic '+i).toString('base64'),certificate};if(action.endsWith('submit'))return {documentId:d.id,state:'submitted',externalId:'66666666-6666-4666-8666-'+String(i).padStart(12,'0')};if(action.endsWith('refresh'))return {documentId:d.id,state:'confirmed',externalId:d.externalId,upstreamStatus:'CHECKED_OK'};throw Error('unexpected')};
 const params={status:s,certificate,invoke,sign:async()=>Buffer.alloc(120,2).toString('base64'),verify:async()=>({mock:true}),onState:(id,p)=>Object.assign(b.documents.find(d=>d.id===id),p),validationScope:scope};
 assert.equal((await runOwnerSigning({...params,confirmed:false})).cancelled,true);assert.equal(calls.length,0);
 assert.equal((await runOwnerSigning({...params,confirmed:true})).submitted,43);assert.equal(calls.filter(x=>x.endsWith('submit')).length,43);
 await refreshAccepted({...params});assert(confirmedGreyPackage(s));assert(!canBegin(s));assert.equal(calls.filter(x=>x.endsWith('submit')).length,43);
});
