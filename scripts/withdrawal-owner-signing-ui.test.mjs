import {webcrypto} from 'node:crypto';globalThis.crypto??=webcrypto;
import test from 'node:test';import assert from 'node:assert/strict';
import {validateSigningStatus,canBegin,runOwnerSigning,refreshAccepted} from '../src/pages/withdrawalOwnerSigning.mjs';
const h='a'.repeat(64),id='11111111-1111-1111-1111-111111111111',session='22222222-2222-2222-2222-222222222222',cert='A'.repeat(40);
const sha=async b=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');
async function fixture(){
 const entries=await Promise.all(Array.from({length:108},async(_,i)=>{
  const bytes=new TextEncoder().encode('synthetic-signing-'+i),base64=Buffer.from(bytes).toString('base64');
  return {base64,doc:{id:'11111111-1111-1111-1111-'+String(i).padStart(12,'0'),date:'2026-09-01',reference:String(i),count:i===107?110:19,totalMinor:i===107?7291328:500000,payloadHash:await sha(bytes),state:'prepared',externalId:null,upstreamStatus:null}};
 }));
 const docs=entries.map(e=>e.doc),manifestHash=await sha(new TextEncoder().encode(JSON.stringify([id,h,docs.map(d=>[d.id,d.payloadHash,d.count,d.totalMinor,d.date,d.reference])])));
 return {entries,status:{prepared:true,signEnabled:true,sendEnabled:true,ownerInnHash:h,batch:{id,proofHash:h,allocationDigest:h,manifestHash,documents:docs}},validationScope:{expectedManifest:manifestHash,expectedAllocation:h}};
}
test('one confirmation drives 108 synthetic detached signatures; statuses and close; no automatic start',async()=>{
 const f=await fixture(),calls=[];
 const invoke=async(action,req)=>{calls.push(action);if(action.endsWith('_begin'))return {...f.status.batch,session};if(action.endsWith('_payload')){const e=f.entries.find(x=>x.doc.id===req.documentId);return {documentId:e.doc.id,payloadHash:e.doc.payloadHash,base64:e.base64,certificate:cert}}if(action.endsWith('_submit'))return {documentId:req.documentId,state:'submitted',externalId:'33333333-3333-3333-3333-'+String(calls.length).padStart(12,'0')};if(action.endsWith('_close'))return {closed:true};assert.fail(action)};
 assert.equal((await runOwnerSigning({...f,certificate:cert,confirmed:false,invoke})).cancelled,true);assert.equal(calls.length,0);
 let signed=0;
 const r=await runOwnerSigning({...f,certificate:cert,confirmed:true,invoke,sign:async()=>{signed++;return 'synthetic'},verify:async()=>({localOwnerReview:true})});
 assert.equal(r.complete,true);assert.equal(r.submitted,108);assert.equal(signed,108);assert.equal(calls.filter(x=>x.endsWith('_begin')).length,1);assert.equal(calls.filter(x=>x.endsWith('_submit')).length,108);assert.equal(calls.at(-1),'withdrawal_sign_close');
});
test('decline, lost result and tampered payload stop before later documents, no implicit retry',async()=>{
 const f=await fixture();let submit=0;
 const invoke=async(action,req)=>{if(action.endsWith('_begin'))return {...f.status.batch,session};if(action.endsWith('_payload')){const e=f.entries.find(x=>x.doc.id===req.documentId);return {documentId:e.doc.id,payloadHash:e.doc.payloadHash,base64:e.base64,certificate:cert}}if(action.endsWith('_submit')){submit++;throw Error('lost')}return {closed:true}};
 assert.equal((await runOwnerSigning({...f,certificate:cert,confirmed:true,invoke,sign:async()=>{throw Error('cancelled')},verify:async()=>({})})).stopped,'signature-refused');assert.equal(submit,0);
 assert.equal((await runOwnerSigning({...f,certificate:cert,confirmed:true,invoke,sign:async()=> 'sig',verify:async()=>({})})).stopped,'uncertain');assert.equal(submit,1);
 f.entries[0].base64=f.entries[1].base64;
 await assert.rejects(runOwnerSigning({...f,certificate:cert,confirmed:true,invoke,sign:async()=>assert.fail('sign'),verify:async()=>({})}),/Контрольная сумма/);
});
test('status validates manifest, strict fields; no start on unknown; read-only known-ID refresh',async()=>{
 const f=await fixture();assert.equal(canBegin(await validateSigningStatus(f.status,f.validationScope)),true);f.status.batch.documents[0].state='uncertain';assert.equal(canBegin(f.status),false);
 f.status.batch.documents[0].externalId='33333333-3333-3333-3333-333333333333';let calls=0;await refreshAccepted({...f,invoke:async(action,d)=>{assert.equal(action,'withdrawal_sign_refresh');calls++;return {documentId:d.documentId,externalId:f.status.batch.documents[0].externalId,state:'confirmed'}}});assert.equal(calls,1);
 f.status.batch.documents[0].base64='fixture';await assert.rejects(validateSigningStatus(f.status,f.validationScope),/Строка пакета/);
});
