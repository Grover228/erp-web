// First-class working connection; never creates devices, codes, or documents.
export const TRUE="https://markirovka.crpt.ru/api/v3/true-api";
const SUZ="https://suzgrid.crpt.ru/api/v3";
const NK="https://xn--80aqu.xn----7sbabas4ajkhfocclk9d3cvfsa.xn--p1ai";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const B64=/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
export class ConnectionError extends Error{constructor(message,status=400){super(message);this.status=status;}}
export const active=(token,expiry,now=Date.now())=>Boolean(token&&Number.isFinite(Date.parse(expiry))&&Date.parse(expiry)>now);
const hint=v=>typeof v==="string"&&v.length>4?"••••"+v.slice(-4):null;
export function status(s,now=Date.now()){
 return {configured:Boolean(s?.oms_id&&s?.oms_connection),omsIdHint:hint(s?.oms_id),connectionHint:hint(s?.oms_connection),
  suz:{active:active(s?.client_token,s?.expires_at,now),expiresAt:s?.expires_at||null,lastPingOk:s?.last_ping_ok??null},
  gis:{active:active(s?.gis_token,s?.gis_expires_at,now),expiresAt:s?.gis_expires_at||null}};
}
function requireKind(k){if(k!=="gis"&&k!=="suz")throw new ConnectionError("Неизвестный тип подключения.");return k;}
function requireState(s){if(!s?.id||!UUID.test(s.oms_id||"")||!UUID.test(s.oms_connection||""))throw new ConnectionError("Сохранённое устройство СУЗ не найдено; используйте прежние настройки.");}
function requireExpired(s,k,now){if(status(s,now)[k].active)throw new ConnectionError("Подключение уже активно. Не обновляю действующий токен.",409);}
async function fetchResult(fetcher,url,init,label,expectJson=true){
 let r;
 try{r=await fetcher(url,{...init,redirect:"error",signal:AbortSignal.timeout(12000)});}
 catch{throw new ConnectionError(label+": сервис недоступен.",502);}
 if(!r.ok)throw new ConnectionError(label+": ЧЗ вернул HTTP "+r.status+".",502);
 if(!expectJson)return {};
 const p=await r.json().catch(()=>null);
 if(!p||typeof p!=="object")throw new ConnectionError(label+": некорректный ответ ЧЗ.",502);
 return p;
}
const jsonHeaders={Accept:"application/json","Content-Type":"application/json"};
async function getBalances(fetcher,token){
 const b=await fetchResult(fetcher,TRUE+"/elk/product-groups/balance/all",{headers:{Accept:"application/json",Authorization:"Bearer "+token}},"Чтение баланса");
 if(!Array.isArray(b))throw new ConnectionError("ЧЗ не вернул список лицевых счетов.",502);
 return b.filter(x=>Number.isSafeInteger(x?.productGroupId)).map(x=>({productGroupId:x.productGroupId,balanceKopecks:Number.isSafeInteger(x.balance)?x.balance:null}));
}
async function catalogCheck(fetcher,token,now){
 const p=new URLSearchParams({limit:"1",offset:"0",from_date:"2015-01-01 00:00:00",to_date:new Date(now).toISOString().slice(0,19).replace("T"," "),format:"json"});
 const data=await fetchResult(fetcher,NK+"/v4/product-list?"+p,{headers:{Accept:"application/json",Authorization:"Bearer "+token}},"Чтение Национального каталога");
 if(!Array.isArray(data?.result?.goods))throw new ConnectionError("Национальный каталог не подтвердил чтение карточек.",502);
 return Number.isSafeInteger(Number(data.result.total))?Number(data.result.total):null;
}
export async function handleWorkingConnection(body,{fetcher,readState,claimSuz,finishSuz,failSuz,saveGis,now=()=>Date.now()}){
 const s=await readState();
 if(body?.action==="status")return status(s,now());
 requireState(s);
 if(body?.action==="balance"){
  if(!active(s.gis_token,s.gis_expires_at,now()))throw new ConnectionError("Сначала обновите вход в ГИС МТ.");
  return {balances:await getBalances(fetcher,s.gis_token)};
 }
 const k=requireKind(body?.kind);
 requireExpired(s,k,now());
 if(body?.action==="challenge"){
  const p=await fetchResult(fetcher,TRUE+"/auth/key",{headers:{Accept:"application/json"}},"Получение строки для подписи");
  if(!UUID.test(p.uuid||"")||typeof p.data!=="string"||!p.data||p.data.length>8192)throw new ConnectionError("ЧЗ не вернул данные для подписи.",502);
  return {uuid:p.uuid,data:p.data,kind:k};
 }
 if(body?.action!=="signin")throw new ConnectionError("Операция не разрешена.");
 const uuid=typeof body.uuid==="string"?body.uuid:"",data=typeof body.signature==="string"?body.signature.replace(/\s+/g,""):"",inn=typeof body.inn==="string"?body.inn.trim():"";
 if(!UUID.test(uuid)||!data||data.length>262144||!B64.test(data)||(inn&&!/^\d{10}(\d{2})?$/.test(inn)))throw new ConnectionError("Некорректные данные подписи.");
 const authBody={uuid,data,...(inn?{inn}:{})};
 if(k==="gis"){
  const p=await fetchResult(fetcher,TRUE+"/auth/simpleSignIn",{method:"POST",headers:jsonHeaders,body:JSON.stringify({...authBody,unitedToken:true})},"Вход в ГИС МТ");
  if(!UUID.test(p.uuidToken||"")||!active(p.uuidToken,p.expireDate,now()))throw new ConnectionError("ГИС МТ не подтвердил действующий UUID-токен.",502);
  const balances=await getBalances(fetcher,p.uuidToken);
  // Ensure the token works for the old National Catalog integration before persisting.
  const catalogTotal=await catalogCheck(fetcher,p.uuidToken,now());
  await saveGis(s,{gis_token:p.uuidToken,gis_expires_at:p.expireDate});
  return {connected:true,kind:k,expiresAt:p.expireDate,balances,catalogTotal};
 }
 const lease=await claimSuz(s,now());
 let token;
 try {
  const p=await fetchResult(fetcher,TRUE+"/auth/simpleSignIn/"+encodeURIComponent(s.oms_connection),{method:"POST",headers:jsonHeaders,body:JSON.stringify(authBody)},"Вход в существующий СУЗ");
  token=typeof p.token==="string"?p.token:"";
  if(!token||token.length>8192)throw new ConnectionError("СУЗ не выдал токен.",502);
  await fetchResult(fetcher,SUZ+"/ping?omsId="+encodeURIComponent(s.oms_id),{headers:{Accept:"application/json",clientToken:token}},"Проверка доступа СУЗ",false);
  const expiresAt=new Date(now()+10*3600_000-60_000).toISOString();
  await finishSuz(lease,{client_token:token,expires_at:expiresAt,api_version:"v3",last_ping_at:new Date(now()).toISOString(),last_ping_ok:true,last_ping_message:"Соединение проверено"});
  return {connected:true,kind:k,expiresAt};
 }catch(e){
  await failSuz(lease).catch(()=>{});
  throw e;
 }
}
