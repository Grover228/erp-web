// A missing managed connection is the only condition that permits the legacy fallback.
// An unresolved, expired, or mismatched managed connection fails closed.
export async function resolveSeller(getActive, getLegacy, now = () => new Date()) {
  const legacy=getLegacy();
  let result;try{result=await getActive()}catch{return {clientId:null,apiKey:null}}
  if(result===null)return legacy.clientId&&legacy.apiKey?legacy:{clientId:null,apiKey:null};
  if(!result||result.invalid||typeof result.clientId!=="string"||typeof result.secret!=="string"||!result.secret||result.clientId!==legacy.clientId)return {clientId:null,apiKey:null};
  if(result.expiry && result.expiry < now().toISOString().slice(0,10))return {clientId:null,apiKey:null};
  return {clientId:result.clientId,apiKey:result.secret};
}
