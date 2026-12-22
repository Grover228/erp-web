// Working GIS MT: this pilot can ONLY authenticate and read balances.
export const LIVE_BASE="https://markirovka.crpt.ru/api/v3/true-api";
const uuidRE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const b64RE=/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
export class TestError extends Error {constructor(message,status=400){super(message);this.status=status;}}
async function request(fetcher,path,body,token){
  if(!["/auth/key","/auth/simpleSignIn","/elk/product-groups/balance/all"].includes(path)) throw new TestError("Запрос вне разрешённого списка.");
  const balance=path==="/elk/product-groups/balance/all";
  if((path==="/auth/simpleSignIn")!==Boolean(body)||balance!==Boolean(token))throw new TestError("Неверный режим запроса.");
  let response;
  try{response=await fetcher(LIVE_BASE+path,{method:body?"POST":"GET",redirect:"error",signal:AbortSignal.timeout(12000),
    headers:{Accept:"application/json",...(body?{"Content-Type":"application/json"}:{}),...(token?{Authorization:"Bearer "+token}:{})},...(body?{body:JSON.stringify(body)}:{})});}
  catch{throw new TestError("Рабочий ЧЗ недоступен при выполнении безопасной проверки.",502);}
  const p=await response.json().catch(()=>null);
  if(!response.ok)throw new TestError(`ЧЗ вернул HTTP ${response.status} на этапе ${balance?"чтения баланса":path==="/auth/key"?"получения запроса":"входа"}.`,502);
  if(!p||typeof p!=="object")throw new TestError("Некорректный ответ ЧЗ.",502);
  return p;
}
export function maskConfiguration(state){
  const last4=v=>typeof v==="string"&&v.length>4?"••••"+v.slice(-4):null;
  return {mode:"production_readonly",configured:Boolean(state?.oms_id&&state?.oms_connection),omsIdHint:last4(state?.oms_id),connectionHint:last4(state?.oms_connection),
    suzExpiresAt:typeof state?.expires_at==="string"?state.expires_at:null,gisExpiresAt:typeof state?.gis_expires_at==="string"?state.gis_expires_at:null};
}
export async function handleReadOnlyAuth(body,fetcher){
  if(body?.action==="challenge"){
    const p=await request(fetcher,"/auth/key");
    if(typeof p.uuid!=="string"||!uuidRE.test(p.uuid)||typeof p.data!=="string"||!p.data||p.data.length>8192)
      throw new TestError("ЧЗ не вернул запрос для подписи.",502);
    return {mode:"production_readonly",uuid:p.uuid,data:p.data};
  }
  if(body?.action==="signin"){
    const uuid=typeof body.uuid==="string"?body.uuid:"";
    const data=typeof body.signature==="string"?body.signature.replace(/\s+/g,""):"";
    const inn=typeof body.inn==="string"?body.inn.trim():"";
    if(!uuidRE.test(uuid)||!data||data.length>262144||!b64RE.test(data)||(inn&&!/^\d{10}(\d{2})?$/.test(inn)))throw new TestError("Некорректные данные входа.");
    const p=await request(fetcher,"/auth/simpleSignIn",{uuid,data,unitedToken:true,...(inn?{inn}:{})});
    if(typeof p.uuidToken!=="string"||!uuidRE.test(p.uuidToken)||typeof p.expireDate!=="string"||!Number.isFinite(Date.parse(p.expireDate))||Date.parse(p.expireDate)<=Date.now())
      throw new TestError("ЧЗ не подтвердил действующий UUID-токен.",502);
    // Only one read-only request with the new token, never send the token to the UI.
    let balances=null,balanceError=null;
    try{
      const b=await request(fetcher,"/elk/product-groups/balance/all",undefined,p.uuidToken);
      if(!Array.isArray(b))throw new TestError("ЧЗ не вернул список лицевых счетов.",502);
      balances=b.filter(x=>Number.isSafeInteger(x?.productGroupId)).map(x=>({productGroupId:x.productGroupId,balanceKopecks:Number.isSafeInteger(x.balance)?x.balance:null}));
    }catch(e){balanceError=e instanceof TestError?e.message:"Баланс не подтверждён.";}
    return {mode:"production_readonly",connected:true,expiresAt:p.expireDate,balances,balanceError};
  }
  throw new TestError("Операция не разрешена при проверке чтения.");
}
