// Independent financial control: never infer missing amounts or modify historical ERP costs.
const fail=code=>{throw Error(code)};
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const array=(x,code)=>{if(!Array.isArray(x))fail(code);return x};
function add(a,b){const n=a+b;if(!Number.isSafeInteger(n))fail("money_overflow");return n;}
export function cents(x){
 if(!object(x)||x.currency!=="RUB"||!["string","number"].includes(typeof x.amount))fail("money_shape");
 const m=/^(-?)([0-9]+)(?:\.([0-9]+))?$/.exec(String(x.amount));
 if(!m||/[1-9]/.test((m[3]||"").slice(2)))fail("money_precision");
 const n=Number(m[2])*100+Number((m[3]||"").padEnd(2,"0").slice(0,2));
 if(!Number.isSafeInteger(n))fail("money_overflow");
 return m[1]?-n:n;
}
export function accrualId(v){
 if(typeof v==="number"&&(!Number.isSafeInteger(v)||v<=0))fail("unsafe_accrual_id");
 if(!["number","string"].includes(typeof v)||!/^[1-9][0-9]{0,19}$/.test(String(v)))fail("invalid_accrual_id");
 return String(v);
}
export function completedDays(now=new Date(),count=7){
 const local=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
 const p=Object.fromEntries(local.map(x=>[x.type,x.value])),today=Date.parse(p.year+"-"+p.month+"-"+p.day+"T00:00:00Z");
 return Array.from({length:count},(_,i)=>new Date(today-(i+1)*86400000).toISOString().slice(0,10));
}
export function summarizeDay(day,rows){
 const s={count:rows.length,net:0,sales:0,commission:0,services:0,bonus:0,residual:0,missing_commission:0,commission_conflicts:0,unclassified_rows:0,differing_rows:0,fees:[]};
 const fees=new Map(),seen=new Set();
 for(const r of rows){
  if(!object(r)||r.date!==day)fail("accrual_date_mismatch");
  const id=accrualId(r.accrual_id);if(seen.has(id))fail("duplicate_accrual");seen.add(id);
  const net=cents(r.total_amount);let sales=0,commission=0,services=0,bonus=0,unclassified=false;
  const fee=(type,amount)=>{
   const value=cents(amount);services=add(services,value);
   const key=type==null?"unclassified":String(type);
   const old=fees.get(key)||{type_id:key,amount:0,count:0};old.amount=add(old.amount,value);old.count++;fees.set(key,old);
  };
  if(r.accrued_category==="POSTING"){
   if(!object(r.posting))fail("posting_shape");
   for(const p of array(r.posting.products,"posting_products_shape")){
    if(!object(p))fail("posting_product_shape");
    const c=p.commission;
    if(c!=null){
     if(!object(c))fail("commission_shape");
     const sale=c.sale_amount??c.seller_price;
     if(sale!=null)sales=add(sales,cents(sale));else unclassified=true;
     const old=c.sale_commission==null?null:cents(c.sale_commission),next=c.commission==null?null:cents(c.commission);
     if(old!==null&&next!==null&&old!==next)s.commission_conflicts++;
     if(old===null&&next===null)s.missing_commission++;
     else commission=add(commission,old??next);
     // Observed legacy format includes bonus in sale_amount; new format reports it separately.
     // Never infer a bonus from a residual. Missing or conflicting data remain visible.
     if(old===null&&next!==null&&c.bonus!=null)bonus=add(bonus,cents(c.bonus));
    }
    const d=p.delivery;
    if(d!=null){
     if(!object(d))fail("delivery_shape");
     if(Array.isArray(d.services)&&d.services.length)for(const x of d.services)fee(x.type_id,x.accrued);
     else if(d.total_accrued!=null)fee(null,d.total_accrued);
     else if(d.services!=null&&!Array.isArray(d.services))fail("delivery_services_shape");
    }
   }
  }else if(r.accrued_category==="ITEM"){
   for(const g of array(r.item_fees?.fees,"item_fees_shape"))for(const f of array(g.fees,"item_fee_group_shape"))fee(f.type_id,f.accrued);
  }else if(r.accrued_category==="NON_ITEM"){
   if(!object(r.non_item_fee))fail("non_item_fee_shape");
   fee(r.non_item_fee.type_id,r.non_item_fee.accrued);
  }else unclassified=true;
  if(r.container_fees!=null)unclassified=true;
  const residual=add(add(add(add(net,-sales),-commission),-services),-bonus);
  for(const [k,v] of Object.entries({net,sales,commission,services,bonus,residual}))s[k]=add(s[k],v);
  if(residual!==0)s.differing_rows++;
  if(unclassified)s.unclassified_rows++;
 }
 s.fees=[...fees.values()].sort((a,b)=>a.type_id.localeCompare(b.type_id));
 return s;
}
export async function collectDay(request,day){
 let last_id="";const cursors=new Set(),rows=[],ids=new Set();
 for(let page=0;page<100;page++){
  const result=await request("/v1/finance/accrual/by-day",{date:day,last_id});
  if(!object(result)||!Array.isArray(result.accruals)||!Object.hasOwn(result,"last_id"))fail("accrual_page_shape");
  for(const r of result.accruals){
   const id=accrualId(r?.accrual_id);if(ids.has(id))fail("duplicate_accrual");ids.add(id);rows.push(r);
   if(rows.length>10000)fail("accrual_row_limit");
  }
  const next=result.last_id;
  if(next===null||next===""||next===0||next==="0")return {day,rows,summary:summarizeDay(day,rows)};
  if(typeof next==="number"&&!Number.isSafeInteger(next))fail("unsafe_cursor");
  if(!["string","number"].includes(typeof next)||String(next).length>4096||cursors.has(String(next))||!result.accruals.length)fail("accrual_cursor_loop");
  last_id=String(next);cursors.add(last_id);
 }
 fail("accrual_page_limit");
}
export async function collectWindow(request,days){
 const snapshots=[],ids=new Set();
 for(const day of days){
  const s=await collectDay(request,day);
  for(const r of s.rows){const id=accrualId(r.accrual_id);if(ids.has(id))fail("duplicate_accrual_across_days");ids.add(id);}
  snapshots.push(s);
 }
 if(new TextEncoder().encode(JSON.stringify(snapshots)).byteLength>4000000)fail("finance_size_limit");
 return snapshots;
}
export function cronToken(header){return typeof header==="string"?/^Bearer ([a-f0-9]{64})$/.exec(header)?.[1]??null:null;}

