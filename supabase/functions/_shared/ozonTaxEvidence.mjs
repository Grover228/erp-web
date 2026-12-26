// Ozon official source preview. No rows from this module are verified tax cash entries.
import {amountCents,dateOnly} from "./usnTaxCore.mjs";
const fail=s=>{throw Error(s)};
const add=(a,b)=>{const c=a+b;if(!Number.isSafeInteger(c))fail("money_overflow");return c;};
const rub=v=>{if(v===""||v===null||v===undefined)return 0;const n=amountCents(v);if(n<0)fail("negative_magnitude");return n;};
const normalize=s=>String(s??"").trim().toLowerCase().replace(/ё/g,"е").replace(/\s+/g," ");
const labels={
 article:"Артикул",
 shipment:"Месяц отправления",
 received:"Месяц получения предварительной оплаты за заказ",
 receivedAmount:"Сумма предварительной оплаты (с учетом НДС)",
 realized:"Месяц реализации",
 realizedAmount:"Сумма реализации",
 returned:"Месяц возвращения предварительной оплаты",
 returnedAmount:"Сумма возвращенной предварительной оплаты"
};
const b2bLabels={
 posting:"Номер заказа",
 currency:"Наименование и код валюты",
 article:"Артикул",
 received:"Дата получения предварительной оплаты",
 receivedAmount:"Сумма предварительной оплаты (в том числе НДС)",
 realized:"Дата реализации",
 realizedAmount:"Реализовано на сумму, руб. (в том числе НДС)",
 returned:"Дата возвращения предварительной оплаты",
 returnedAmount:"Возвращено на сумму, руб. (в том числе НДС)"
};
export const B2C_SOURCE="https://seller-edu.ozon.ru/libra/finances-documents/documents/otchet-po-predoplatam";
export const B2B_SOURCE="https://seller-edu.ozon.ru/libra/finances-documents/documents/otchet-po-predoplatam-b2b";
const month=x=>{if(typeof x!=="string"||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(x))fail("bad_period");return x;};
function parsePeriod(value,kind,excelDate){
 if(value===""||value===null||value===undefined)return null;
 if(typeof value==="number"&&excelDate){const parsed=excelDate(value);if(!parsed)fail("bad_date");value=parsed;}
 if(typeof value!=="string")fail("bad_date");
 let text=value.trim();
 const iso=/^(20\d{2})-(\d{2})-(\d{2})(?:T00:00:00(?:\.000)?Z)?$/.exec(text),ru=/^(\d{2})\.(\d{2})\.(20\d{2})$/.exec(text),mm=/^(\d{2})\.(20\d{2})$/.exec(text);
 if(iso)text=dateOnly(iso[1]+"-"+iso[2]+"-"+iso[3]);
 else if(ru)text=dateOnly(ru[3]+"-"+ru[2]+"-"+ru[1]);
 else if(mm)text=mm[2]+"-"+mm[1];
 if(kind==="b2b")return dateOnly(text);
 if(/^20\d{2}-\d{2}-\d{2}$/.test(text))text=text.slice(0,7);
 return month(text);
}
export function inspectAdvanceGrid(grid,{kind,reportMonth,excelDate}){
 const target=month(reportMonth);if(!["b2c","b2b"].includes(kind)||!Array.isArray(grid)||grid.length>30010)fail("unknown_template");
 // This exact-header adapter is based on published layouts. Unknown/changed layout fails closed.
 const schema=kind==="b2c"?labels:b2bLabels, required=Object.entries(schema),need=required.map(([k,v])=>[k,normalize(v)]);
 let found=[];
 for(let i=0;i<Math.min(30,grid.length);i++){
  const row=grid[i].map(normalize),matches=need.map(([k,v])=>[k,row.reduce((arr,c,j)=>c===v?[...arr,j]:arr,[])]);
  if(matches.every(([,indexes])=>indexes.length===1))found.push({i,index:Object.fromEntries(matches.map(([k,indexes])=>[k,indexes[0]]))});
 }
 if(found.length!==1)fail("unknown_or_ambiguous_header");
 const {i,index}=found[0], totals={received:0,realized:0,returned:0};let count=0;const flows=[];
 for(let j=i+1;j<grid.length;j++){
  const row=grid[j];if(!row.some(v=>v!==""&&v!==null&&v!==undefined))continue;
  if(!String(row[index.article]??"").trim())fail("unidentified_row");
  if(kind==="b2b"&&!String(row[index.posting]??"").trim())fail("unidentified_row");
  if(kind==="b2b"&&!/^(?:RUB|643|российский рубль(?:\s*\(?643\)?)?)$/i.test(String(row[index.currency]??"").trim()))fail("currency_scope");
  const parts={};
  for(const k of ["received","realized","returned"]){
   const p=parsePeriod(row[index[k]],kind,excelDate),amount=rub(row[index[k+"Amount"]]);
   if(amount&&!p)fail("amount_without_period");
   if(p&&amount){const eventMonth=p.slice(0,7);if(eventMonth===target){totals[k]=add(totals[k],amount);parts[k]={period:p,amount};}}
  }
  // If report includes duplicate identical legitimate aggregated B2C rows, preserve both physically.
  // Never dedupe B2C by article/amount; document revision is the identity, not row content.
  if(Object.keys(parts).length)flows.push({line:j+1,...parts});
  count++;
 }
 return {kind,reportMonth:target,precision:kind==="b2c"?"month":"day",rowCount:count,totals,flows,verified:false};
}
function evidenceID(d){
 if(!d||!["b2c","b2b","realization"].includes(d.kind)||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(d.reportMonth)||!/^([0-9a-f]{64})$/.test(d.digest)||!d.accountScope||typeof d.accountScope!=="string")fail("bad_document");
 return JSON.stringify([d.accountScope,d.reportMonth,d.kind]);
}
export function chooseDocument(previous,next,{supersedes}={}){
 const key=evidenceID(next);
 if(previous){
  if(evidenceID(previous)!==key)fail("document_scope_conflict");
  if(previous.digest===next.digest)return {state:"repeat",selected:previous};
  if(supersedes!==previous.digest)fail("revision_requires_review");
 }
 return {state:previous?"replacement_reviewed":"new_preview",selected:next};
}
export function reconcileMonth({month:target,realization,advanceB2C,advanceB2B,coverage={},cashEvents=[]}){
 month(target);
 if(!target.startsWith("2027-"))fail("outside_usn_period");
 const issues=[];
 if(!realization||realization.reportMonth!==target||realization.kind!=="realization")return {state:"missing_realization",taxReady:false};
 // These are documented report magnitudes already AFTER buyer discounts. Never subtract service-discount points again.
 const sold=rub(realization.buyerSales),returned=rub(realization.buyerReturns),partnerSales=rub(realization.partnerSales),partnerReturns=rub(realization.partnerReturns);
 const goods=add(sold,-returned),partner=add(partnerSales,-partnerReturns);
 const check=(d,k)=>{
  if(!d||d.kind!==k||d.reportMonth!==target||d.verified!==false){issues.push("advance_"+k+"_missing");return null;}
  const t=d.totals;for(const key of ["received","realized","returned"]){if(!Number.isSafeInteger(t?.[key])||t[key]<0)fail("bad_advance_total");}return t;
 };
 const b2c=check(advanceB2C,"b2c");
 // B2B absent only if owner checked period's official export/list and documented no such data.
 const b2b=advanceB2B?check(advanceB2B,"b2b"):coverage.b2bNoneConfirmed===true?{received:0,realized:0,returned:0}:null;
 if(!b2b)issues.push("advance_b2b_missing");
 const total=b2c&&b2b?Object.fromEntries(["received","realized","returned"].map(k=>[k,add(b2c[k],b2b[k])])):null;
 if(total&&total.realized>sold)issues.push("advance_applied_exceeds_realization");
 const buyerCashCandidate=total&&!issues.includes("advance_applied_exceeds_realization")?add(add(add(goods,total.received),-total.realized),-total.returned):null;
 if(coverage.allMethods!==true)issues.push("payment_method_coverage_unknown");
 if(coverage.actualRefundDates!==true)issues.push("refund_dates_unknown");
 if(coverage.transitionChecked!==true)issues.push("regime_boundary_unchecked");
 if(coverage.partnerCashDates!==true&&partner!==0)issues.push("partner_cash_dates_unknown");
 if(coverage.otherDocumentsComplete!==true)issues.push("buyouts_compensation_premiums_unchecked");
 // Cash entries are exact uniquely evidenced events, never generated from month summaries.
 // No special handling of other income via guess or duplicate inclusion.
 const seen=new Set();let cash=0;
 for(const e of cashEvents){
  if(!e||typeof e.eventId!=="string"||!e.eventId.trim()||seen.has(e.eventId)||typeof e.evidence!=="string"||!e.evidence.trim()||!["buyer_payment","buyer_refund","partner_cash","partner_refund","money_premium","compensation","buyout","buyout_refund","delivery_cash","delivery_refund"].includes(e.kind)||e.verified!==true||dateOnly(e.date).slice(0,7)!==target||e.regime!=="usn_2027"||!Number.isSafeInteger(e.amount)||e.amount===0)fail("unverified_or_duplicate_cash_event");
  const refund=e.kind.endsWith("_refund");if(refund?e.amount>=0:e.amount<=0)fail("bad_cash_sign");
  if(refund&&(e.priorRegime!=="usn_2027"||typeof e.originalEventId!=="string"||!e.originalEventId.trim()))fail("prior_regime_refund_review");
  seen.add(e.eventId);cash=add(cash,e.amount);
 }
 if(!cashEvents.length||coverage.exactEventsComplete!==true)issues.push("exact_daily_evidence_missing");
 // Same gross economic amount is a useful reconciliation only, not cash-date proof.
 return {state:"preview_only",taxReady:false,reportMonth:target,realizationBuyerNet:goods,partnerNet:partner,realizationNet:add(goods,partner),advance:total,buyerCashCandidate,cashEventTotal:cashEvents.length?cash:null,issues:[...new Set(issues)],precision:"month"};
}

