// Nonproduction, deterministic paid-CIS aggregate reconciliation; never invent a CIS/order debit.
import {walletBalances} from './walletModel.mjs';
const need=(x,m)=>{if(!x)throw Error(m)},int=(x,min=0)=>Number.isSafeInteger(x)&&x>=min,txt=x=>typeof x==='string'&&x.trim()!=='',uniq=xs=>new Set(xs).size===xs.length;
const date=x=>/^\d{4}-\d{2}-\d{2}$/.test(x||'')&&Number.isFinite(Date.parse(x+'T00:00:00+03:00'))&&localDay(Date.parse(x+'T00:00:00+03:00'))===x;
const localDay=x=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(x));
const review=(reason)=>({status:'needs_review',reason,allocations:[],individualPurchaseProven:false});
export function paidReportRequest({day,gtin,cutover}){
 need(date(day)&&Date.parse(day+'T00:00:00+03:00')>=Date.parse(cutover),'pre_cutover_or_partial_day');need(/^\d{14}$/.test(gtin),'gtin_unknown');
 return {name:'Начисления КМ '+day,taskTypeShortName:'REPORT',format:'CSV',periodicity:'SINGLE',reportId:'paid-cis-gismt',productGroupCode:1,params:JSON.stringify({'0181_IC_Agg_134_gismt_paid_cis':'Agg_Detail_by_date___1035','1035_IC_Period_Type_134_gismt_paid_cis':'IC_Period_Day','1013_IC_Period_Day':day,products:[gtin]})};
}
export function reconcileAggregate({report,candidates,cutover,coverage}){
 // Results prove group/GTIN/day aggregate, not individual code/order payments.
 try{paidReportRequest({day:report.day,gtin:report.gtin,cutover});}catch{return review('scope_invalid')}
 if(report.group!==1||report.verifiedProvider!==true||!txt(report.resultId)||!(/^[0-9a-f]{64}$/.test(report.rowDigest||''))||!int(report.paidQty)||!int(report.netKopecks)||report.freeQty!==0||report.adjustments!==0)return review('report_unconfirmed_or_adjusted');
 if(coverage?.complete!==true||coverage.day!==report.day||coverage.gtin!==report.gtin||coverage.noLegacyOrExternalOrders!==true||!txt(coverage.evidenceRef))return review('scope_not_unique');
 if(!Array.isArray(candidates)||!candidates.length||!uniq(candidates.map(c=>c.orderId))||candidates.some(c=>!txt(c.orderId)||!txt(c.prId)||c.gtin!==report.gtin||!Number.isFinite(Date.parse(c.orderCreatedAt))||Date.parse(c.orderCreatedAt)<Date.parse(cutover)||c.confirmedPaidDay!==report.day||c.completeProviderResult!==true||!int(c.confirmedQty,1)||c.confirmedQty!==c.frozenPlannedQty||!int(c.frozenUnitKopecks,1)))return review('candidate_set_unconfirmed');
 const qty=candidates.reduce((n,c)=>n+c.confirmedQty,0);if(qty!==report.paidQty)return review('qty_mismatch');
 // Do not convert ex-VAT report to posted wallet amount unless independently verified gross and tax.
 if(!int(report.grossKopecks,1)||report.grossSourceVerified!==true)return review('gross_unconfirmed');
 const planned=candidates.reduce((n,c)=>n+c.frozenPlannedQty*c.frozenUnitKopecks,0);
 if(planned!==report.grossKopecks)return review('aggregate_variance_requires_review');
 const scopeKey=[report.group,report.day,report.gtin].join(':');
 return {status:'aggregate_reconciled',scopeKey,reportId:report.resultId,rowDigest:report.rowDigest,providerNetKopecks:report.netKopecks,providerGrossKopecks:report.grossKopecks,qty,plannedKopecks:planned,
   allocations:[...candidates].sort((a,b)=>a.orderId.localeCompare(b.orderId)).map(c=>({orderId:c.orderId,prId:c.prId,qty:c.frozenPlannedQty,allocatedKopecks:c.frozenPlannedQty*c.frozenUnitKopecks,evidence:'aggregate_only',individualPurchaseProven:false})),
   individualPurchaseProven:false,requiresPostedWalletEvidence:true};
}
export function postAggregateOnce(state,{aggregate,posted}){
 need(aggregate?.status==='aggregate_reconciled'&&aggregate.individualPurchaseProven===false,'aggregate_not_reconciled');
 need(posted?.verifiedProvider===true&&txt(posted.providerRef)&&posted.group===1&&posted.scopeKey===aggregate.scopeKey&&posted.grossKopecks===aggregate.providerGrossKopecks&&date(posted.day)&&posted.day===aggregate.scopeKey.split(':')[1]&&txt(posted.evidenceRef),'posted_wallet_debit_unconfirmed');
 const covered=aggregate.allocations.map(a=>a.orderId).sort(),old=state.events.find(x=>x.kind==='provider_aggregate_charge'&&x.scopeKey===aggregate.scopeKey);
 if(old){need(old.rowDigest===aggregate.rowDigest&&old.providerRef===posted.providerRef&&old.amountKopecks===posted.grossKopecks&&JSON.stringify(old.coveredOrderIds)===JSON.stringify(covered),'aggregate_revision_requires_review');return state}
 need(!state.events.some(x=>x.providerRef===posted.providerRef||(x.erpCodeOrderId&&covered.includes(x.erpCodeOrderId))||(x.coveredOrderIds||[]).some(id=>covered.includes(id))),'already_booked');
 need(walletBalances(state).wallet>=posted.grossKopecks,'wallet_insufficient_or_divergence');
 return {...state,events:[...state.events,{id:posted.providerRef,kind:'provider_aggregate_charge',scopeKey:aggregate.scopeKey,rowDigest:aggregate.rowDigest,providerRef:posted.providerRef,evidenceRef:posted.evidenceRef,amountCents:posted.grossKopecks,amountKopecks:posted.grossKopecks,coveredOrderIds:covered,individualPurchaseProven:false}]};
}
