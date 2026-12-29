import {useState} from "react";
import OwnerEdgeDiagnostic from "./OwnerEdgeDiagnostic";
import {supabase} from "../supabase";
import {getCryptoProCertificates, signChallengeWithCryptoPro, type CryptoProCertificateInfo} from "../integrations/cryptoproTest";
import {checkChzSignature} from "../integrations/chzSignatureCheck";

type Stage = "idle"|"certs"|"challenge"|"sign"|"verify"|"success"|"error";
const labels:Record<Stage,string>={idle:"Выберите сертификат",certs:"Проверяю КриптоПро…",challenge:"Получаю тестовый запрос…",sign:"Подпишите во всплывающем окне КриптоПро",verify:"Проверяю вход и читаю баланс…",success:"Вход в рабочий ЧЗ подтверждён",error:"Проверка не пройдена"};
const btn={border:0,borderRadius:12,padding:"12px 18px",fontWeight:800,color:"#fff",background:"#1d4ed8",cursor:"pointer"};
const card={padding:18,border:"1px solid #e2e8f0",borderRadius:16,background:"#fff",display:"grid",gap:12};
async function call(body:Record<string,unknown>){
 const {data,error}=await supabase.functions.invoke("chz-readonly-auth-test",{body});
 if(error){
   let message=String(error.message||"Не удалось вызвать тестовый сервис.");
   try{const p=await (error as any).context?.json?.();if(typeof p?.error==="string")message=p.error;}catch{/* use fallback */}
   throw new Error(message);
 }
 if(data?.error)throw new Error(String(data.error));
 if(data?.mode!=="production_readonly")throw new Error("Ответ не относится к режиму безопасного чтения.");
 return data;
}
export default function ChestnyZnakAuthTestPage({ownerDiagnostics=false}:{ownerDiagnostics?:boolean}={}){
 const [stage,setStage]=useState<Stage>("idle");
 const [certs,setCerts]=useState<CryptoProCertificateInfo[]>([]);
 const [thumb,setThumb]=useState("");
 const [inn,setInn]=useState("");
 const [error,setError]=useState("");
 const [expiry,setExpiry]=useState("");
 const [connection,setConnection]=useState<{configured:boolean;omsIdHint?:string;connectionHint?:string;suzExpiresAt?:string;gisExpiresAt?:string}|null>(null);
 const [configError,setConfigError]=useState("");
 const [accounts,setAccounts]=useState<Array<{productGroupId:number;balanceKopecks:number|null}>|null>(null);
 const [balanceError,setBalanceError]=useState("");
 const [checkingConfig,setCheckingConfig]=useState(false);
 const busy=["certs","challenge","sign","verify"].includes(stage);
 async function configStatus(){
  if(checkingConfig)return;setCheckingConfig(true);setConfigError("");
  try{setConnection(await call({action:"config_status"}));}
  catch(e){setConfigError(e instanceof Error?e.message:"Не удалось прочитать настройки.");}
  finally{setCheckingConfig(false);}
 }
 async function detect(){
  if(busy)return;setStage("certs");setError("");setExpiry("");setThumb("");setCerts([]);
  try{
    const list=(await getCryptoProCertificates()).filter(c=>c.hasPrivateKey&&Date.parse(c.validFrom)<=Date.now()&&Date.parse(c.validTo)>Date.now());
    if(!list.length)throw new Error("Действующие сертификаты с закрытым ключом не найдены. Подключите Рутокен и проверьте КриптоПро.");
    setCerts(list);if(list.length===1)setThumb(list[0].thumbprint);
    setStage("idle");
  }catch(e){setError(e instanceof Error?e.message:"Не удалось проверить КриптоПро.");setStage("error");}
 }
 async function login(){
  if(busy||!thumb)return;setError("");setExpiry("");setAccounts(null);setBalanceError("");
  try{
    if(inn.trim()&&!/^\d{10}(\d{2})?$/.test(inn.trim()))throw new Error("ИНН должен содержать 10 или 12 цифр.");
    setStage("challenge");const ch=await call({action:"challenge"});
    if(typeof ch.uuid!=="string"||typeof ch.data!=="string"||!ch.data)throw new Error("ЧЗ не вернул запрос.");
    setStage("sign");const signature=await signChallengeWithCryptoPro(ch.data,thumb);
    const check=checkChzSignature(signature);if(!check.ok||check.mode!=="attached")throw new Error("Подпись должна быть присоединённой CAdES-BES.");
    setStage("verify");const result=await call({action:"signin",uuid:ch.uuid,signature,...(inn.trim()?{inn:inn.trim()}:{})});
    if(result.connected!==true||!result.expiresAt)throw new Error("Вход не подтверждён.");
    setExpiry(String(result.expiresAt));setAccounts(Array.isArray(result.balances)?result.balances:null);setBalanceError(result.balanceError||"");setStage("success");
  }catch(e){setError(e instanceof Error?e.message:"Тестовый вход не выполнен.");setStage("error");}
 }
 return <div style={{display:"grid",gap:16,maxWidth:960,margin:"0 auto",color:"#0f172a"}}>
  <section style={{...card,background:"#fff7ed",borderColor:"#fdba74"}}>
   <div style={{fontSize:22,fontWeight:900}}>🧪 Честный ЗНАК — проверка рабочего кабинета</div>
   <div>Реальный ГИС МТ, только вход и чтение баланса. Рабочий модуль, токен СУЗ, товары и документы не изменяются.</div>
   <div style={{fontSize:13,color:"#9a3412"}}>Для входа используем новый отдельный UUID-токен ГИС МТ, который не сохраняется. Никаких покупок кодов и УПД; ключ и PIN остаются в КриптоПро.</div>
  </section>
  <section style={card}>
   <div style={{fontSize:17,fontWeight:800}}>Параметры рабочего подключения</div>
   <OwnerEdgeDiagnostic kind="chz" enabled={ownerDiagnostics}/>
   <button type="button" disabled={checkingConfig||busy} style={{...btn,justifySelf:"start"}} onClick={()=>void configStatus()}>Прочитать сохранённые настройки ERP</button>
   {connection&&<div>СУЗ: <b>{connection.configured?"параметры найдены":"не настроен"}</b>{connection.configured&&<div>OMS ID {connection.omsIdHint} · устройство {connection.connectionHint}</div>}<div>Рабочая сессия СУЗ: {connection.suzExpiresAt?new Date(connection.suzExpiresAt).toLocaleString("ru-RU"):"нет данных"}</div></div>}
   {configError&&<div role="alert" style={{color:"#b91c1c"}}>{configError}</div>}
  </section>
  <section style={card}>
   <div style={{fontSize:17,fontWeight:800}}>1. Подключить КриптоПро</div>
   <div>Откройте страницу на рабочем компьютере, подключите Рутокен и разрешите расширению доступ к streetstream.ru.</div>
   <button type="button" disabled={busy} style={{...btn,justifySelf:"start",opacity:busy ? 0.6 : 1}} onClick={()=>void detect()}>Проверить КриптоПро и найти сертификат</button>
   {certs.length>0&&<label style={{display:"grid",gap:6}}>Сертификат УКЭП<select aria-label="Сертификат УКЭП" disabled={busy} value={thumb} onChange={e=>setThumb(e.target.value)} style={{padding:10,maxWidth:"100%",border:"1px solid #cbd5e1",borderRadius:10}}><option value="">Выберите сертификат</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName} · до {new Date(c.validTo).toLocaleDateString("ru-RU")}</option>)}</select></label>}
  </section>
  <section style={card}>
   <div style={{fontSize:17,fontWeight:800}}>2. Проверить вход в рабочий Честный знак</div>
   <label style={{display:"grid",gap:6}}>ИНН (необязательно, если не требуется для МЧД)<input inputMode="numeric" value={inn} disabled={busy} onChange={e=>setInn(e.target.value)} maxLength={12} style={{padding:10,maxWidth:300,border:"1px solid #cbd5e1",borderRadius:10}} /></label>
   <button type="button" disabled={busy||!thumb} style={{...btn,background:"#047857",justifySelf:"start",opacity:(busy||!thumb) ? 0.45 : 1}} onClick={()=>void login()}>Войти через УКЭП и проверить баланс</button>
   <div role="status" style={{padding:12,borderRadius:10,background:stage==="success"?"#ecfdf5":stage==="error"?"#fef2f2":"#f8fafc"}}><b>{labels[stage]}</b>{error&&<div style={{marginTop:5,color:"#b91c1c"}}>{error}</div>}{expiry&&<div style={{marginTop:5}}>ЧЗ подтвердил выдачу токена ГИС МТ до {new Date(expiry).toLocaleString("ru-RU")}. Токен не сохранялся и не используется в рабочей системе.</div>}</div>
   {accounts&&<div style={{display:"grid",gap:6}}><b>Лицевые счета ЧЗ</b>{accounts.length===0?<div>ЧЗ вернул пустой список счетов.</div>:accounts.map((a,i)=><div key={i}>Товарная группа {a.productGroupId}: <b>{a.balanceKopecks===null?"Баланс не указан":(a.balanceKopecks/100).toLocaleString("ru-RU",{style:"currency",currency:"RUB"})}</b></div>)}</div>}
   {balanceError&&<div style={{color:"#9a3412"}}>Вход подтверждён, но баланс не получен: {balanceError}</div>}
  </section>
  <section style={{...card,background:"#f8fafc"}}><b>Что здесь пока недоступно</b><div>Редактирование карточек, заказ кодов, ввод в оборот, ЭДО и обновление рабочего токена СУЗ отключены. Старый раздел Честного знака остаётся рабочим.</div></section>
 </div>;
}
