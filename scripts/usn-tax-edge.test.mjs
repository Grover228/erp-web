import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {stripTypeScriptTypes} from "node:module";
import {moscowToday,prevDay,periodWindow,summarizeAccrualDays,bankEvidence} from "../supabase/functions/_shared/usnTaxCore.mjs";
const source=readFileSync(new URL("../supabase/functions/finance-tax-preview/index.ts",import.meta.url),"utf8");
const transpiled=stripTypeScriptTypes(source,{mode:"strip"}).replace(/^import [^\n]+\n/gm,"");
const M=x=>({currency:"RUB",amount:String(x)});
function mock(roles={role:"admin"},now=new Date("2027-01-12T10:00:00Z")){
 let handler;const calls=[];
 const data={
  ozon_finance_control_days:[{day:"2027-01-10",refreshed_at:"2027-01-11T08:00:00Z",raw_accruals:[{date:"2027-01-10",accrual_id:1,total_amount:M(90),accrued_category:"POSTING",posting:{products:[{quantity:2,commission:{sale_price:M(100),coinvestment:M(2),sale_amount:M(102),sale_commission:null,commission:M(-12),bonus:M(0)}}]}}]}],
  finance_accounts:[{id:"a",name:"Озон",currency:"RUB"}],
  finance_categories:[{id:"p",name:"Поступление от маркетплейса"}],
  finance_transactions:[{id:"in1",account_id:"a",type:"income",category:"customer_payment",amount:"50",operation_date:"2027-01-10",description:"прямая продажа",source_document_type:"receipt",source_document_id:"doc"},
   {id:"in2",account_id:"a",type:"income",category:"marketplace_payout",category_id:"p",amount:"90",operation_date:"2027-01-11",description:"выплата"}]
 };
 function createClient(_url,key){
  if(key==="anon"){return{auth:{getUser:async()=>roles.role==="none"?{data:{user:null},error:"invalid"}:{data:{user:{id:"uid"}},error:null}},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{app_role:roles.role},error:null})})})})};}
  return{from:(name)=>{
   calls.push(name);let rows=[...(data[name]||[])];const c={select:()=>c,eq:(k,v)=>{if(k!=="seller_client_id")rows=rows.filter(x=>x[k]===v);return c;},gte:(k,v)=>{rows=rows.filter(x=>x[k]>=v);return c;},lte:(k,v)=>{rows=rows.filter(x=>x[k]<=v);return c;},order:()=>c,range:(a,b)=>{rows=rows.slice(a,b+1);return c;},then:resolve=>resolve({data:rows,error:null})};return c;
  }};
 }
 const deno={env:{get:k=>({SUPABASE_URL:"local",SUPABASE_SERVICE_ROLE_KEY:"service",SUPABASE_ANON_KEY:"anon"}[k])},serve:h=>{handler=h;}};
 new Function("Deno","createClient","resolveSellerCredentials","moscowToday","prevDay","periodWindow","summarizeAccrualDays","bankEvidence",transpiled)(deno,createClient,async()=>({clientId:"123"}),()=>moscowToday(now),prevDay,(q)=>periodWindow(q,2027,now),summarizeAccrualDays,bankEvidence);
 const request=(body={month:1},method="POST")=>handler(new Request("https://example.test",{method,headers:{authorization:"Bearer test"},body:method==="POST"?JSON.stringify(body):undefined}));
 return{request,calls};
}
test("Edge refuses unauthenticated / non-admin and doesn't reach ledger",async()=>{
 for(const [role,status] of [["none",401],["employee",403]]){const m=mock({role});assert.equal((await m.request()).status,status);assert.deepEqual(m.calls,[]);}
});
test("Edge validates month and does not read future periods",async()=>{
 const m=mock();assert.equal((await m.request({month:13})).status,400);assert.equal((await m.request({month:1,secret:"not-accepted"})).status,400);
 const res=await m.request({month:2});assert.equal(res.status,200);assert.equal((await res.json()).state,"not_started");assert.deepEqual(m.calls,[]);
});
test("Edge reads current seller snapshots in weekly slices, returns source gaps and separates bank incomes",async()=>{
 const m=mock(),res=await m.request();assert.equal(res.status,200);const v=await res.json();
 assert.equal(v.ozon.days[0].provisionalRevenue,10200);assert.equal(v.ozon.days[0].netAccrual,9000);assert.equal(v.ozon.missingDays.length,10);
 assert.deepEqual(v.bank.map(x=>x.kind),["direct_candidate","marketplace_payout_review"]);assert.equal(v.bank[0].amount,5000);
 assert.equal(v.window.to,"2027-01-11");assert.equal(v.window.closed,false);
 assert.deepEqual(m.calls,["ozon_finance_control_days","ozon_finance_control_days","finance_accounts","finance_categories","finance_transactions"]);
 assert.ok(!JSON.stringify(v).includes("service"));
});
