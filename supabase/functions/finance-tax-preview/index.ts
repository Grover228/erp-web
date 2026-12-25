import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2.104.0";
import {resolveSellerCredentials} from "../_shared/ozonSellerCredentials.ts";
import {moscowToday,prevDay,periodWindow,summarizeAccrualDays,bankEvidence} from "../_shared/usnTaxCore.mjs";

const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"};
const reply=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers});
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
 try{
  const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!anon||!service)return reply({error:"configuration_missing"},503);
  const token=req.headers.get("Authorization")||"";
  if(!/^Bearer\s+\S+$/i.test(token))return reply({error:"authentication_required"},401);
  const user=createClient(url,anon,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data:a,error:ae}=await user.auth.getUser();
  if(ae||!a.user)return reply({error:"authentication_required"},401);
  const {data:e,error:ee}=await user.from("employees").select("app_role,role").eq("auth_user_id",a.user.id).maybeSingle();
  if(ee||(e?.app_role||e?.role)!=="admin")return reply({error:"admin_required"},403);
  const body=await req.json().catch(()=>null);
  if(!body||Object.keys(body).length!==1||typeof body.month!=="number"||!Number.isInteger(body.month)||body.month<1||body.month>12)return reply({error:"invalid_month"},400);
  const month=body.month as number,year=2027,today=moscowToday(),from=year+"-"+String(month).padStart(2,"0")+"-01",end=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10),to=today<=end?prevDay(today):end;
  const q=periodWindow(Math.ceil(month/3));
  const days=q.days.filter(d=>d>=from&&d<=end);
  const window={days,from,to:days.length?to:null,end,closed:today>end};
  if(!days.length)return reply({month,window,ozon:null,bank:[],state:"not_started"});
  const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  let seller:string|null=null;
  try{seller=(await resolveSellerCredentials()).clientId||null;}catch{/* No configured Ozon key: still return bank evidence. */}
  let ozon=null;
  if(seller){
   // Read already captured snapshots; do not request Ozon or change its financial ledger.
   // Bounded weekly retrieval and reduction rather than transporting raw data to the UI.
   const resultDays:any[]=[],allIds=new Set<string>(),missingDays:string[]=[];
   const totals:Record<string,number>={buyer:0,partner:0,returns:0,legacyPoints:0,bonusReview:0,otherReview:0,netAccrual:0,provisionalRevenue:0,rowCount:0,saleRows:0};
   let issues=0;
   for(let i=0;i<days.length;i+=7){
    const group=days.slice(i,i+7);
    const {data,error}=await db.from("ozon_finance_control_days").select("day,refreshed_at,raw_accruals").eq("seller_client_id",seller).gte("day",group[0]).lte("day",group.at(-1)!).order("day");
    if(error||!data)throw Error("ozon_snapshot_read_failed");
    const part=summarizeAccrualDays({days:group},data);
    for(const id of part.accrualIds){if(allIds.has(id))throw Error("duplicate_accrual");allIds.add(id);}
    if(allIds.size>60000)throw Error("finance_month_row_limit");
    resultDays.push(...part.days);missingDays.push(...part.missingDays);issues+=part.issues;
    for(const [key,value] of Object.entries(part.totals)){const next=totals[key]+Number(value);if(!Number.isSafeInteger(next))throw Error("money_overflow");totals[key]=next;}
   }
   ozon={days:resultDays,missingDays,accrualIds:[...allIds],totals,issues};
  }
  const [{data:accounts,error:acError},{data:categories,error:catError}]=await Promise.all([
   db.from("finance_accounts").select("id,name,currency"),db.from("finance_categories").select("id,name,type")
  ]);
  if(acError||catError||!accounts||!categories)throw Error("bank_directory_read_failed");
  const ledger:any[]=[];
  for(let offset=0;offset<15000;offset+=500){
   const {data,error}=await db.from("finance_transactions").select("id,account_id,type,category,category_id,amount,operation_date,description,source_document_type,source_document_id").gte("operation_date",from).lte("operation_date",to).order("operation_date").order("id").range(offset,offset+499);
   if(error||!data)throw Error("bank_read_failed");
   ledger.push(...data);
   if(data.length<500)break;
   if(offset===14500)throw Error("bank_row_limit");
  }
  const bank=bankEvidence(ledger,accounts,categories);
  return reply({month,window,ozon,bank,state:ozon===null?"ozon_unconfigured":"draft"});
 }catch(e){
  const raw=e instanceof Error?e.message:"tax_preview_failed",code=/^[a-z][a-z0-9_]{1,80}$/.test(raw)?raw:"tax_preview_failed";
  return reply({error:code},502);
 }
});
