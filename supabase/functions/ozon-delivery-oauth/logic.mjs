export const REDIRECT='https://streetstream.ru/api/ozon-delivery-oauth';
export const SCOPE='seller-api.ozon-logistics';
export const TOKEN_ENDPOINT='https://xapi.ozon.ru/oauth/token';
const encoder=new TextEncoder();
export const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
export async function hash(s){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(s))))}
export function equal(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let v=0;for(let i=0;i<a.length;i++)v|=a.charCodeAt(i)^b.charCodeAt(i);return v===0}
export function authorizationUrl(clientId,state){const u=new URL('https://seller.ozon.ru/app/appstore/oauth/authorize');u.search=new URLSearchParams({response_type:'code',access_type:'offline',client_id:clientId,redirect_uri:REDIRECT,scope:SCOPE,state}).toString();return u.href}
export function validateGrant(grant,now=Date.now(),expectedSellerId=undefined){
 if(!grant||typeof grant.access_token!=='string'||typeof grant.refresh_token!=='string'||grant.access_token.length<10||grant.refresh_token.length<10||String(grant.token_type).toLowerCase()!=='bearer')throw Error('invalid grant');
 if(expectedSellerId){
  try{const payload=JSON.parse(atob(grant.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));if(String(payload.sub)!==String(expectedSellerId))throw Error('mismatch');}catch{throw Error('unexpected Seller account');}
 }
 const scopes=Array.isArray(grant.scope)?grant.scope:String(grant.scope??'').split(' ');
 if(!scopes.includes(SCOPE)||scopes.filter(Boolean).some(s=>s!==SCOPE))throw Error('unexpected grant scope');
 const n=Number(grant.expires_in); const expires=n>1000000000?n*1000:now+n*1000;
 if(!Number.isFinite(expires)||expires<=now+30000||expires>now+24*3600e3)throw Error('invalid grant expiry');
 return {payload:{access_token:grant.access_token,refresh_token:grant.refresh_token},expiry:new Date(expires).toISOString()};
}
export async function tokenExchange({clientId,clientSecret,code,refreshToken,expectedSellerId,fetcher=fetch}){
 const body={client_id:clientId,client_secret:clientSecret,grant_type:code?'authorization_code':'refresh_token',...(code?{redirect_uri:REDIRECT,code}:{refresh_token:refreshToken})};
 const response=await fetcher(TOKEN_ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw Error('OAuth token exchange failed');
 return validateGrant(await response.json(),Date.now(),expectedSellerId);
}
