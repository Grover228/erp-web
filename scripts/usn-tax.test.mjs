import test from "node:test";
import assert from "node:assert/strict";
import {amountCents,periodWindow,parseAccrualDay,summarizeAccrualDays,bankEvidence,taxCalc,validateRegister,RULES_2027,DEADLINES_2027} from "../supabase/functions/_shared/usnTaxCore.mjs";
const M=x=>({currency:"RUB",amount:String(x)});
const day="2027-01-10";
const sale=(id,c,net="180",date=day)=>({date,accrual_id:id,accrued_category:"POSTING",total_amount:M(net),posting:{products:[{quantity:2,commission:c}]}});
const old={sale_price:M("100"),coinvestment:M("5"),bonus:M("200"),sale_amount:M("305"),sale_commission:M("-100"),commission:M("-100")};
const modern={sale_price:M("400"),coinvestment:M("4"),bonus:M("80"),sale_amount:M("404"),sale_commission:null,commission:M("-90")};
const ret={sale_price:M("-50"),coinvestment:M("-2"),bonus:M("0"),sale_amount:M("-52"),sale_commission:null,commission:M("10")};
test("Реальные суммы цены покупателя, софинансирование, возвраты; не умножать на кол-во и не прибавлять баллы",()=>{
 const r=parseAccrualDay(day,[sale(1,old),sale(2,modern),sale(3,ret,"-42")]);
 assert.equal(r.provisionalRevenue,45700);assert.equal(r.buyer,45000);assert.equal(r.partner,700);assert.equal(r.returns,-5200);
 assert.equal(r.legacyPoints,20000);assert.equal(r.bonusReview,8000);assert.equal(r.netAccrual,31800);assert.equal(r.issues[0].code,"bonus_money_or_discount");
});
test("неизвестный формат и отсутствующие компоненты не подменяются нулём или seller_price",()=>{
 const r=parseAccrualDay(day,[sale(5,{...modern,sale_price:null,seller_price:M("999")}),sale(6,{...old,sale_amount:M(306)})]);
 assert.equal(r.provisionalRevenue,0);assert.equal(r.issues.length,2);
 assert.equal(r.issues[0].code,"incomplete_price_components");assert.equal(r.issues[1].code,"legacy_price_identity_mismatch");
});
test("положительные прочие начисления и компенсации отправлены на сверку, не в доход",()=>{
 const r=parseAccrualDay(day,[{date:day,accrual_id:1,accrued_category:"NON_ITEM",total_amount:M("1000")}]);
 assert.equal(r.otherReview,100000);assert.equal(r.provisionalRevenue,0);assert.equal(r.issues.length,1);
});
test("повторный ID в одном дне и разных днях запрещён",()=>{
 assert.throws(()=>parseAccrualDay(day,[sale(1,old),sale(1,old)]),/duplicate_accrual/);
 const other="2027-01-11";
 assert.throws(()=>summarizeAccrualDays({days:[day,other]},[{day,raw_accruals:[sale(1,old)]},{day:other,raw_accruals:[sale(1,old,"180",other)]}]),/duplicate_accrual/);
});
test("отличить день с подтвержденным нулем от отсутствующего снимка",()=>{
 const r=summarizeAccrualDays({days:[day,"2027-01-11"]},[{day,raw_accruals:[]}]);
 assert.equal(r.days[0].provisionalRevenue,0);assert.deepEqual(r.missingDays,["2027-01-11"]);
});
test("до 2027 года нет данных; границы календаря в Москве, исключить текущий день",()=>{
 assert.equal(periodWindow(1,2027,new Date("2026-12-25T20:00:00Z")).to,null);
 assert.equal(periodWindow(1,2027,new Date("2027-01-02T21:05:00Z")).to,"2027-01-02");
 assert.equal(periodWindow(1,2027,new Date("2027-04-01T00:00:00Z")).closed,true);
 assert.equal(periodWindow(4,2027,new Date("2028-01-01T00:00:00Z")).days.length,365);
});
test("банковские записи разделены; выплаты и переводы не дублируют выручку",()=>{
 const accounts=[{id:"a",name:"Озон",currency:"RUB"}],cats=[{id:"c",name:"Налоги"},{id:"p",name:"Поступление от маркетплейса"}];
 const row=(id,type,category,category_id,description)=>({id,account_id:"a",type,category,category_id,operation_date:day,amount:"100",description});
 const list=bankEvidence([row("1","income","customer_payment",null,"прямое поступление"),row("2","income","", "p","выплата"),row("3","income","","","перевод"),row("4","expense","","c","ЕНП"),row("5","expense","","","ткань")],accounts,cats);
 assert.deepEqual(list.map(r=>r.kind),["direct_candidate","marketplace_payout_review","income_review","tax_payment_review"]);
 assert.equal(list[0].hasDocument,false);
});
test("годовой сценарий владельца 4 238 945; взносы и вычеты 2027",()=>{
 const r=taxCalc([{date:"2027-12-01",amount:423894500}],4);
 assert.equal(r.fixed,6115400);assert.equal(r.additional,3938945);
 assert.equal(r.quarters[3].grossRub,254337);assert.equal(r.quarters[3].netRub,153794);
 assert.equal(r.quarters[0].payRub,0);
 assert.equal(taxCalc([{date:"2027-12-01",amount:423894500}],4,false).quarters[3].netRub,193183);
});
test("лимит дополнительного взноса и возвраты: уведомление к уменьшению",()=>{
 assert.equal(taxCalc([{date:"2027-01-10",amount:9000000000}],4).additional,RULES_2027.additionalCap);
 const r=taxCalc([{date:"2027-03-30",amount:300000000},{date:"2027-06-30",amount:-100000000}],2);
 assert.ok(r.quarters[1].changeRub<0);assert.equal(r.quarters[1].payRub,0);assert.equal(r.quarters[1].reduceRub,-r.quarters[1].changeRub);
});
test("кассовый реестр: дубли, даты, неполные доказательства, выплаты, отрицательная сумма",()=>{
 const now=new Date("2027-05-01T12:00:00Z"),win=periodWindow(1,2027,now);
 const r={date:day,source:"Озон",doc:"Реализация №1",line:"1",operation:"Оплата покупателя",amount:"123.45",kind:"Доход"};
 assert.equal(validateRegister([r],win,now)[0].amount,12345);
 assert.throws(()=>validateRegister([r,r],win,now),/duplicate_evidence/);
 assert.throws(()=>validateRegister([{...r,date:"2027-04-02"}],win,now),/date_outside_period/);
 assert.throws(()=>validateRegister([{...r,doc:""}],win,now),/missing_evidence/);
 assert.throws(()=>validateRegister([{...r,operation:"Выплата от Озон"}],win,now),/payout_or_transfer/);
 assert.throws(()=>validateRegister([{...r,amount:"-1"}],win,now),/sign_inconsistent/);
 assert.equal(validateRegister([{...r,amount:"-12",kind:"Возврат"}],win,now)[0].amount,-1200);
});
test("деньги с точностью до копейки; сроки",()=>{
 assert.equal(amountCents("1,09"),109);assert.throws(()=>amountCents("1.123"),/bad_amount/);
 assert.equal(DEADLINES_2027[0].date,"2027-04-26");assert.equal(DEADLINES_2027.at(-1).date,"2028-07-03");
});
