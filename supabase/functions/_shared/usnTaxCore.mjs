// Tax workbench (IP, USN "income", 2027, no employees). Integer kopecks for source evidence.
// All figures from accrual-by-day are provisional; only confirmed cash register can be used for a declaration draft.
export const RULES_2027=Object.freeze({year:2027,rate:6,fixed:6115400,threshold:30000000,additionalCap:34292300,additionalRate:1,noticeForm:"КНД 1110355"});
const fail=x=>{throw new Error(x)};
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const arr=(x,code)=>{if(!Array.isArray(x))fail(code);return x};
const MAX=Number.MAX_SAFE_INTEGER;
export function amountCents(v){
 if(typeof v!=="number"&&typeof v!=="string")fail("bad_amount");
 const m=/^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(v).trim().replace(",","."));
 if(!m)fail("bad_amount");
 const n=Number(m[2])*100+Number((m[3]||"").padEnd(2,"0"));if(!Number.isSafeInteger(n)||n>MAX)fail("money_overflow");
 return m[1]?-n:n;
}
function money(x){if(!obj(x)||x.currency!=="RUB")fail("money_currency");return amountCents(x.amount);}
function safeAdd(a,b){const n=a+b;if(!Number.isSafeInteger(n))fail("money_overflow");return n;}
function inc(o,k,v){o[k]=safeAdd(o[k],v);}
const sum=(xs,fn)=>xs.reduce((s,x)=>safeAdd(s,fn(x)),0);
const dayReg=/^20\d{2}-\d{2}-\d{2}$/;
export function dateOnly(s){if(typeof s!=="string"||!dayReg.test(s))fail("bad_date");const a=new Date(s+"T00:00:00Z");if(!Number.isFinite(a.getTime())||a.toISOString().slice(0,10)!==s)fail("bad_date");return s;}
export function moscowToday(now=new Date()){const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return p.year+"-"+p.month+"-"+p.day;}
export function prevDay(s){return new Date(Date.parse(dateOnly(s)+"T00:00:00Z")-86400000).toISOString().slice(0,10);}
export function periodWindow(q,year=2027,now=new Date()){
 if(year!==RULES_2027.year||!Number.isInteger(q)||q<1||q>4)fail("bad_period");
 const from=year+"-01-01",end=year+"-"+["03-31","06-30","09-30","12-31"][q-1],today=moscowToday(now),to=today<=end?prevDay(today):end,days=[];
 if(to>=from)for(let t=Date.parse(from+"T00:00:00Z");t<=Date.parse(to+"T00:00:00Z");t+=86400000)days.push(new Date(t).toISOString().slice(0,10));
 return {year,quarter:q,from,to:days.length?to:null,end,closed:today>end,days};
}
function idOf(v){if(typeof v==="number"&&!Number.isSafeInteger(v))fail("unsafe_id");if(!["string","number"].includes(typeof v)||!/^[1-9]\d{0,19}$/.test(String(v)))fail("bad_accrual_id");return String(v);}
function issue(s,code,id){s.issues.push({code,id});}
/** Legacy price totals contain points. Current format price total does not; bonus can be monetary or an old award.
 * Never multiply by quantity: sale_price and coinvestment are signed totals for the product row.
 * Never derive revenue by subtracting commission or adding balance payout. */
