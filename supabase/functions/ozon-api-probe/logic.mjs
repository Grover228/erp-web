// Read-only Ozon diagnostics. Never expose response values or credentials.
const endpoints = Object.freeze({
  "stocks": "/v1/analytics/stocks",
  "clusters": "/v1/cluster/list",
  "locality-total": "/v1/analytics/local-sale/total",
  "locality-by-cluster": "/v1/analytics/local-sale/clusters-items/info",
  "locality-by-item": "/v1/analytics/local-sale/items-clusters/info",
  "turnover": "/v1/analytics/turnover/stocks",
  "fbo-postings": "/v3/posting/fbo/list",
  "finance-types": "/v1/finance/accrual/types",
  "finance-day": "/v1/finance/accrual/by-day"
});
function isObject(value){return value!==null&&typeof value==="object"&&!Array.isArray(value);}

function statusKind(status){if(status>=200&&status<300)return "success";if(status===400||status===422)return "invalid_request";if(status===401)return "upstream_authentication";if(status===403)return "upstream_access_denied";if(status===404||status===405||status===410)return "endpoint_unavailable";if(status===429)return "rate_limited";if(status>=500)return "upstream_error";return "unexpected_status";}

function shape(value){
  if(Array.isArray(value))return {type:"array",length:value.length};
  if(!isObject(value))return {type:value===null?"null":typeof value};
  const keys=Object.keys(value).filter(k=>/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k)).sort().slice(0,30);
  return {type:"object",keys,arrays:Object.fromEntries(keys.filter(k=>Array.isArray(value[k])).map(k=>[k,value[k].length])),...(isObject(value.result)?{resultKeys:Object.keys(value.result).filter(k=>/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k)).sort().slice(0,30)}:{})};
}

function parseProbe(raw){
  if(typeof raw!=="string"||raw.length>4096)return null;
  let value;try{value=JSON.parse(raw);}catch{return null;}
  if(!isObject(value)||typeof value.method!=="string"||!Object.hasOwn(endpoints,value.method)||!isObject(value.payload))return null;
  if(Object.keys(value).some(k=>k!=="method"&&k!=="payload"))return null;
  // Limit diagnostic workloads even when a nested request schema is used.
  let nodes=0;
  function bounded(v,depth){
    if(++nodes>300||depth>6)return false;
    if(Array.isArray(v))return v.length<=20&&v.every(x=>bounded(x,depth+1));
    if(isObject(v))return Object.entries(v).every(([k,x])=>!["__proto__","prototype","constructor"].includes(k)&&(!["limit","page_size"].includes(k)||(Number.isInteger(x)&&x>0&&x<=20))&&bounded(x,depth+1));
    return typeof v!=="string"||v.length<=256;
  }
  if(!bounded(value.payload,0))return null;
  return {method:value.method,payload:value.payload,path:endpoints[value.method]};
}

async function runProbe(raw, deps){
  const request=parseProbe(raw);
  if(!request)return {status:400,body:{error:"invalid_probe_request"}};
  const creds=await deps.credentials();
  if(!creds?.clientId||!creds?.apiKey)return {status:503,body:{error:"ozon_credentials_unavailable"}};
  const start=Date.now();
  try{
    const response=await deps.fetcher("https://api-seller.ozon.ru"+request.path,{
      method:"POST",headers:{"Client-Id":creds.clientId,"Api-Key":creds.apiKey,"Content-Type":"application/json"},
      body:JSON.stringify(request.payload),redirect:"error",signal:deps.signal?.()
    });
    const status=response.status;
    let kind=statusKind(status);
    let responseShape;
    if(kind==="success"){
      try{responseShape=shape(await response.json());}
      catch{kind="invalid_response";}
    }
    return {status:200,body:{method:request.method,path:request.path,httpStatus:status,outcome:kind,elapsedMs:Date.now()-start,...(responseShape?{responseShape}:{})}};
  }catch{
    return {status:200,body:{method:request.method,path:request.path,httpStatus:null,outcome:"transport_error",elapsedMs:Date.now()-start}};
  }
}

async function handleProbe(req,deps){
  if(req.method!=="POST")return {status:405,body:{error:"method_not_allowed"}};
  try{
    const authorization=await deps.authorize(req);
    if(authorization!==200)return {status:authorization===401?401:403,body:{error:authorization===401?"authentication_required":"admin_required"}};
    const raw=await req.text();
    return await runProbe(raw,deps);
  }catch{return {status:500,body:{error:"probe_failed"}};}
}
export { parseProbe, statusKind, shape, runProbe, handleProbe };
