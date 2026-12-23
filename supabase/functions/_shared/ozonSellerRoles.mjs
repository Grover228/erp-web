// Ozon's read-only /v1/roles is authoritative for expiry and role/method grants.
const stable = value => Array.isArray(value)
  ? value.map(stable).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
  : value && typeof value==="object"
    ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]))
    : value;
export async function readSellerRoles(creds, fetcher=fetch, signal=()=>AbortSignal.timeout(10000), now=()=>new Date()){
 if(!creds?.clientId||!(creds.secret||creds.apiKey))return null;
 try{
  const response=await fetcher("https://api-seller.ozon.ru/v1/roles",{method:"POST",redirect:"error",signal:signal(),headers:{"Client-Id":creds.clientId,"Api-Key":creds.secret||creds.apiKey,"Content-Type":"application/json"},body:"{}"});
  if(!response.ok)return null;
  const data=await response.json();
  const expiry=Date.parse(data.expires_at);
  if(!Number.isFinite(expiry)||expiry<=now().getTime()||!Array.isArray(data.roles)||!data.roles.length)return null;
  return {expiry:new Date(expiry).toISOString().slice(0,10),roles:stable(data.roles)};
 }catch{return null;}
}
// Every currently granted role/method must remain. New grants are permitted.
function contains(have,want){
 if(Array.isArray(want))return Array.isArray(have)&&want.every(w=>have.some(h=>contains(h,w)));
 if(want&&typeof want==="object")return !!have&&typeof have==="object"&&Object.keys(want).every(k=>Object.hasOwn(have,k)&&contains(have[k],want[k]));
 return have===want;
}
export function sameSellerRights(current,candidate){
 return !!current&&!!candidate&&contains(candidate.roles,current.roles);
}

// Representative read-only calls cover products, stock, orders and finances.
export async function verifySellerReadAccess(creds, fetcher=fetch, signal=()=>AbortSignal.timeout(12000), now=()=>new Date()){
 const day=new Date(now());day.setUTCDate(day.getUTCDate()-1);const date=day.toISOString().slice(0,10);
 const calls=[
   ["/v3/product/list",{filter:{visibility:"ALL"},last_id:"",limit:1}],
   ["/v4/product/info/stocks",{filter:{visibility:"ALL"},limit:1,cursor:""}],
   ["/v4/posting/fbs/list",{sort_dir:"DESC",filter:{since:date+"T00:00:00Z",to:date+"T23:59:59Z"},limit:1,cursor:"",with:{analytics_data:false,financial_data:false,barcodes:false}}],
   ["/v1/finance/accrual/types",{}]
 ];
 const results=await Promise.all(calls.map(async ([path,body])=>{
  try{const r=await fetcher("https://api-seller.ozon.ru"+path,{method:"POST",redirect:"error",signal:signal(),headers:{"Client-Id":creds.clientId,"Api-Key":creds.secret||creds.apiKey,"Content-Type":"application/json"},body:JSON.stringify(body)});
   return {path,status:r.status,ok:r.ok};
  }catch{return {path,status:null,ok:false};}
 }));
 return {ok:results.every(x=>x.ok),results};
}
