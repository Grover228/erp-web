import {test} from 'node:test';import assert from 'node:assert/strict';import {classifyPending} from '../src/pages/edoTriage.mjs';
const a={direction:'incoming',needsOurSignature:true,documentKey:'a'.repeat(64)},b={direction:'incoming',needsOurSignature:true,documentKey:'b'.repeat(64)},c={direction:'outgoing',needsOurSignature:true,documentKey:'c'.repeat(64)};
const triage={readOnly:true,complete:true,documents:[{documentKey:a.documentKey,group:'reconciled_candidate',legalReady:false,reason:'verified'},{documentKey:b.documentKey,group:'hold_other',legalReady:false,reason:'review'}]};
test('complete, exact current pending keys only',()=>{const r=classifyPending([a,b,c],triage);assert.equal(r.reconciled.length,1);assert.equal(r.hold.length,1);assert.equal(r.hold[0].reason,'review')});
test('no complete answer fails closed',()=>{assert.equal(classifyPending([a,b],{...triage,complete:false}).reconciled.length,0);assert.equal(classifyPending([a,b],null).hold.length,2)});
test('duplicate conflicting keys fail closed',()=>{const r=classifyPending([a,b],{...triage,documents:[...triage.documents,triage.documents[0]]});assert.equal(r.reconciled.length,0);assert.equal(r.hold.length,2)});

test('economic reconciliation alone never enables an unrelated signature workflow',()=>{const r=classifyPending([a,b],{...triage,documents:[{...triage.documents[0],signatureFlow:'untrusted'},{...triage.documents[1],group:'reconciled_candidate',signatureFlow:'ozon_fine_fit'}]});assert.equal(r.reconciled[0].signatureFlow,null);assert.equal(r.reconciled[1].signatureFlow,'ozon_fine_fit');});