export function parseAccrualDay(day,raw,allIds=new Set()){
 dateOnly(day);
 const s={day,rowCount:0,saleRows:0,buyer:0,partner:0,returns:0,legacyPoints:0,bonusReview:0,otherReview:0,netAccrual:0,provisionalRevenue:0,issues:[]};
 for(const r of arr(raw,"bad_accruals")){
  const id=idOf(r?.accrual_id);if(allIds.has(id))fail("duplicate_accrual");allIds.add(id);
  if(!obj(r)||r.date!==day)fail("accrual_date_mismatch");
  s.rowCount++;
  const net=money(r.total_amount);inc(s,"netAccrual",net);
  if(r.accrued_category!=="POSTING"){
   if(net>0){inc(s,"otherReview",net);issue(s,"other_positive_needs_classification",id);}
   continue;
  }
  if(!obj(r.posting))fail("posting_shape");
  let seenSale=false;
  for(const p of arr(r.posting.products,"posting_products_shape")){
   if(!obj(p))fail("product_shape");
   const c=p.commission;
   if(c==null)continue;
   seenSale=true;s.saleRows++;
   try{
    const price=money(c.sale_price),partner=money(c.coinvestment),base=safeAdd(price,partner),gross=money(c.sale_amount),bonus=money(c.bonus);
    if((price>0&&partner<0)||(price<0&&partner>0)){issue(s,"sign_conflict",id);continue;}
    const legacy=c.sale_commission!=null;
    const modern=c.sale_commission==null&&c.commission!=null;
    if(!legacy&&!modern){issue(s,"unknown_sale_format",id);continue;}
    if(legacy&&gross!==safeAdd(base,bonus)){issue(s,"legacy_price_identity_mismatch",id);continue;}
    if(modern&&gross!==base){issue(s,"modern_price_identity_mismatch",id);continue;}
    inc(s,"buyer",price);inc(s,"partner",partner);inc(s,"provisionalRevenue",base);
    if(base<0)inc(s,"returns",base);
    if(legacy)inc(s,"legacyPoints",bonus);
    // Partner money and current-format bonuses must be reconciled to actual payment / service discount.
    if(modern&&bonus!==0){inc(s,"bonusReview",bonus);issue(s,"bonus_money_or_discount",id);}
    if(c.commission!=null&&c.sale_commission!=null&&money(c.commission)!==money(c.sale_commission))issue(s,"commission_amount_conflict",id);
   }catch{issue(s,"incomplete_price_components",id);}
  }
  if(!seenSale&&net>0){inc(s,"otherReview",net);issue(s,"posting_positive_needs_classification",id);}
 }
 return s;
}
export function summarizeAccrualDays(window,snapshots){
 const expected=new Set(window.days),seen=new Set(),ids=new Set(),days=[];
 for(const row of arr(snapshots,"bad_snapshots")){
  if(!expected.has(row.day)||seen.has(row.day))fail("invalid_snapshot_day");seen.add(row.day);
  days.push({...parseAccrualDay(row.day,row.raw_accruals,ids),refreshedAt:row.refreshed_at});
 }
 days.sort((a,b)=>a.day.localeCompare(b.day));
 return {days,accrualIds:[...ids],missingDays:window.days.filter(d=>!seen.has(d)),totals:Object.fromEntries(["buyer","partner","returns","legacyPoints","bonusReview","otherReview","netAccrual","provisionalRevenue","rowCount","saleRows"].map(k=>[k,sum(days,d=>d[k])])),issues:days.reduce((n,d)=>n+d.issues.length,0)};
}
export function bankEvidence(rows,accounts,categories){
 const accountById=new Map(accounts.map(x=>[x.id,x])),categoryById=new Map(categories.map(x=>[x.id,x])),ids=new Set(),out=[];
 for(const r of rows){
  const id=String(r.id);if(ids.has(id))fail("duplicate_bank_id");ids.add(id);
  const a=accountById.get(r.account_id),cat=r.category||"",title=categoryById.get(r.category_id)?.name||"";
  if(!a||a.currency!=="RUB")continue;
  const date=dateOnly(r.operation_date),amount=amountCents(r.amount);
  const received=r.type==="income",paid=r.type==="expense";
  let kind;
  if(received){
   if(cat==="customer_payment")kind="direct_candidate";
   else if(cat==="marketplace_payout"||title==="Поступление от маркетплейса")kind="marketplace_payout_review";
   else if(cat==="supplier_refund")kind="supplier_refund_review";
   else kind="income_review";
  }else if(paid&&(title==="Налоги"||cat==="tax"||/налог|страхов.+взнос|(?:^|[\s(])(?:ЕНП|ЕНС|УСН)(?:$|[\s).,])/i.test(r.description||"")))kind="tax_payment_review";
  else continue;
  if(amount<=0)kind="amount_review";
  out.push({id,date,amount,kind,account:a.name,category:title||cat,description:r.description||"",documentType:r.source_document_type||"",documentId:r.source_document_id||"",hasDocument:!!(r.source_document_type&&r.source_document_id)});
 }
 return out.sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
}
export function taxCalc(rows,q,applyAdditional=true){
 const win=periodWindow(q,RULES_2027.year,new Date("2028-01-03T00:00:00Z"));
 const list=rows.filter(x=>dateOnly(x.date)>=win.from&&x.date<=win.end);
 const quarterEnds=["03-31","06-30","09-30","12-31"];
 const fixed=RULES_2027.fixed,cap=RULES_2027.additionalCap,threshold=RULES_2027.threshold;
 let previous=0;
 const quarters=quarterEnds.slice(0,q).map((end,i)=>{
  const base=sum(list.filter(x=>x.date<="2027-"+end),x=>{if(!Number.isSafeInteger(x.amount))fail("bad_amount");return x.amount});
  const taxable=Math.max(0,base);
  const gross=Number((BigInt(taxable)*BigInt(RULES_2027.rate)+5000n)/10000n);
  const additional=Math.min(cap,Number((BigInt(Math.max(0,taxable-threshold))*BigInt(RULES_2027.additionalRate)+50n)/100n));
  const available=Math.floor((fixed+(applyAdditional?additional:0)+50)/100);
  const deduction=Math.min(gross,available),net=gross-deduction,change=net-previous;
  previous=net;
  return {quarter:i+1,base,grossRub:gross,additional,deductionRub:deduction,netRub:net,changeRub:change,payRub:Math.max(0,change),reduceRub:Math.max(0,-change)};
 });
 return {fixed,additional:quarters.at(-1).additional,quarters};
}
export const DEADLINES_2027=Object.freeze([
 {label:"I квартал — уведомление",date:"2027-04-26",note:"25 апреля — воскресенье"},
 {label:"I квартал — аванс",date:"2027-04-28",note:""},
 {label:"Полугодие — уведомление",date:"2027-07-26",note:"25 июля — воскресенье"},
 {label:"Полугодие — аванс",date:"2027-07-28",note:""},
 {label:"9 месяцев — уведомление",date:"2027-10-25",note:""},
 {label:"9 месяцев — аванс",date:"2027-10-28",note:""},
 {label:"Фиксированные взносы 2027",date:"2027-12-28",note:"61 154 ₽"},
 {label:"Декларация за 2027 (ИП)",date:"2028-04-25",note:""},
 {label:"Налог за 2027 (окончательный расчёт)",date:"2028-04-28",note:""},
 {label:"Дополнительные взносы 1% за 2027",date:"2028-07-03",note:"1 июля — суббота; рабочий календарь 2028 уточнить"}
]);
/** Explicitly confirmed register, never auto-populated by accrual period. Dates stored in ISO format.
 * Source reference and line number allow multiple entries per document while preventing identical evidence twice. */
