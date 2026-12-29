const env=(name:string)=>Deno.env.get(name)||'';
const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
function serverAuth(req:Request){
 const service=env("SUPABASE_SERVICE_ROLE_KEY");if(service&&req.headers.get("authorization")==="Bearer "+service)return true;
 const key=req.headers.get("apikey");if(!key)return false;
 try{return (service&&key===service)||Object.values(JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}")).some(v=>typeof v==="string"&&v===key)}catch{return false}
}

export default async req=>{if(req.method!=="POST")return json({error:"method"},405);if(!serverAuth(req))return json({error:"unauthorized"},401);try{const k=env("YANDEX_MARKET_API_KEY");if(!k)return json({configured:false},503);const r=await fetch("https://api.partner.market.yandex.ru/v2/auth/token",{method:"POST",headers:{"Api-Key":k,"Accept":"application/json","Content-Type":"application/json"},redirect:"error",signal:AbortSignal.timeout(10000)});if(!r.ok)return json({marketStatus:r.status},502);const x=await r.json();const scopes=x?.result?.apiKey?.authScopes;if(!Array.isArray(scopes)||scopes.some((v:unknown)=>typeof v!=="string"||!/^([A-Z_]+|[a-z-]+)(:read-only)?$/.test(v)))return json({error:"invalid_scope_response"},502);return json({marketStatus:r.status,scopes,writeStock:scopes.some((v:string)=>["ALL_METHODS","INVENTORY_AND_ORDER_PROCESSING","OFFERS_AND_CARDS_MANAGEMENT","all-methods","inventory-and-order-processing","offers-and-cards-management"].includes(v))});}catch{return json({error:"scope_check_failed"},502)}}
