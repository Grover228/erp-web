// Candidate only: no I/O, no provider call, no money movement. All monetary amounts integer kopecks.
const need=(x,msg)=>{if(!x)throw Error(msg)};
const int=(x,min=0)=>Number.isSafeInteger(x)&&x>=min;
const t=x=>Date.parse(x);
const later=(a,b)=>Number.isFinite(t(a))&&Number.isFinite(t(b))&&t(a)>=t(b);
const text=x=>typeof x==='string'&&x.trim()!=='';const gtin=x=>/^\d{14}$/.test(x);
const uniq=a=>new Set(a).size===a.length;
const canonical=x=>JSON.stringify(x,Object.keys(x).sort());
export function selectTariff({rates,at,maxAgeDays=30,fallbackCents=61}){
 need(Number.isFinite(t(at))&&int(fallbackCents,1)&&int(maxAgeDays,1),'tariff_input');
 const available=rates.filter(r=>r.group===1&&r.currency==='RUB'&&int(r.unitCents,1)&&text(r.sourceRef)&&['official_tariff','confirmed_billed_unit'].includes(r.kind)&&later(at,r.effectiveAt)&&later(at,r.verifiedAt)&&later(r.verifiedAt,r.effectiveAt)&&(!r.validUntil||t(at)<t(r.validUntil))&&t(at)-t(r.verifiedAt)<=maxAgeDays*86400000).sort((a,b)=>t(b.effectiveAt)-t(a.effectiveAt)||t(b.verifiedAt)-t(a.verifiedAt));
 const r=available[0];if(!r)return {unitCents:fallbackCents,status:'planned_unverified',sourceRef:null,effectiveAt:null,verifiedAt:null};
 return {unitCents:r.unitCents,status:'confirmed',sourceRef:r.sourceRef,effectiveAt:r.effectiveAt,verifiedAt:r.verifiedAt,kind:r.kind};
}
export function makePlan({pr,policy,tariff,cutover}){
 need(pr&&text(pr.id)&&int(pr.qty,1)&&later(pr.createdAt,cutover),'new_pr_only');
 if(policy?.marked===false)return {prId:pr.id,kind:'unmarked',qty:0,markingCents:0,lines:[]};
 need(policy?.marked===true&&policy.verified===true&&policy.productId===pr.productId&&text(policy.sourceRef)&&Array.isArray(policy.lines)&&policy.lines.length>0,'marking_policy_unconfirmed');
 need(uniq(policy.lines.map(l=>l.gtin))&&policy.lines.every(l=>gtin(l.gtin)&&int(l.codesPerUnit,1)&&['UNIT','KIT'].includes(l.kind)&&text(l.evidenceRef)),'invalid_gtin_count');
 need(policy.kind==='single'&&policy.lines.length===1&&policy.lines[0].kind==='UNIT'&&policy.lines[0].codesPerUnit===1||policy.kind==='verified_set','set_requires_explicit_workflow');
 const lines=policy.lines.map(l=>({gtin:l.gtin,kind:l.kind,qty:l.codesPerUnit*pr.qty,unitCents:tariff.unitCents,plannedCents:l.codesPerUnit*pr.qty*tariff.unitCents}));
 need(lines.every(l=>int(l.qty,1)&&int(l.plannedCents,1)),'overflow');
 return {prId:pr.id,kind:'marked',createdAt:pr.createdAt,policyRef:policy.sourceRef,tariff:{...tariff},qty:lines.reduce((n,l)=>n+l.qty,0),markingCents:lines.reduce((n,l)=>n+l.plannedCents,0),lines};
}
// Replaces an already included marking cost line; adds only if explicit policy says no existing line (NEW PR only).
export function replaceMarkingCost({baseTotalCents,existingMarkingCents,plan,explicitlyAbsent=false}){
 need(int(baseTotalCents)&&int(existingMarkingCents)&&existingMarkingCents<=baseTotalCents,'cost_input');
 if(plan.kind==='unmarked'){need(existingMarkingCents===0,'unmarked_has_marking_line');return baseTotalCents}
 need(existingMarkingCents>0||explicitlyAbsent,'marking_line_unmapped');
 return baseTotalCents-existingMarkingCents+plan.markingCents;
}
export function initialWallet({openingCents,cutover,sourceRef}){
 need(int(openingCents)&&Number.isFinite(t(cutover))&&text(sourceRef),'opening_unconfirmed');
 return {openingCents,cutover,sourceRef,events:[],planSnapshots:[]};
}
function withOp(state,event){
 need(text(event.id)&&later(event.at,state.cutover),'old_event');
 const existing=state.events.find(x=>x.id===event.id);
 if(existing){need(canonical(existing)===canonical(event),'conflicting_event');return state}
 return {...state,events:[...state.events,event]};
}
export function walletBalances(state){
 let wallet=state.openingCents,transit=0,bankOut=0,codeAsset=0;
 for(const e of state.events){
  if(e.kind==='bank_topup'){bankOut+=e.amountCents;transit+=e.amountCents}
  if(e.kind==='provider_credit'){wallet+=e.amountCents;transit-=e.amountCents}
  if(e.kind==='provider_charge'||e.kind==='provider_aggregate_charge'){wallet-=e.amountCents;codeAsset+=e.amountCents}
 }
 need(wallet>=0&&transit>=0,'reconciliation_required');return {wallet,transit,bankOut,codeAsset,pnlAtTopup:0,pnlAtCharge:0};
}
export function bankTopup(state,e){
 need(e.verifiedBank===true&&text(e.bankTxnRef)&&int(e.amountCents,1),'bank_payment_not_confirmed');
 need(!state.events.some(x=>x.kind==='bank_topup'&&x.bankTxnRef===e.bankTxnRef&&x.id!==e.id),'bank_transaction_reused');
 return withOp(state,{id:e.id,at:e.at,kind:'bank_topup',amountCents:e.amountCents,bankTxnRef:e.bankTxnRef});
}
export function providerCredit(state,e){
 const prior=state.events.find(x=>x.kind==='bank_topup'&&x.id===e.bankEventId);
 need(e.verifiedProvider===true&&text(e.providerRef)&&prior&&e.amountCents===prior.amountCents&&later(e.at,prior.at),'credit_not_confirmed');
 need(!state.events.some(x=>x.kind==='provider_credit'&&(x.providerRef===e.providerRef||x.bankEventId===e.bankEventId)&&x.id!==e.id),'credit_reused');
 return withOp(state,{id:e.id,at:e.at,kind:'provider_credit',amountCents:e.amountCents,providerRef:e.providerRef,bankEventId:e.bankEventId});
}
export function orderCharge(state,e){
 need(e.verifiedProvider===true&&text(e.providerRef)&&text(e.externalOrderId)&&text(e.erpCodeOrderId)&&int(e.amountCents,1)&&int(e.paidQty,1)&&['operator_charge_record','operator_document_exact_order'].includes(e.evidenceKind),'charge_not_confirmed');
 need(later(e.orderCreatedAt,state.cutover)&&later(e.at,e.orderCreatedAt),'old_order');
 need(!state.events.some(x=>(x.providerRef===e.providerRef&&x.id!==e.id)||(x.coveredOrderIds||[]).includes(e.erpCodeOrderId)),'charge_reused');
 const next=withOp(state,{id:e.id,at:e.at,kind:'provider_charge',amountCents:e.amountCents,paidQty:e.paidQty,providerRef:e.providerRef,externalOrderId:e.externalOrderId,erpCodeOrderId:e.erpCodeOrderId,orderCreatedAt:e.orderCreatedAt,evidenceKind:e.evidenceKind});
 walletBalances(next);return next;
}
// Code allocation is a projection, not another wallet transaction. Use exact code IDs from confirmed charge.
export function allocatePaidCodes({charge,codes}){
 need(charge?.kind==='provider_charge'&&Array.isArray(codes)&&codes.length===charge.paidQty&&uniq(codes.map(c=>c.id))&&codes.every(c=>text(c.id)&&c.erpCodeOrderId===charge.erpCodeOrderId&&c.externalOrderId===charge.externalOrderId&&later(c.createdAt,charge.orderCreatedAt)&&gtin(c.gtin)),'code_allocation_unconfirmed');
 const sorted=[...codes].sort((a,b)=>a.id.localeCompare(b.id)),base=Math.floor(charge.amountCents/sorted.length),remainder=charge.amountCents%sorted.length;
 return sorted.map((c,i)=>({codeId:c.id,gtin:c.gtin,chargeId:charge.id,costCents:base+(i<remainder?1:0),productionPrId:c.productionPrId??null}));
}
export function reconcilePr({plan,allocations}){
 need(plan.kind==='marked'&&uniq(allocations.map(a=>a.codeId))&&allocations.every(a=>a.productionPrId===plan.prId&&int(a.costCents)),'allocation_pr_mismatch');
 for(const a of allocations)need(plan.lines.some(l=>l.gtin===a.gtin),'allocation_gtin_mismatch');
 if(plan.lines.some(l=>allocations.filter(a=>a.gtin===l.gtin).length!==l.qty))return {status:'not_complete',plannedCents:plan.markingCents,actualCents:null,varianceCents:null};
 const actual=allocations.reduce((n,a)=>n+a.costCents,0);
 return {status:'confirmed',plannedCents:plan.markingCents,actualCents:actual,varianceCents:actual-plan.markingCents,extraPnlCents:actual-plan.markingCents};
}
