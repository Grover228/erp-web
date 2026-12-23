const SELLER = "https://api-seller.ozon.ru";
const PERFORMANCE = "https://api-performance.ozon.ru";
export function validateCandidate(body) {
  if (!body || !["seller", "performance"].includes(body.provider)) return null;
  const {provider} = body;
  const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
  const secret = typeof body.secret === "string" ? body.secret.trim() : "";
  if (!clientId || clientId.length > 160 || !secret || secret.length > 1024 || /[\r\n]/.test(clientId + secret)) return null;
  if (provider === "seller" && !/^\d+$/.test(clientId)) return null;
  const expiry = body.expiry === "" || body.expiry == null ? null : body.expiry;
  if (expiry !== null && (typeof expiry !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(expiry) || Number.isNaN(Date.parse(expiry)))) return null;
  return {provider, clientId, secret, expiry};
}
export async function validateUpstream(candidate, fetcher=fetch, signal=()=>AbortSignal.timeout(10000)) {
  try {
    if (candidate.provider === "seller") {
      const r = await fetcher(SELLER + "/v3/product/list", {
        method: "POST", redirect: "error", signal: signal(),
        headers: {"Client-Id":candidate.clientId,"Api-Key":candidate.secret,"Content-Type":"application/json"},
        body: JSON.stringify({filter:{visibility:"ALL"},last_id:"",limit:1}),
      });
      return {ok:r.ok, status:r.status};
    }
    const t = await fetcher(PERFORMANCE + "/api/client/token", {
      method:"POST", redirect:"error", signal:signal(), headers:{"Content-Type":"application/json","Accept":"application/json"},
      body:JSON.stringify({client_id:candidate.clientId,client_secret:candidate.secret,grant_type:"client_credentials"})
    });
    if (!t.ok) return {ok:false,status:t.status};
    const token = (await t.json()).access_token;
    if (typeof token !== "string" || !token) return {ok:false,status:502};
    const r = await fetcher(PERFORMANCE + "/api/client/campaign", {method:"GET",redirect:"error",signal:signal(),headers:{"Authorization":"Bearer "+token,"Accept":"application/json"}});
    return {ok:r.ok,status:r.status};
  } catch { return {ok:false,status:null}; }
}
export async function handleConnection(request, deps) {
 const method = request.method;
 if (method !== "POST") return { status:405, body:{error:"method_not_allowed"} };
 try {
  const auth = await deps.authorize(request);
  if (auth !== 200) return {status:auth===401?401:403,body:{error:auth===401?"authentication_required":"admin_required"}};
  const text=await request.text();
  if(text.length>4096) return {status:400,body:{error:"invalid_request"}};
  let b;try{b=JSON.parse(text)}catch{return {status:400,body:{error:"invalid_request"}}}
  if (b.action === "status") return {status:200,body:{connections:await deps.status()}};
  if (b.action === "test" || b.action === "stage" || b.action === "connect-performance") {
    const c=validateCandidate(b);
    if(!c)return {status:400,body:{error:"invalid_credentials"}};
    if(b.action==="connect-performance" && c.provider!=="performance")return {status:400,body:{error:"invalid_provider"}};
    if(c.provider==="seller" && deps.expectedSellerId && c.clientId !== deps.expectedSellerId)
      return {status:400,body:{error:"seller_mismatch"}};
    const validation=await validateUpstream(c,deps.fetcher,deps.signal);
    if(!validation.ok)return {status:200,body:{ok:false,provider:c.provider,httpStatus:validation.status}};
    if(b.action==="connect-performance"){
      const id=await deps.stage(c); await deps.activatePerformance(id);
      return {status:200,body:{ok:true,provider:c.provider,connected:true,httpStatus:validation.status}};
    }
    if(b.action==="stage"){
      await deps.stage(c);
      return {status:200,body:{ok:true,provider:c.provider,staged:true,httpStatus:validation.status}};
    }
    return {status:200,body:{ok:true,provider:c.provider,httpStatus:validation.status}};
  }
  return {status:400,body:{error:"unsupported_action"}};
 } catch { return {status:500,body:{error:"connection_operation_failed"}}; }
}