export function historicalWindow(endDay,now=new Date()){
 if(typeof endDay!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(endDay))fail("invalid_backfill_date");
 const end=Date.parse(endDay+"T00:00:00Z");
 if(!Number.isFinite(end)||new Date(end).toISOString().slice(0,10)!==endDay||endDay>completedDays(now,1)[0]||endDay<"2000-01-07")fail("invalid_backfill_date");
 return Array.from({length:7},(_,i)=>new Date(end-i*86400000).toISOString().slice(0,10));
}


/** A completed calendar month in Moscow, with bounded seven-day API batches. */
export function completedMonth(month,now=new Date()){
 if(typeof month!=="string"||!/^\d{4}-\d{2}$/.test(month)||month<"2000-02")fail("invalid_finance_month");
 const first=Date.parse(month+"-01T00:00:00Z");
 if(!Number.isFinite(first)||new Date(first).toISOString().slice(0,7)!==month)fail("invalid_finance_month");
 const end=new Date(first);end.setUTCMonth(end.getUTCMonth()+1);
 const to=new Date(end.getTime()-86400000).toISOString().slice(0,10);
 if(to>completedDays(now,1)[0])fail("incomplete_finance_month");
 const days=[];for(let t=first;t<end.getTime();t+=86400000)days.push(new Date(t).toISOString().slice(0,10));
 const batchEnds=[];for(let i=days.length-1;i>=0;i-=7)batchEnds.push(days[i]);
 return {from:days[0],to,until:end.toISOString(),days,batchEnds};
}
/** Compare saved API evidence to legacy rows without changing either register. */
export function compareFinanceMonth(window,snapshots,ledger){
 const byDay=new Map(),byId=new Map(),apiIds=new Set(),daySet=new Set(window.days);
 for(const row of ledger){
  const day=new Date(row.operation_date).toISOString().slice(0,10),id=String(row.operation_id);
  if(!daySet.has(day)||byId.has(id))fail("invalid_legacy_month_rows");
  byId.set(id,row);const group=byDay.get(day)||[];group.push(row);byDay.set(day,group);
 }
 const seenDays=new Set(),days=[];
 for(const snap of snapshots){
  if(!daySet.has(snap.day)||seenDays.has(snap.day))fail("invalid_finance_month_rows");seenDays.add(snap.day);
  const summary=summarizeDay(snap.day,snap.raw_accruals);
  const ids=new Set();let missing=0,changed=0;
  for(const raw of snap.raw_accruals){
   const id=accrualId(raw.accrual_id);if(apiIds.has(id))fail("duplicate_accrual_across_days");apiIds.add(id);ids.add(id);
   const row=byId.get(id);
   if(!row)missing++;
   else if(cents({currency:"RUB",amount:row.amount})!==cents(raw.total_amount)||new Date(row.operation_date).toISOString().slice(0,10)!==snap.day)changed++;
  }
  const group=byDay.get(snap.day)||[];
  let net=0,commission=0;
  for(const row of group){net=add(net,cents({currency:"RUB",amount:row.amount}));commission=add(commission,cents({currency:"RUB",amount:row.sale_commission}));}
  days.push({day:snap.day,refreshed_at:snap.refreshed_at,summary,ledger_count:group.length,ledger_net:net/100,ledger_commission:commission/100,missing_in_erp:missing,changed_in_erp:changed,absent_from_api:group.filter(row=>!ids.has(String(row.operation_id))).length});
 }
 return {days:days.sort((a,b)=>b.day.localeCompare(a.day)),missing_days:window.days.filter(d=>!seenDays.has(d)),expected_days:window.days.length,from:window.from,to:window.to};
}
