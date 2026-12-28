// Fixed owner-review contracts. No code identities, report identifiers or financial data in public source.
import {validateWithdrawalCohort} from './historicalWithdrawalReview.mjs';
export const WITHDRAWAL_SIZES=Object.freeze([54,56,58]);
const freezeScope=(article,gtin,expected,action)=>Object.freeze({article,gtin,expected,action});
export const WITHDRAWAL_SCOPES=Object.freeze({
 54:freezeScope('bini-black-54','04621208023026',778,'withdrawal_black54_cohort_readonly'),
 56:freezeScope('bini-black-56','04621208023002',767,'withdrawal_black56_cohort_readonly'),
 58:freezeScope('bini-black-58','04621208023033',827,'withdrawal_cohort_readonly')
});
const nat=(n,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const iso=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const fresh=(at,now)=>Number.isFinite(Date.parse(at))&&Date.parse(at)<=now+10000&&now-Date.parse(at)<=120000;
const sum=(rows,key)=>rows.reduce((n,r)=>n+r[key],0);
export function adultWithdrawalCapabilities(r){
 const actions=r?.adultWithdrawalActions;
 const exact=r?.readOnly===true&&r?.enabled===true&&r?.withdrawalReviewReadOnly===true&&r?.article===WITHDRAWAL_SCOPES[58].article&&Array.isArray(r.articles)&&r.articles.length===3&&new Set(r.articles).size===3&&WITHDRAWAL_SIZES.every(s=>r.articles.includes(WITHDRAWAL_SCOPES[s].article))&&Array.isArray(actions)&&actions.length===2&&new Set(actions).size===2&&[54,56].every(s=>actions.includes(WITHDRAWAL_SCOPES[s].action));
 return {sizes:exact?[54,56]:[],economics:exact&&r.adultEconomicReview===true};
}
export function validateSizedWithdrawalCohort(r,size,now=Date.now()){
 if(!WITHDRAWAL_SIZES.includes(size)||!r)return null;
 const s=WITHDRAWAL_SCOPES[size];
 if(r.article!==s.article||r.gtin!==s.gtin||r.expectedHistorical!==s.expected||!nat(r.confirmedHistorical,s.expected))return null;
 const core=validateWithdrawalCohort({...r,article:'bini-black-58'},now);
 return core?{...core,size,article:s.article,gtin:s.gtin}:null;
}
export const proofFresh=(proof,now=Date.now())=>!!proof?.complete&&fresh(proof.checkedAt,now);
const keys=(v,allowed)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>allowed.includes(k));
function validateGroups(r){
 if(!keys(r,['quantity','groupCount','totalMinor','groups'])||!nat(r.quantity,3000)||!nat(r.groupCount,3000)||r.groupCount>r.quantity||!nat(r.totalMinor)||!Array.isArray(r.groups)||r.groups.length!==r.groupCount)return null;
 const seen=new Set();
 for(const g of r.groups){
  if(!keys(g,['date','reportDate','quantity','totalMinor'])||!iso(g.date)||!iso(g.reportDate)||g.date>g.reportDate||!nat(g.quantity,3000)||g.quantity<1||!nat(g.totalMinor))return null;
  const k=g.date+'|'+g.reportDate;if(seen.has(k))return null;seen.add(k);
 }
 if(sum(r.groups,'quantity')!==r.quantity||sum(r.groups,'totalMinor')!==r.totalMinor)return null;
 return {quantity:r.quantity,groupCount:r.groupCount,totalMinor:r.totalMinor,groups:r.groups.map(g=>({date:g.date,reportDate:g.reportDate,quantity:g.quantity,totalMinor:g.totalMinor})).sort((a,b)=>a.date.localeCompare(b.date)||a.reportDate.localeCompare(b.reportDate))};
}
// Fixed labels; no free-form text from an external source.
export const EXCEPTION_LABELS=Object.freeze({
 foreign:'Отгрузки или доставка через иностранный склад/кластер',
 ozon_buyout:'Выкуп Ozon, отдельно от розничных продаж',
 already_marked:'Продажи с ранее переданным кодом',
 pending_primary:'Отчёт за период ещё не закрыт',
 return_in_transit:'Возврат в пути или на проверке',
 seller_return:'Возврат или вывоз продавцом',
 inventory:'Остатки / иные движения',
 writeoff:'Списание / иное отдельное основание',
 early:'До доступности исторических кодов',
 same_day:'В день доступности исторических кодов',
 unclassified:'Требуется отдельная классификация',
 missing_identity:'Нет подтверждения конкретного КИЗ'
});
export function validateAdultWithdrawalEconomics(r){
 if(!keys(r,['version','readOnly','legalReady','sendEnabled','individualSaleMappingKnown','shipmentModVerified','manifestSha256','sizes','exceptionsNonAdditive'])||r.version!=='withdrawal-adult-economic-review-v1'||r.readOnly!==true||r.legalReady!==false||r.sendEnabled!==false||r.individualSaleMappingKnown!==false||r.shipmentModVerified!==false||!hash(r.manifestSha256)||!Array.isArray(r.sizes)||r.sizes.length!==3||r.exceptionsNonAdditive!==true)return null;
 const sizes={};
 for(const row of r.sizes){
  if(!keys(row,['article','gtin','expectedHistorical','main','conditional','exceptions']))return null;
  const size=WITHDRAWAL_SIZES.find(s=>WITHDRAWAL_SCOPES[s].article===row.article);if(!size||sizes[size])return null;
  const scope=WITHDRAWAL_SCOPES[size];if(row.gtin!==scope.gtin||row.expectedHistorical!==scope.expected)return null;
  const main=validateGroups(row.main),conditional=validateGroups(row.conditional);if(!main||!conditional||main.quantity+conditional.quantity>scope.expected||!Array.isArray(row.exceptions)||row.exceptions.length>Object.keys(EXCEPTION_LABELS).length)return null;
  const exceptions=[],seen=new Set();for(const e of row.exceptions){
   if(!keys(e,['category','quantity','totalMinor'])||!Object.hasOwn(EXCEPTION_LABELS,e.category)||seen.has(e.category)||!nat(e.quantity,3000)||e.quantity<1||!(e.totalMinor===null||nat(e.totalMinor)))return null;
   seen.add(e.category);exceptions.push({category:e.category,quantity:e.quantity,totalMinor:e.totalMinor});
  }
  sizes[size]={size,article:row.article,gtin:row.gtin,expectedHistorical:row.expectedHistorical,main,conditional,exceptions};
 }
 return {manifestSha256:r.manifestSha256,sizes,legalReady:false};
}
// This is chronology only, not an allocation. We report conditional rows after the last day of full cohort availability;
// same-day and earlier rows remain separate even where a cumulative quantity might suffice.
export function dateProofProjection(schedule,cohort,now=Date.now()){
 if(!schedule||!proofFresh(cohort,now)||cohort.size!==schedule.size||cohort.expected!==schedule.expectedHistorical||!Array.isArray(cohort.eligibilityByDay)||!cohort.eligibilityByDay.length)return null;
 const last=cohort.eligibilityByDay.reduce((d,e)=>d>e.date?d:e.date,'');
 const count=(group,predicate)=>sum(group.groups.filter(predicate),'quantity');
 return {latestEligibilityDate:last,mainAfterLast:count(schedule.main,g=>g.date>last),mainNotAfterLast:count(schedule.main,g=>g.date<=last),conditionalAfterLast:count(schedule.conditional,g=>g.date>last),conditionalNotAfterLast:count(schedule.conditional,g=>g.date<=last),legalReady:false};
}
