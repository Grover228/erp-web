const BASE="https://enter.tochka.com/uapi";
const TOKEN=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const CLIENT=/^[A-Za-z0-9_.:-]{1,128}$/;
const CODE=/^[A-Za-z0-9]{9}$/;
const MERCHANT=/^\d{15}$/;
const ALLOWED_ACTIONS=new Set(["tochka_status","tochka_verify_and_save","tochka_cashbox_status"]);
function fault(code,status=400){const e=new Error(code);e.code=code;e.status=status;return e}
function exact(obj,keys){return !!obj&&typeof obj==="object"&&!Array.isArray(obj)&&Object.keys(obj).sort().join(",")===keys.sort().join(",")}
function validToken(token){return typeof token==="string"&&token.length>=32&&token.length<=16384&&TOKEN.test(token)}
function parseInput(body){
 if(!body||!ALLOWED_ACTIONS.has(body.action))throw fault("invalid_request");
 if(body.action==="tochka_status"||body.action==="tochka_cashbox_status"){if(!exact(body,["action"]))throw fault("invalid_request");return body;}
 if(!exact(body,["action","token","clientId"])||!validToken(body.token)||typeof body.clientId!=="string"||!CLIENT.test(body.clientId))throw fault("invalid_input");
 // Only a syntactic consistency check; never trust unsigned claims for auth.
 try { const part=body.token.split(".")[1];const bytes=Uint8Array.from(atob(part.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));const claims=JSON.parse(new TextDecoder().decode(bytes));if(typeof claims.client_id==="string"&&claims.client_id!==body.clientId)throw fault("client_id_mismatch"); } catch(e){if(e.code==="client_id_mismatch")throw e;throw fault("invalid_input");}
 return body;
}
async function get(fetcher,path,token){
 let r;try{r=await fetcher(BASE+path,{method:"GET",headers:{Authorization:"Bearer "+token,Accept:"application/json"},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(7000)})}catch{throw fault("bank_unavailable",502)}
 if(r.status===401||r.status===403)throw fault("bank_access_denied",422);
 if(r.status===404)throw fault("bank_acquiring_not_confirmed",422);
 if(r.status===429)throw fault("bank_busy",429);
 if(!r.ok)throw fault("bank_unavailable",502);
 let b;try{const t=await r.text();if(t.length>262144)throw Error();b=JSON.parse(t)}catch{throw fault("bank_response_unconfirmed",502)}
 return b;
}
function readList(response,key){
 const list=response?.Data?.[key];
 if(!Array.isArray(list)||list.length>500)throw fault("bank_response_unconfirmed",502);
 return list;
}
export async function verifyCredential(token,clientId,expectedTaxCode,fetcher){
 if(!/^\d{10}(?:\d{2})?$/.test(expectedTaxCode||""))throw fault("server_not_configured",503);
 const companies=readList(await get(fetcher,"/open-banking/v1.0/customers",token),"Customer");
 const matches=companies.filter(c=>c?.customerType==="Business"&&String(c.taxCode)===expectedTaxCode&&typeof c.customerCode==="string"&&CODE.test(c.customerCode));
 if(matches.length!==1)throw fault("bank_company_unconfirmed",422);
 const customerCode=matches[0].customerCode;
 const response=await get(fetcher,"/acquiring/v1.0/retailers?customerCode="+encodeURIComponent(customerCode),token);
 // Allow the two explicit list envelope spellings; fail closed if a schema differs.
 const key=Array.isArray(response?.Data?.Retailer)?"Retailer":"Retailers";
 const merchants=readList(response,key);
 const ids=merchants.filter(m=>m?.status==="REG"&&m?.isActive===true&&typeof m.merchantId==="string"&&MERCHANT.test(m.merchantId)).map(m=>m.merchantId);
 if(!ids.length)throw fault("bank_acquiring_not_confirmed",422);
 if(new Set(ids).size!==ids.length)throw fault("bank_response_unconfirmed",502);
 return {token,clientId,customerCode,merchantIds:ids};
}
// Existing active merchant only. Cashbox metadata is a presence signal, not fiscal readiness.
export async function cashboxMetadata(secret,fetcher,now=()=>new Date().toISOString()){
 if(!secret||!validToken(secret.token)||!CODE.test(secret.customerCode||"")||!Array.isArray(secret.merchantIds)||secret.merchantIds.length!==1||!MERCHANT.test(secret.merchantIds[0]||""))throw fault("bank_acquiring_not_confirmed",422);
 const response=await get(fetcher,"/acquiring/v1.0/retailers?customerCode="+encodeURIComponent(secret.customerCode),secret.token);
 const key=Array.isArray(response?.Data?.Retailer)?"Retailer":"Retailers";
 const list=readList(response,key);
 const matches=list.filter(x=>x?.merchantId===secret.merchantIds[0]);
 if(matches.length!==1||matches[0].status!=="REG"||matches[0].isActive!==true)throw fault("bank_acquiring_not_confirmed",422);
 const x=matches[0];let cashboxState="unknown";
 if(Object.hasOwn(x,"cashbox")){const c=x.cashbox;if(c===null||c===false||(Array.isArray(c)&&c.length===0)||(c&&typeof c==="object"&&!Array.isArray(c)&&Object.keys(c).length===0))cashboxState="not_reported";else if(c&&typeof c==="object")cashboxState="reported";else if(typeof c==="string"&&c.trim())cashboxState="reported";}
 return {ok:true,cashboxState,observedAt:now(),merchantCount:1,fiscalReady:false,paymentsEnabled:false};
}
function statusResponse(s){
 if(!s)return {ok:true,configured:false,verifiedAt:null,merchantCount:0,paymentsEnabled:false,webhooksEnabled:false};
 if(typeof s.verified_at!=="string"||!Number.isFinite(Date.parse(s.verified_at))||!Number.isSafeInteger(s.merchant_count)||s.merchant_count<1||s.merchant_count>500)throw fault("storage_unavailable",503);
 return {ok:true,configured:true,verifiedAt:s.verified_at,merchantCount:s.merchant_count,paymentsEnabled:false,webhooksEnabled:false};
}
export async function handleConnection(req,deps){
 try{
  const auth=await deps.authorize();if(auth!==200)return {status:auth===401?401:403,body:{ok:false,code:auth===401?"auth_required":"owner_required"}};
  const raw=await req.text();if(raw.length>18000)throw fault("invalid_request");
  let parsed;try{parsed=JSON.parse(raw)}catch{throw fault("invalid_request")}
  const input=parseInput(parsed);
  if(input.action==="tochka_status")return {status:200,body:statusResponse(await deps.getStatus())};
 if(input.action==="tochka_cashbox_status"){
  if(deps.cashboxEnabled!==true||typeof deps.getCashboxContext!=="function")throw fault("cashbox_check_pending",503);
  const status=await deps.getStatus();if(!status||status.merchant_count!==1)throw fault("bank_acquiring_not_confirmed",422);
  const ctx=await deps.getCashboxContext(status.id);return {status:200,body:await cashboxMetadata(ctx,deps.fetcher)};
 }
  const existing=await deps.getStatus(); // optimistic concurrency prevents racing credential replaces
  const secret=await verifyCredential(input.token,input.clientId,deps.expectedTaxCode,deps.fetcher);
  const saved=await deps.save(secret,existing?.id??null);
  return {status:200,body:statusResponse(saved)};
 }catch(e){
  const codes=new Set(["invalid_request","invalid_input","client_id_mismatch","server_not_configured","bank_unavailable","bank_access_denied","bank_acquiring_not_confirmed","bank_busy","bank_response_unconfirmed","bank_company_unconfirmed","storage_unavailable","connection_changed","cashbox_check_pending"]);
  return {status:codes.has(e?.code)?e.status:503,body:{ok:false,code:codes.has(e?.code)?e.code:"storage_unavailable"}};
 }
}

// Independent existing service-side evidence; fail closed on partial reads, multiple identities or changed admin.
export function resolveVerifiedIdentity(userId,admins,ownerEvidence,sellerEvidence){
 const complete=(x,max)=>Array.isArray(x?.data)&&Number.isSafeInteger(x.count)&&x.count===x.data.length&&x.count>=1&&x.count<=max;
 if(typeof userId!=="string"||!complete(admins,1)||!complete(ownerEvidence,100)||!complete(sellerEvidence,100))return null;
 const a=admins.data[0];
 if(a.auth_user_id!==userId||a.app_role!=="admin"||a.is_active!==true)return null;
 if(ownerEvidence.data.some(x=>x?.owner_id!==userId))return null;
 const taxCodes=new Set(sellerEvidence.data.map(x=>x?.seller_inn));
 const taxCode=[...taxCodes][0];
 if(taxCodes.size!==1||typeof taxCode!=="string"||!/^\d{10}(?:\d{2})?$/.test(taxCode))return null;
 return {taxCode};
}