export function validateRegister(input,period,now=new Date()){
 const from=period.from,to=period.to,ids=new Set(),out=[];
 if(!to)fail("period_not_started");
 for(const x of arr(input,"bad_register")){
  if(!obj(x))fail("bad_row");
  const date=dateOnly(String(x.date??"").trim());
  if(date<from||date>to||date>=moscowToday(now))fail("date_outside_period");
  const source=String(x.source??"").trim(),doc=String(x.doc??"").trim(),line=String(x.line??"").trim(),operation=String(x.operation??"").trim();
  if(!["Озон","Яндекс Маркет","Банк","Касса","Прочее"].includes(source)||!doc||!line||!operation||doc.length>200||line.length>80||operation.length>500)fail("missing_evidence");
  const id=JSON.stringify([source,doc,line]);if(ids.has(id))fail("duplicate_evidence");ids.add(id);
  const amount=amountCents(x.amount);if(amount===0)fail("zero_receipt");
  const kind=String(x.kind??"").trim();
  if(!["Доход","Возврат"].includes(kind)||(kind==="Доход"&&amount<0)||(kind==="Возврат"&&amount>0))fail("sign_inconsistent");
  if(/выплат[аы]\s+(?:от\s+)?(?:озон|яндекс)|перевод\s+между\s+счет|собственн(?:ых|ые)\s+средств/i.test(operation))fail("payout_or_transfer");
  out.push({date,source,doc,line,operation,amount,kind});
 }
 return out.sort((a,b)=>a.date.localeCompare(b.date)||a.source.localeCompare(b.source)||a.doc.localeCompare(b.doc)||a.line.localeCompare(b.line));
}
