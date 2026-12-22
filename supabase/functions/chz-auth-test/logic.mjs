// Only the official demonstrational True API environment can be used.
export const TEST_BASE = "https://markirovka.sandbox.crptech.ru/api/v3/true-api";
const uuidRE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const b64RE=/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
export class TestError extends Error {
  constructor(message,status=400){super(message);this.status=status;}
}
async function request(fetcher,path,body){
  let response;
  try {
    response=await fetcher(TEST_BASE+path,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:body?{'Accept':'application/json','Content-Type':'application/json'}:{'Accept':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{})});
  } catch {throw new TestError('Демонстрационный контур ЧЗ недоступен. Попробуйте позже.',502);}
  const payload=await response.json().catch(()=>null);
  if(!response.ok){
    // Don't echo arbitrary upstream bodies, tokens, signed content or credentials.
    const code=response.status;
    let reason='Проверьте регистрацию в демонстрационном контуре и действительность сертификата.';
    if(code===400)reason='Запрос или подпись не приняты. Проверьте регистрацию и сертификат, затем повторите вход с новым запросом.';
    if(code===401||code===403)reason='Доступ в демонстрационный контур не разрешён. Проверьте регистрацию тестового участника.';
    throw new TestError(`ЧЗ (тест) вернул HTTP ${code}. ${reason}`,502);
  }
  if(!payload||typeof payload!=='object')throw new TestError('Некорректный ответ демонстрационного ЧЗ.',502);
  return payload;
}
export async function handleAuthTest(body,fetcher){
  if(body?.action==='challenge'){
    const p=await request(fetcher,'/auth/key');
    if(typeof p.uuid!=='string'||!uuidRE.test(p.uuid)||typeof p.data!=='string'||p.data.length<1||p.data.length>8192)
      throw new TestError('Тестовый ЧЗ не вернул корректный запрос для подписи.',502);
    return {mode:'sandbox',uuid:p.uuid,data:p.data};
  }
  if(body?.action==='signin'){
    const uuid=typeof body.uuid==='string'?body.uuid:'';
    const data=typeof body.signature==='string'?body.signature.replace(/\s+/g,''):'';
    const inn=typeof body.inn==='string'?body.inn.trim():'';
    if(!uuidRE.test(uuid)||!data||data.length>262144||!b64RE.test(data)|| (inn&&!/^\d{10}(\d{2})?$/.test(inn))){
      throw new TestError('Некорректные данные входа. Повторите проверку.');
    }
    const p=await request(fetcher,'/auth/simpleSignIn',{uuid,data,unitedToken:true,...(inn?{inn}:{})});
    if(typeof p.uuidToken!=='string'||!uuidRE.test(p.uuidToken)||typeof p.expireDate!=='string'||!Number.isFinite(Date.parse(p.expireDate))||Date.parse(p.expireDate)<=Date.now()){
      throw new TestError('ЧЗ не подтвердил действующий UUID-токен тестового входа.',502);
    }
    // Test result only. Neither token is persisted, returned, reused, or logged.
    return {mode:'sandbox',connected:true,expiresAt:p.expireDate};
  }
  throw new TestError('Операция не разрешена на стенде входа.',400);
}
