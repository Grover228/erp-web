import test from 'node:test';
import assert from 'node:assert/strict';
import {fboDisplayStage,isVerifiedFinalUpd,isVerifiedReadyToSign} from '../src/pages/fboDocumentsStage.mjs';
const linked={id:'selection',route:'warehouse',status:'confirmed',summary:{externalPvz:{apiState:'COMPLETED',verifiedItems:true,orderId:'order',orderNumber:'123'}}};
const upd=(status,upstream_status,extra={})=>({selection_id:'selection',status,upstream_status,edo_id:'doc',...extra});
test('confirmed completed supply remains active without verified final UPD',()=>{
 for (const list of [null,[],[upd('imported',null)],[upd('ready_to_sign',0)],[upd('sending',0)],[upd('sent',1)],[upd('delivered_awaiting_recipient',3)],[upd('uncertain',null)],[upd('needs_review',5)],[upd('unknown',4)]]) {
   assert.equal(fboDisplayStage('COMPLETED',linked,list),'DOCUMENTS');
 }
});
test('archive only after exact confirmed terminal UPD, with no conflicting rows',()=>{
 for(const row of [upd('delivered_no_signature',2),upd('recipient_signed',4)]) {
   assert(isVerifiedFinalUpd(row));assert.equal(fboDisplayStage('COMPLETED',linked,[row]),'COMPLETED');
   assert.equal(fboDisplayStage('COMPLETED',linked,[row,row]),'DOCUMENTS');
 }
 for(const row of [upd('recipient_signed',null),upd('recipient_signed',3),upd('recipient_signed',4,{edo_id:null}),upd('recipient_signed',4,{last_error:'needs review'}),upd('recipient_signed',4,{selection_id:'another'})]) assert.equal(fboDisplayStage('COMPLETED',linked,[row]),'DOCUMENTS');
});
test('do not reopen unrelated cancelled, in-transit, old/unverified or non-FBO supplies',()=>{
 for(const stage of ['CANCELLED','IN_TRANSIT','REPORTS','PREPARATION'])assert.equal(fboDisplayStage(stage,linked,null),stage);
 for(const doc of [undefined,{...linked,route:'direct'},{...linked,status:'draft'},{...linked,summary:{externalPvz:{...linked.summary.externalPvz,verifiedItems:false}}},{...linked,summary:{externalPvz:{...linked.summary.externalPvz,apiState:'IN_TRANSIT'}}}])assert.equal(fboDisplayStage('COMPLETED',doc,null),'COMPLETED');
});
test('dashboard signature is a filtered view of same source and exact verified XML status',()=>{
 assert(isVerifiedReadyToSign(upd('ready_to_sign',0)));
 for(const row of [upd('imported',0),upd('uncertain',0),upd('ready_to_sign',null),upd('ready_to_sign',0,{edo_id:null}),upd('ready_to_sign',0,{last_error:'mismatch'}),upd('sent',1)])assert(!isVerifiedReadyToSign(row));
 assert.equal(fboDisplayStage('COMPLETED',linked,[upd('ready_to_sign',0)]),'DOCUMENTS');
});
import {getUpdPresentation,countFboDocuments} from '../src/pages/fboDocumentsStage.mjs';
test('one compact card: unresolved authority/XML review is not a ready signature or sent document',()=>{
 const row=upd('needs_review',0,{last_error:'Requires verification'});
 assert.deepEqual(getUpdPresentation('selection',[row]),{tone:'review',action:'Проверить УПД',ready:false});
 assert.deepEqual(countFboDocuments(['selection','selection'],[row]),{total:1,ready:0});
 assert.equal(getUpdPresentation('selection',[upd('ready_to_sign',0)]).action,'К подписи');
 assert.equal(getUpdPresentation('selection',[upd('sent',1)]).action,'Проверить статус');
 assert.equal(getUpdPresentation('selection',[upd('recipient_signed',4)]).tone,'done');
});
test('unknown feed and ambiguous duplicates have no actionable signature count',()=>{
 assert.deepEqual(countFboDocuments(['selection'],null),{total:1,ready:null});
 const row=upd('ready_to_sign',0);
 assert.equal(getUpdPresentation('selection',[row,row]).ready,false);
 assert.deepEqual(countFboDocuments(['selection'],[row,row]),{total:1,ready:0});
 assert.deepEqual(countFboDocuments(['selection','selection',undefined],[row]),{total:1,ready:1});
});
import {getOzonObservation,getWizardStep,getFboBoardStage,usesFboWizard} from '../src/pages/fboDocumentsStage.mjs';
test('before handoff a saved wizard step is authoritative even if Ozon is READY_TO_SUPPLY',()=>{
 for(const [step,stage] of [[1,'PREPARATION'],[5,'PREPARATION'],[6,'BOXES'],[7,'LABELS'],[8,'LABELS'],[9,'READY_TO_SUPPLY']]){
  const row={workflow_step:step,ozon_state:'READY_TO_SUPPLY',kanban_stage:'READY_TO_SUPPLY'};
  assert.equal(getFboBoardStage(row,undefined,[]),stage);
  assert(usesFboWizard(stage));assert.equal(getWizardStep(row),step);
  assert.equal(getOzonObservation(row,undefined).label,'Готово к отгрузке');
 }
});
test('handoff switches to tracking and cannot reopen master even if local step unfinished',()=>{
 for(const [state,stage] of [['ACCEPTED_AT_SUPPLY_WAREHOUSE','ACCEPTED_DROPOFF'],['IN_TRANSIT','IN_TRANSIT'],['ACCEPTANCE_AT_STORAGE_WAREHOUSE','OZON_ACCEPTANCE'],['COMPLETED','COMPLETED'],['CANCELLED','CANCELLED']]){
  const row={workflow_step:4,ozon_state:state};
  assert.equal(getFboBoardStage(row,undefined,[]),stage);assert(!usesFboWizard(stage));
 }
 assert.equal(getFboBoardStage(undefined,linked,[]),'DOCUMENTS');
 assert.equal(getFboBoardStage(undefined,linked,[upd('recipient_signed',4)]),'COMPLETED');
});
test('conflicting states or prior handoff with unknown state require review, never open master',()=>{
 const conflict={workflow_step:8,ozon_state:'IN_TRANSIT'};
 assert.equal(getOzonObservation(conflict,linked).label,'Требуется сверка');
 assert.equal(getFboBoardStage(conflict,linked,[]),'PROBLEM');
 assert.equal(getFboBoardStage({workflow_step:9,workflow_data:{handoffAt:'known'}},undefined,[]),'PROBLEM');
 assert.equal(getFboBoardStage({workflow_step:null,ozon_state:'DATA_FILLING'},undefined,[]),'PROBLEM');
 assert.equal(getOzonObservation({workflow_step:6,kanban_stage:'READY_TO_SUPPLY'},undefined).label,'Статус не подтверждён');
 assert.equal(getOzonObservation(undefined,{summary:{plan:{}}},true).label,'Поставка не создана');
});
import {getVerifiedSignatureDocuments} from '../src/pages/fboDocumentsStage.mjs';
test('dashboard expands only one unambiguous verified ready document and keeps canonical identifiers',()=>{
 const ready=upd('ready_to_sign',0,{id:'one'});
 const review=upd('needs_review',0,{id:'two',selection_id:'review'});
 const sent=upd('sent',1,{id:'three',selection_id:'sent'});
 assert.deepEqual(getVerifiedSignatureDocuments([ready,review,sent]),[ready]);
 assert.equal(getVerifiedSignatureDocuments([ready,review,sent])[0],ready);
 assert.deepEqual(getVerifiedSignatureDocuments([ready,{...ready,id:'other'}]),[]);
 assert.deepEqual(getVerifiedSignatureDocuments([ready,{...review,id:'one'}]),[]);
 assert.deepEqual(getVerifiedSignatureDocuments(null),[]);
 assert.deepEqual(getVerifiedSignatureDocuments([{...ready,id:''}]),[]);
});
