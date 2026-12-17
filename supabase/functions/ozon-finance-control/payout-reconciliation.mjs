// Read-only cash reconciliation. Never turn a cash-flow row into new revenue.
import { cents } from "./logic.mjs";

const DATE=/^\d{4}-\d\d-\d\d$/;
function day(x) {
  const s=String(x??"").slice(0,10);
  if(!DATE.test(s)) throw Error("invalid_reconciliation_date");
  const value=new Date(s+"T00:00:00Z");
  if(!Number.isFinite(+value)||value.toISOString().slice(0,10)!==s) throw Error("invalid_reconciliation_date");
  return s;
}
const daysApart=(a,b)=>(Date.parse(b)-Date.parse(a))/86400000;
const rub=(v)=>cents({currency:"RUB",amount:v});
const refs=(value)=>[...new Set((Array.isArray(value)?value:[]).map(String).filter(x=>/^\d{6,20}$/.test(x)))].sort();
const equal=(a,b)=>a.length>0&&a.length===b.length&&a.every((x,i)=>x===b[i]);
const push=(map,k,value)=>map.set(k,[...(map.get(k)??[]),value]);

export function reconcilePayouts({cashFlowDetails,bankRows,accountId,asOf,maxLagDays=70}) {
  if(!Array.isArray(cashFlowDetails)||!Array.isArray(bankRows)||!accountId) throw Error("invalid_reconciliation_input");
  if(!Number.isInteger(maxLagDays)||maxLagDays<1||maxLagDays>90) throw Error("invalid_reconciliation_lag");
  const today=day(asOf), transfers=new Map(), bank=new Map(), positive=new Map();
  for(const x of cashFlowDetails){
    const amount=rub(x.invoice_transfer);
    if(amount<=0)continue;
    const from=day(x.period?.begin),to=day(x.period?.end);
    if(from>to||to>today)throw Error("invalid_reconciliation_period");
    const key=from+"/"+to, reference=refs(x.invoice_references);
    const previous=transfers.get(key);
    if(previous&&(previous.amount!==amount||previous.reference.join(",")!==reference.join(",")))throw Error("conflicting_transfer_period");
    transfers.set(key,{key,report_from:from,report_to:to,amount,reference});
  }
  for(const x of bankRows){
    if(x.account_id!==accountId||x.type!=="income"||x.marketplace!=="ozon")continue;
    const date=day(x.operation_date);
    if(date>today)continue;
    const amount=rub(x.amount);
    if(amount<=0)continue;
    if(typeof x.id!=="string"||!x.id||bank.has(x.id))throw Error("duplicate_or_missing_bank_row_id");
    const row={id:x.id,date,amount,reference:refs(x.invoice_references)};
    bank.set(x.id,row);push(positive,amount,row);
  }
  const pools=new Map();
  for(const row of transfers.values()){
    pools.set(row.key,(positive.get(row.amount)??[]).filter(b=>{
      const age=daysApart(row.report_from,b.date);
      return age>=0&&age<=maxLagDays&&(!row.reference.length||!b.reference.length||equal(row.reference,b.reference));
    }));
  }
  const outcomes=new Map(),used=new Set();
  function pass(eligible,status){
    const left=new Map(),right=new Map();
    for(const [key, candidates] of pools){
      if(outcomes.has(key))continue;
      for(const b of candidates){
        if(used.has(b.id)||!eligible(transfers.get(key),b))continue;
        push(left,key,b);push(right,b.id,key);
      }
    }
    for(const [key, candidates] of left){
      if(candidates.length!==1||right.get(candidates[0].id).length!==1)continue;
      const b=candidates[0]; outcomes.set(key,{status,bank_id:b.id,bank_date:b.date});used.add(b.id);
    }
  }
  pass((a,b)=>equal(a.reference,b.reference),"confirmed_reference");
  pass(()=>true,"amount_candidate");
  const rows=[...transfers.values()].map(x=>{
    const match=outcomes.get(x.key);
    return {report_from:x.report_from,report_to:x.report_to,amount_cents:x.amount,
      ...(match??{status:pools.get(x.key).length?"ambiguous":"not_seen_in_bank",bank_id:null,bank_date:null})};
  }).sort((a,b)=>a.report_from.localeCompare(b.report_from));
  return {rows, totals:rows.reduce((t,r)=>({...t,[r.status]:(t[r.status]??0)+r.amount_cents}),{})};
}