// Documented header labels for the July 2026 onward report. Reject altered/merged
// layouts that cannot be mapped unambiguously; a real approved fixture is still needed.
export function inspectRealizationGrid(grid,{reportMonth}){
 const target=month(reportMonth);
 if(!Array.isArray(grid)||grid.length>30010)fail("unknown_template");
 const norm=x=>normalize(x).replace(/[.,]/g,"");
 const sale="реализовано на сумму руб",refund="возвращено на сумму руб",bonus="выплаты по механикам лояльности партнеров руб",article="артикул";
 const indices=(row,k)=>row.reduce((out,x,i)=>norm(x)===k?[...out,i]:out,[]);
 const headers=[];
 for(let i=0;i<Math.min(30,grid.length);i++){
  const row=grid[i],sa=indices(row,sale),re=indices(row,refund),pa=indices(row,bonus),ar=indices(row,article);
  if(sa.length===1&&re.length===1&&pa.length===2&&ar.length===1&&sa[0]<pa[0]&&pa[0]<re[0]&&re[0]<pa[1])headers.push({i,sa:sa[0],re:re[0],ps:pa[0],pr:pa[1],ar:ar[0]});
 }
 if(headers.length!==1)fail("unknown_or_ambiguous_header");
 const h=headers[0];let buyerSales=0,buyerReturns=0,partnerSales=0,partnerReturns=0,count=0,footer=false,reportedBuyer=null,reportedPartner=null;
 for(let i=h.i+1;i<grid.length;i++){
  const row=grid[i];if(!row.some(v=>v!==""&&v!==null&&v!==undefined))continue;
  const tags=row.map(norm);
  const totalBuyer=tags.findIndex(x=>x==="итого реализовано (за вычетом возвратов)"),totalPartner=tags.findIndex(x=>x==="всего выплат от партнеров");
  if(totalBuyer>=0||totalPartner>=0){
   footer=true;const pos=totalBuyer>=0?totalBuyer:totalPartner;
   const nums=row.slice(pos+1).filter(x=>x!==""&&x!==null&&x!==undefined&&/^-?\d+(?:[.,]\d{1,2})?$/.test(String(x).trim()));
   if(nums.length!==1)fail("ambiguous_footer");
   const val=amountCents(nums[0]);
   if(totalBuyer>=0){if(reportedBuyer!==null)fail("duplicate_footer");reportedBuyer=val;}else{if(reportedPartner!==null)fail("duplicate_footer");reportedPartner=val;}continue;
  }
  if(footer)fail("unknown_footer_row");
  if(!String(row[h.ar]??"").trim())fail("unidentified_row");
  buyerSales=add(buyerSales,rub(row[h.sa]));buyerReturns=add(buyerReturns,rub(row[h.re]));
  partnerSales=add(partnerSales,rub(row[h.ps]));partnerReturns=add(partnerReturns,rub(row[h.pr]));count++;
 }
 if(reportedBuyer===null||reportedPartner===null||reportedBuyer!==buyerSales-buyerReturns||reportedPartner!==partnerSales-partnerReturns)fail("footer_total_mismatch");
 const fmt=n=>(n/100).toFixed(2);
 return {kind:"realization",reportMonth:target,rowCount:count,buyerSales:fmt(buyerSales),buyerReturns:fmt(buyerReturns),partnerSales:fmt(partnerSales),partnerReturns:fmt(partnerReturns),verified:false};
}
