// Proposed read-only service. Requires verified JWT and exact private owner SHA-256 pin.
// No direct access grants to private tax records. No operator request, bank connection, payment or write.
import {computeTaxFund} from "../_shared/taxFundCore.mjs";
import {moscowToday,amountCents} from "../_shared/usnTaxCore.mjs";
const ownerDigest=Deno.env.get("TAX_FUND_OWNER_SHA256")||"",url=Deno.env.get("SUPABASE_URL")||"",anon=Deno.env.get("SUPABASE_ANON_KEY")||"",service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,x-client-info,content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Content-Type":"application/json"};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const sha=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s.toLowerCase()))),x=>x.toString(16).padStart(2,"0")).join("");
async function readBounded(response:Response|Request,max:number){
 const length=response.headers.get("content-length");if(length!==null&&(!/^\d+$/.test(length)||Number(length)>max))throw Error("body_limit");
 if(!response.body)throw Error("body_missing");
 const reader=response.body.getReader();const parts:Uint8Array[]=[];let count=0;
 try {for(;;){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;if(count>max){await reader.cancel();throw Error("body_limit");}parts.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(count);let pos=0;for(const part of parts){bytes.set(part,pos);pos+=part.byteLength;}return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
const select=async(table:string,query:Record<string,string>)=>{
 const res=await fetch(url+"/rest/v1/"+table+"?"+new URLSearchParams(query),{headers:{apikey:service,Authorization:"Bearer "+service}});
 if(!res.ok)throw Error("read_failed");return readBounded(res,table==="erp_tax_fund_reconciliation"?8_000_000:64_000);
};
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return json({error:"method"},405);
 const asOf=moscowToday(),authorization=req.headers.get("authorization")||"";
 if(!url||!anon||!service||!(/^[0-9a-f]{64}$/.test(ownerDigest))||!/^Bearer [^ ]+$/i.test(authorization))return json({error:"access_denied"},401);
 try{
  const response=await fetch(url+"/auth/v1/user",{headers:{Authorization:authorization,apikey:anon}});if(!response.ok)return json({error:"access_denied"},401);
  const user=await readBounded(response,32_768);if(typeof user?.id!=="string"||await sha(user.id)!==ownerDigest)return json({error:"access_denied"},403);
  const employees=await select("employees",{auth_user_id:"eq."+user.id,select:"auth_user_id,app_role,is_active",limit:"2"});
  if(!Array.isArray(employees)||employees.length!==1||employees[0].app_role!=="admin"||employees[0].is_active!==true||employees[0].auth_user_id!==user.id)return json({error:"access_denied"},403);
  let input;try{input=await readBounded(req,1024);}catch{return json({error:"invalid_request"},400);}
  if(!input||Array.isArray(input)||typeof input!=="object"||Object.keys(input).length!==0)return json({error:"invalid_request"},400);
  if(asOf<"2027-01-01")return json(computeTaxFund({asOf,activation:null}));
  // Only the owner-specific explicit 2027 gate; no auto-activation.
  const configs=await select("erp_tax_fund_config",{tax_year:"eq.2027",owner_id:"eq."+user.id,select:"enabled,regime,effective_date,no_employees,vat_exempt_confirmed,transition_evidence,deduct_additional,liquid_account_ids,reviewed_at",limit:"2"});
  if(!Array.isArray(configs)||configs.length!==1||configs[0].enabled!==true)return json(computeTaxFund({asOf,activation:null}));
  const cfg=configs[0],activation={enabled:cfg.enabled,regime:cfg.regime,effectiveDate:cfg.effective_date,noEmployees:cfg.no_employees,vatExemptConfirmed:cfg.vat_exempt_confirmed,transitionEvidence:cfg.transition_evidence,deductAdditional:cfg.deduct_additional,liquidAccountIds:cfg.liquid_account_ids};
  const initial=computeTaxFund({asOf,activation});
  if(initial.state==="inactive"||!(Date.parse(cfg.reviewed_at)>=Date.parse("2027-01-01T00:00:00+03:00")))return json(computeTaxFund({asOf,activation:null}));
  const rows=await select("erp_tax_fund_reconciliation",{tax_year:"eq.2027",confirmed_by:"eq."+user.id,select:"cash_through,ens_through,cash_evidence,ens_evidence,complete,ens_complete,receipts,payments",order:"revision.desc",limit:"1"});
  if(!Array.isArray(rows)||rows.length!==1)return json(computeTaxFund({asOf,activation}));
  const row=rows[0];
  const ids=activation.liquidAccountIds||[];
  if(!Array.isArray(ids)||ids.length>20||ids.some((id:unknown)=>typeof id!=="string"||!(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))))return json({error:"account_scope_invalid"},422);
  const ledger=ids.length?await select("finance_accounts",{id:"in.("+ids.join(",")+")",select:"id,type,currency,is_active,current_balance",limit:String(ids.length+1)}):[];
  const accounts=ledger.map((a:{id:string;type:string;currency:string;is_active:boolean;current_balance:unknown})=>({id:a.id,type:a.type,currency:a.currency,active:a.is_active,confirmedBusiness:ids.includes(a.id),balance:amountCents(a.current_balance)}));
  return json(computeTaxFund({asOf,activation,coverage:{cashThrough:row.cash_through,ensThrough:row.ens_through,complete:row.complete,ensComplete:row.ens_complete,cashEvidence:row.cash_evidence,ensEvidence:row.ens_evidence},receipts:row.receipts,payments:row.payments,accounts}));
 }catch{return json({error:"fund_evidence_unavailable"},503);}
});
