import test from "node:test";
import assert from "node:assert/strict";
import {cents,accrualId,completedDays,summarizeDay,collectDay,collectWindow,cronToken,historicalWindow,completedMonth,compareFinanceMonth} from "./logic.mjs";
const m=amount=>({amount:String(amount),currency:"RUB"}),day="2026-12-15";
const posting=(id,legacy,next,net=363.9)=>({date:day,accrual_id:id,accrued_category:"POSTING",total_amount:m(net),posting:{products:[{commission:{sale_amount:m(609.85),seller_price:m(990),sale_commission:legacy==null?null:m(legacy),commission:next==null?null:m(next)},delivery:{services:[{type_id:32,accrued:m(-160.8)}]}}]}});
test("integer kopeks, strict RUB and safe identifiers",()=>{
 assert.equal(cents(m("-85.15")),-8515);assert.equal(cents(m("0.0100")),1);assert.equal(cents(m("0")),0);
 assert.throws(()=>cents(m("0.001")));assert.throws(()=>cents({amount:"1",currency:"USD"}));assert.throws(()=>cents(null));
 assert.equal(accrualId("9223372036854775807"),"9223372036854775807");assert.throws(()=>accrualId(Number.MAX_SAFE_INTEGER+1));
});
test("legacy and new commission fields: do not double count or silently hide discrepancy",()=>{
 const s=summarizeDay(day,[posting(11,null,-85.15),posting(12,-85.15,-85.15),posting(13,0,-85.15)]);
 assert.equal(s.net,109170);assert.equal(s.commission,-17030);assert.equal(s.sales,182955);assert.equal(s.services,-48240);assert.equal(s.commission_conflicts,1);assert.equal(s.residual,-8515);
 assert.equal(summarizeDay(day,[posting(14,null,null)]).missing_commission,1);
});
test("fees are classified by actual nested type without rewriting net",()=>{
 const r={date:day,accrual_id:21,accrued_category:"ITEM",total_amount:m(-13.83),item_fees:{fees:[{fees:[{type_id:1,accrued:m(-13.83)}]}]}};
 const s=summarizeDay(day,[r]);assert.equal(s.net,-1383);assert.equal(s.services,-1383);assert.equal(s.residual,0);assert.equal(s.fees[0].type_id,"1");
});
test("complete pagination, reject repeated IDs, absent cursor and wrong date",async()=>{
 const calls=[];const s=await collectDay(async(path,b)=>{calls.push(b.last_id);return b.last_id?{accruals:[posting(12,-85.15,-85.15)],last_id:""}:{accruals:[posting(11,null,-85.15)],last_id:"next"}},day);
 assert.deepEqual(calls,["","next"]);assert.equal(s.summary.count,2);
 await assert.rejects(collectDay(async()=>({accruals:[posting(11,null,-85.15)],last_id:"next"}),day));
 await assert.rejects(collectDay(async()=>({accruals:[]}),day));
 assert.throws(()=>summarizeDay("2026-12-16",[posting(11,null,-85.15)]));
});
test("completed Moscow days exclude current day and empty complete page is valid",async()=>{
 assert.deepEqual(completedDays(new Date("2026-12-16T21:05:00Z"),2),["2026-12-16","2026-12-15"]);
 const s=await collectWindow(async()=>({accruals:[],last_id:""}),[day]);assert.equal(s[0].summary.count,0);
 assert.equal(cronToken("Bearer "+"a".repeat(64)),"a".repeat(64));assert.equal(cronToken("Bearer bad"),null);
});

test("December bonus is separate; legacy bonus must not be counted twice; refunds preserve sign",()=>{
 const current=posting(21,null,-4,184.24);
 current.posting.products[0].commission.sale_amount=m(199.6);
 current.posting.products[0].commission.bonus=m(174);
 current.posting.products[0].delivery.services[0].accrued=m(-185.36);
 const legacy=posting(22,-4,-4,184.24);
 legacy.posting.products[0].commission.sale_amount=m(373.6);
 legacy.posting.products[0].commission.bonus=m(174);
 legacy.posting.products[0].delivery.services[0].accrued=m(-185.36);
 const refund=posting(23,null,5.2,-480);
 refund.posting.products[0].commission.sale_amount=m(-476.42);
 refund.posting.products[0].commission.bonus=m(-8.78);
 refund.posting.products[0].delivery=null;
 const s=summarizeDay(day,[current,legacy,refund]);
 assert.equal(s.bonus,16522);assert.equal(s.residual,0);assert.equal(s.differing_rows,0);
 current.total_amount=m(185.24);
 assert.equal(summarizeDay(day,[current]).residual,100);
});

test("historical windows are seven completed days across month boundaries",()=>{
 const now=new Date("2026-12-17T18:00:00Z");
 assert.deepEqual(historicalWindow("2026-12-03",now),["2026-12-03","2026-12-02","2026-12-01","2026-11-30","2026-11-29","2026-11-28","2026-11-27"]);
 for(const date of ["2026-12-17","2026-02-30","2026-2-01",null,"0000-01-01"])assert.throws(()=>historicalWindow(date,now));
});

test("completed month covers every day and uses bounded seven-day batches",()=>{
 const now=new Date("2026-12-17T12:00:00Z"),w=completedMonth("2026-11",now);
 assert.equal(w.days.length,30);assert.deepEqual(w.batchEnds,["2026-11-30","2026-11-23","2026-11-16","2026-11-09","2026-11-02"]);
 assert.equal(completedMonth("2024-02",now).days.length,29);
 for(const m of ["2026-12","2027-01","2026-13","2026-1",null])assert.throws(()=>completedMonth(m,now));
});
test("month reconciliation identifies missing days and commission discrepancies without altering totals",()=>{
 const w=completedMonth("2026-12",new Date("2027-01-03T00:00:00Z"));
 const raw=posting(11,null,-85.15);
 const ledger=[{operation_id:"11",operation_date:day+"T00:00:00Z",amount:363.9,sale_commission:0}];
 const r=compareFinanceMonth(w,[{day,refreshed_at:"2026-12-17T00:00:00Z",raw_accruals:[raw]}],ledger);
 assert.equal(r.missing_days.length,30);assert.equal(r.days[0].summary.commission,-8515);assert.equal(r.days[0].ledger_commission,0);assert.equal(r.days[0].missing_in_erp,0);assert.equal(r.days[0].changed_in_erp,0);
 assert.throws(()=>compareFinanceMonth(w,[{day,raw_accruals:[raw]},{day:"2026-12-16",raw_accruals:[{...raw,date:"2026-12-16"}]}],ledger));
});
