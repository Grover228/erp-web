import {test} from "node:test";
import assert from "node:assert/strict";
import {parseNovRequest,runNovPart,NOV_PIN} from "../supabase/functions/chz-moscow-upd-transfer-proof/novProof.mjs";
import {sha256} from "../supabase/functions/chz-moscow-upd-transfer-proof/edoLiteCore.mjs";
import {validateNovPart,combineNovParts,eligibleNovTransfer} from "../src/pages/novTransferProof.mjs";
// Synthetic code set only. Production exact source/returned bytes and signed
// record are independently pinned; never include real codes in the repository.
const h=s=>sha256(new TextEncoder().encode(s));
const items=await Promise.all(Array.from({length:84},async(_,i)=>{const line=i<42?1:2,gtin=line===1?'00000000000001':'00000000000002',cis='01'+gtin+'21'+i.toString().padStart(13,'0');return {cis,line,gtin,digest:await h(cis)}}));
const lineSetHash=await h(items.map(x=>x.line+':'+x.digest).join('\n'));
const source={items,lineSetHash};
const row={id:NOV_PIN.id,selection_id:NOV_PIN.selection,edo_id:NOV_PIN.edo,order_number:NOV_PIN.order,document_number:NOV_PIN.number,quantity:84,status:'sent',upstream_status:1,signing_requested_at:'2026-12-31T00:00:00.000Z'};
const runId='f0000000-0000-4000-8000-000000000001',opts={now:()=>new Date('2026-12-31T01:00:00.000Z').toISOString(),monotonic:()=>0};
const reply=(b,owner=NOV_PIN.recipient)=>b.map(cis=>({cisInfo:{cis,requestedCis:cis,ownerInn:owner,gtin:cis.slice(2,16),productGroup:'lp',packageType:'UNIT',status:'INTRODUCED'}}));
test('Nov two fixed parts, owner and scope exact, no arbitrary code input',()=>{
 assert.equal(eligibleNovTransfer(row),true);assert.equal(eligibleNovTransfer({...row,status:'needs_review',upstream_status:0}),false);
 assert.deepEqual(parseNovRequest({action:'verify_transfer_novosibirsk',runId,part:1}),{runId,part:1});
 assert.throws(()=>parseNovRequest({action:'verify_transfer_novosibirsk',runId,part:0,cises:[]}));
});
test('all84 only if both actual holder batches entirely recipient, exact digest checked',async()=>{
 let n=0;const f=async b=>{n++;assert.equal(b.length,3);return reply(b)};
 const p=await runNovPart(source,row,{runId,part:0},f,opts),q=await runNovPart(source,row,{runId,part:1},f,opts);
 assert.equal(n,28);assert(validateNovPart(p,runId,0));assert(validateNovPart(q,runId,1));
 assert.equal((await combineNovParts([p,q],runId)).allRecipient,true);
 q.observations[0].digest='a'.repeat(64);await assert.rejects(combineNovParts([p,q],runId));
});
test('partial, owner not Ozon, provider uncertainty do not imply transfer',async()=>{
 let n=0;const p=await runNovPart(source,row,{runId,part:0},async b=>{if(++n===3)throw Error('mock provider timeout');return reply(b,NOV_PIN.seller)},opts);
 const q=await runNovPart(source,row,{runId,part:1},async b=>reply(b),opts);
 const r=await combineNovParts([p,q],runId);assert.equal(r.checked,48);assert.equal(r.counts.own,6);assert.equal(r.counts.unknown,36);assert.equal(r.allRecipient,false);
 const one=await combineNovParts([p],runId);assert.equal(one.counts.unknown,78);assert.equal(one.complete,false);
});
