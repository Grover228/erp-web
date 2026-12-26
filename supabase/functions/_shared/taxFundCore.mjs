// Virtual tax reserve, 2027 USN income 6%, no employees. All amounts integer kopecks.
// No balance/expense/payment writes. Only explicitly verified cash events & ENS allocations.
import {RULES_2027,taxCalc,dateOnly,moscowToday,prevDay} from "./usnTaxCore.mjs";
const start="2027-01-01",end="2027-12-31",cutoff="2028-07-03";
const keys=["usn","fixed","additional"];
const max=Number.MAX_SAFE_INTEGER;
const fail=x=>{throw Error(x)};
const money=x=>{if(!Number.isSafeInteger(x)||Math.abs(x)>max)fail("bad_amount");return x;};
const add=(a,b)=>money(a+b);
const sum=a=>a.reduce(add,0);
const iso=s=>dateOnly(s);
const ref=x=>typeof x==="string"&&x.trim().length>0&&x.length<=200;
const daysBetween=(a,b)=>Math.round((Date.parse(b+"T00:00:00Z")-Date.parse(a+"T00:00:00Z"))/86400000);
const clamp=x=>Math.max(0,x);
const dates=["2027-04-28","2027-07-28","2027-10-28","2027-12-28"];
export function fixedContributionPlan(){
 const fixed=RULES_2027.fixed;
 return dates.map((date,i)=>({date,amount:Math.floor(fixed*(i+1)/4)-Math.floor(fixed*i/4),kind:"recommended_fixed_installment"}));
}
export function computeTaxFund({activation,asOf,coverage,receipts=[],payments=[],accounts=[]}){
 const today=iso(asOf);
 if(today<start||activation?.enabled!==true||activation?.regime!=="usn_income_6"||activation?.effectiveDate!==start||activation?.noEmployees!==true||activation?.vatExemptConfirmed!==true||!ref(activation?.transitionEvidence)||typeof activation?.deductAdditional!=="boolean")return {state:"inactive",reserve:null,available:null,fixedPlan:fixedContributionPlan()};
 const expected= today>end?end:prevDay(today);
 // On Jan 1 no closed day; absence is not zero. Require complete verified cumulative cash and ENS coverage.
 if(expected<start||!coverage||coverage.complete!==true||coverage.ensComplete!==true||!ref(coverage.cashEvidence)||!ref(coverage.ensEvidence))return {state:"awaiting_evidence",reserve:null,available:null,fixedPlan:fixedContributionPlan()};
 const through=iso(coverage.cashThrough),ensThrough=iso(coverage.ensThrough);
 if(through<start||through>expected||ensThrough<start||ensThrough>today)return {state:"awaiting_evidence",reserve:null,available:null,fixedPlan:fixedContributionPlan()};
 const eventKeys=new Set(),docKeys=new Set(),cashRows=[];
 for(const r of receipts){
  const date=iso(r.date);
  if(!ref(r.eventId)||!ref(r.doc)||!ref(r.line)||!["ozon","yandex","direct_bank","cash","other"].includes(r.source)||!["income","refund","cash_bonus"].includes(r.kind)||r.verified!==true||date<start||date>through)fail("unverified_cash_event");
  const v=money(r.amount);
  if(v===0||(r.kind==="refund"?v>=0:v<=0))fail("cash_sign");
  const docKey=JSON.stringify([r.source,r.doc,r.line]);
  if(eventKeys.has(r.eventId)||docKeys.has(docKey))fail("duplicate_cash_event");
  eventKeys.add(r.eventId);docKeys.add(docKey);cashRows.push({date,amount:v});
 }
 // VAT threshold is 20m for 2027–2029 (228-ФЗ 04.07.2026); if crossed even once, this USN-only fund is incomplete.
 let cumulative=0,vatScopeReview=false;
 for(const r of [...cashRows].sort((a,b)=>a.date.localeCompare(b.date)||b.amount-a.amount)){cumulative=add(cumulative,r.amount);if(cumulative>2000000000)vatScopeReview=true;}
 const quarter=Math.ceil(Number(through.slice(5,7))/3);
 const calc=taxCalc(cashRows,quarter,activation.deductAdditional),last=calc.quarters.at(-1);
 const owed={usn:money(last.netRub*100),fixed:RULES_2027.fixed,additional:last.additional};
 const paid={usn:0,fixed:0,additional:0},paymentKeys=new Set();
 let unallocatedDeposit=0;
 const paymentEvents=new Map(),reversalAmounts=new Map();
 for(const p of payments){
  const date=iso(p.date),amount=money(p.amount);
  if(!ref(p.eventId)||!ref(p.evidence)||p.verified!==true||date<start||date>ensThrough||p.taxYear!==2027||amount===0||paymentKeys.has(p.eventId))fail("unverified_ens_event");
  paymentKeys.add(p.eventId);
  if(p.kind!=="unallocated_deposit"&&!keys.includes(p.kind))fail("unknown_ens_obligation");
  paymentEvents.set(p.eventId,p);
  if(amount<0&&!ref(p.reversalOf))fail("unverified_ens_reversal");
  if(p.kind==="unallocated_deposit")unallocatedDeposit=add(unallocatedDeposit,amount);
  else paid[p.kind]=add(paid[p.kind],amount);
 }
 for(const p of payments.filter(p=>p.amount<0)){
  const original=paymentEvents.get(p.reversalOf);
  if(!original||original.amount<=0||original.kind!==p.kind||original.date>p.date||original.eventId===p.eventId)fail("unverified_ens_reversal");
  const reversed=add(reversalAmounts.get(p.reversalOf)||0,-p.amount);
  if(reversed>original.amount)fail("unverified_ens_reversal");
  reversalAmounts.set(p.reversalOf,reversed);
 }
 if(keys.some(k=>paid[k]<0)||unallocatedDeposit<0)fail("negative_ens_position");
 const unpaid=Object.fromEntries(keys.map(k=>[k,clamp(owed[k]-paid[k])]));
 const excess=Object.fromEntries(keys.map(k=>[k,clamp(paid[k]-owed[k])]));
 // Four recommended equal installments; accumulate fixed contributions day-by-day in each cycle
 // so the planned amount reaches each installment deadline exactly. Full statutory liability remains separate.
 const fixedPlan=fixedContributionPlan();
 let reservedFixedTarget=0,cycleStart=start;
 const measureToday=through;
 for(const part of fixedPlan){
  if(measureToday>=part.date){reservedFixedTarget=add(reservedFixedTarget,part.amount);cycleStart=new Date(Date.parse(part.date+"T00:00:00Z")+86400000).toISOString().slice(0,10);continue;}
  if(measureToday>=cycleStart){const total=daysBetween(cycleStart,part.date)+1,elapsed=daysBetween(cycleStart,measureToday)+1;reservedFixedTarget=add(reservedFixedTarget,Math.floor(part.amount*elapsed/total));}
  break;
 }
 const reserveBy={usn:unpaid.usn,fixed:clamp(reservedFixedTarget-paid.fixed),additional:unpaid.additional};
 const reserve=sum(keys.map(k=>reserveBy[k]));
 const completeFresh=through===expected&&ensThrough>=expected;
 let liquid=null,available=null,shortage=null;
 const accountIds=activation.liquidAccountIds;
 if(Array.isArray(accountIds)&&accountIds.length>0&&new Set(accountIds).size===accountIds.length&&accounts.length===accountIds.length){
  const seen=new Set(),values=[];
  for(const a of accounts){
   if(!accountIds.includes(a.id)||seen.has(a.id)||a.currency!=="RUB"||a.active!==true||!["bank","card","cash"].includes(a.type)||a.confirmedBusiness!==true)fail("unverified_liquid_account");
   seen.add(a.id);values.push(money(a.balance));
  }
  liquid=sum(values);
  if(completeFresh&&!vatScopeReview){available=add(liquid,-reserve);shortage=clamp(-available);}
 }
 const quarterEnds=["2027-03-31","2027-06-30","2027-09-30","2027-12-31"];
 const cycles=fixedPlan.map((part,i)=>{
  const q=i<3?calc.quarters[i]:null,closed=i<3&&through>=quarterEnds[i];
  return {...part,fixed:part.amount,usn:i===3?0:q?money(q.payRub*100):null,usnState:i===3?"not_due":!q?"future":closed?"closed_calculation":"provisional",combined:i===3?part.amount:q?add(part.amount,money(q.payRub*100)):null};
 });
 const finalQuarter=through===end?calc.quarters[3]:null;
 return {state:vatScopeReview?"scope_review":completeFresh?"current":"stale",asOf:today,cashThrough:through,ensThrough,base:last.base,grossUSN:last.grossRub*100,owed,paid,unpaid,excess,unallocatedDeposit,fullObligation:sum(keys.map(k=>owed[k])),remainingObligation:sum(keys.map(k=>unpaid[k])),reservedFixedTarget,reserveBy,reserve:vatScopeReview?null:reserve,liquid,available,shortage,fixedPlan,cycles,annualFinal:finalQuarter?{amount:money(finalQuarter.payRub*100),reduction:money(finalQuarter.reduceRub*100),date:"2028-04-28"}:null,quarters:calc.quarters,deductAdditional:activation.deductAdditional,nextYearFinalDate:"2028-04-28",additionalDueDate:cutoff};
}
