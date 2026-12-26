import {useEffect,useState} from "react";
import {supabase} from "../supabase";
import {getCryptoProCertificates,signChallengeWithCryptoPro,type CryptoProCertificateInfo} from "../integrations/cryptoproTest";
import {rememberSuzCertificate,rememberedSuzCertificate,chooseSigningCertificate,validSigningCertificates} from "../integrations/chzOrderSession";
import {checkChzSignature} from "../integrations/chzSignatureCheck";

type Kind="gis"|"suz";
type Access={active:boolean;expiresAt:string|null};
type Status={configured:boolean;omsIdHint:string|null;connectionHint:string|null;gis:Access;suz:Access&{lastPingOk:boolean|null}};
type Balance={productGroupId:number;balanceKopecks:number|null};
const card={padding:18,border:"1px solid #e2e8f0",borderRadius:16,background:"#fff",display:"grid",gap:12,minWidth:0};
const btn={padding:"10px 15px",border:0,borderRadius:10,background:"#0f766e",color:"#fff",fontWeight:800,cursor:"pointer"};
const date=(d?:string|null)=>d?new Date(d).toLocaleString("ru-RU"):"Нет данных";
function shortName(c:CryptoProCertificateInfo){return c.subjectName.match(/(?:^|,)\s*CN\s*=\s*("[^"]+"|[^,]+)/)?.[1]?.trim().replace(/^"|"$/g,"")||c.subjectName;}
async function call(body:Record<string,unknown>){
 const {data,error}=await supabase.functions.invoke("chz-working-connection",{body});
 if(error){let message=String(error.message||"Не удалось выполнить запрос.");try{const p=await (error as any).context?.json?.();if(typeof p?.error==="string")message=p.error;}catch{/* fallback */}throw new Error(message);}
 if(data?.error)throw new Error(String(data.error));return data;
}
function AccessCard({title,subtitle,value,label,disabled,onClick}:{title:string;subtitle:string;value?:Access&{lastPingOk?:boolean|null};label:string;disabled:boolean;onClick:()=>void}){
 const live=Boolean(value?.active);
 return <div style={card}><div style={{display:"flex",justifyContent:"space-between",gap:8,alignItems:"center",flexWrap:"wrap"}}><b>{title}</b><span style={{padding:"4px 9px",borderRadius:20,fontSize:12,fontWeight:800,color:live?"#166534":"#9a3412",background:live?"#dcfce7":"#ffedd5"}}>{value?(live?"Сессия действует":value.expiresAt&&Date.parse(value.expiresAt)<=Date.now()?"Сессия истекла":"Нет действующей сессии"):"Статус не подтверждён"}</span></div>
 <div style={{fontSize:14,color:"#64748b"}}>{subtitle}</div>
 {value?.expiresAt&&<div style={{fontSize:13}}>Срок действия: {date(value.expiresAt)}</div>}
 {value?.lastPingOk===true&&<small>Последняя проверка СУЗ прошла.</small>}
 {value?.lastPingOk===false&&<small>Последняя проверка СУЗ не подтверждена.</small>}
 <button type="button" style={{...btn,opacity:disabled||live?0.5:1,justifySelf:"start"}} disabled={disabled||live} onClick={onClick}>{live?"Подключение действует":label}</button></div>;
}
export default function ChestnyZnakConnectionPanel({onRenewed}:{onRenewed:()=>Promise<void>}){
 const [info,setInfo]=useState<Status|null>(null),[certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState(""),[balances,setBalances]=useState<Balance[]|null>(null),[count,setCount]=useState<number|null>(null),[inn,setInn]=useState("");
 const activeCert=certs.find(c=>c.thumbprint===thumb);
 async function reload(){
  try{setInfo(await call({action:"status"}));}catch(e){setError(e instanceof Error?e.message:"Не удалось прочитать статус.");}
 }
 useEffect(()=>{void reload()},[]);
 async function inspect(){
  if(busy)return;setBusy(true);setError("");setMessage("Проверяю КриптоПро…");
  try{const list=validSigningCertificates(await getCryptoProCertificates());
   setCerts(list);setThumb(chooseSigningCertificate(list,"",await rememberedSuzCertificate())?.thumbprint||"");if(!list.length)throw new Error("Действующий сертификат УКЭП не найден.");setMessage("КриптоПро подключён. Выберите сертификат.");}
  catch(e){setMessage("");setError(e instanceof Error?e.message:"КриптоПро недоступен.");}
  finally{setBusy(false);}
 }
 async function renew(kind:Kind){
  if(busy||!activeCert||!info?.configured||info[kind].active)return;setBusy(true);setError("");setMessage("Получаю запрос для подписи…");
  try{
   if(inn.trim()&&!/^\d{10}(\d{2})?$/.test(inn.trim()))throw new Error("ИНН должен содержать 10 или 12 цифр.");
   const ch=await call({action:"challenge",kind});if(ch.kind!==kind||!ch.uuid||!ch.data)throw new Error("Неверный запрос для подписи.");
   setMessage("Подтвердите подпись в окне КриптоПро.");
   const signature=await signChallengeWithCryptoPro(ch.data,activeCert.thumbprint);
   const shape=checkChzSignature(signature);if(!shape.ok||shape.mode!=="attached")throw new Error("КриптоПро не сформировал присоединённую подпись.");
   setMessage("Проверяю подключение в Честном знаке…");
   const r=await call({action:"signin",kind,uuid:ch.uuid,signature,...(inn.trim()?{inn:inn.trim()}:{})});
   if(r.connected!==true||r.kind!==kind)throw new Error("Подключение не подтверждено.");
   if(kind==="suz")await rememberSuzCertificate(activeCert.thumbprint);
   if(kind==="gis"){setBalances(Array.isArray(r.balances)?r.balances:null);setCount(typeof r.catalogTotal==="number"?r.catalogTotal:null);}
   setMessage(kind==="gis"?"ГИС МТ подключён: баланс и каталог проверены.":"СУЗ подключён: существующее устройство и доступ проверены.");
   await reload();await onRenewed();
  }catch(e){setMessage("");setError(e instanceof Error?e.message:"Не удалось обновить подключение.");await reload();}
  finally{setBusy(false);}
 }
 async function getBalance(){
  if(busy||!info?.gis.active)return;setBusy(true);setError("");setMessage("Читаю лицевые счета…");
  try{const r=await call({action:"balance"});if(!Array.isArray(r.balances))throw new Error("Баланс не подтверждён.");setBalances(r.balances);setMessage("Баланс обновлён.");}
  catch(e){setMessage("");setError(e instanceof Error?e.message:"Баланс не получен.");}
  finally{setBusy(false);}
 }
 const completeBalance=balances!==null&&balances.length>0&&balances.every(x=>Number.isSafeInteger(x.balanceKopecks));
 const total=completeBalance?balances!.reduce((sum,b)=>sum+b.balanceKopecks!,0)/100:null;
 return <section style={{...card,background:"#f8fafc"}}>
  <div style={{display:"flex",flexWrap:"wrap",alignItems:"center",justifyContent:"space-between",gap:10}}>
   <div><div style={{fontSize:20,fontWeight:900}}>Подключение к Честному знаку</div><div style={{fontSize:14,color:"#64748b"}}>Статус показывает срок сохранённой сессии. Вход и обновление выполняются через УКЭП.</div></div>
   <button type="button" disabled={busy} style={{...btn,background:"#475569"}} onClick={()=>void reload()}>Обновить статус</button>
  </div>
  <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(215px,1fr))",gap:12}}>
   <div style={card}>
    <b>👤 Электронная подпись</b>
    {activeCert?<><div style={{fontSize:18,fontWeight:850,overflowWrap:"anywhere"}}>{shortName(activeCert)}</div><div style={{fontSize:13,color:"#166534"}}>Действителен до {new Date(activeCert.validTo).toLocaleDateString("ru-RU")}</div></>:<div style={{color:"#64748b"}}>Подключите Рутокен и проверьте КриптоПро.</div>}
    <button type="button" disabled={busy} style={{...btn,justifySelf:"start"}} onClick={()=>void inspect()}>{activeCert?"Найти другой сертификат":"Найти сертификат УКЭП"}</button>
    {certs.length>1&&<select value={thumb} disabled={busy} aria-label="Сертификат УКЭП" onChange={e=>setThumb(e.target.value)} style={{padding:8,borderRadius:8,maxWidth:"100%"}}><option value="">Выберите сертификат</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{shortName(c)} — до {new Date(c.validTo).toLocaleDateString("ru-RU")}</option>)}</select>}
    <details><summary>Дополнительно: ИНН для МЧД</summary><input aria-label="ИНН для МЧД" inputMode="numeric" maxLength={12} value={inn} onChange={e=>setInn(e.target.value)} disabled={busy} style={{marginTop:8,padding:8,maxWidth:"100%",border:"1px solid #cbd5e1",borderRadius:8}}/></details>
   </div>
   <AccessCard title="ГИС МТ" subtitle="Каталог товаров и лицевые счета" value={info?.gis} label="Войти в ГИС МТ" disabled={busy||!activeCert||!info?.configured} onClick={()=>void renew("gis")}/>
   <AccessCard title="СУЗ · устройство ERP" subtitle="Заказ и получение кодов маркировки" value={info?.suz} label="Обновить подключение СУЗ" disabled={busy||!activeCert||!info?.configured} onClick={()=>void renew("suz")}/>
  </div>
  <div style={{...card,gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",alignItems:"center"}}>
   <div><div style={{fontSize:13,color:"#64748b"}}>Баланс Честного знака</div><div style={{fontSize:30,fontWeight:950}}>{total===null?"—":total.toLocaleString("ru-RU",{style:"currency",currency:"RUB"})}</div><button type="button" disabled={busy||!info?.gis.active} style={{...btn,opacity:busy||!info?.gis.active?0.5:1}} onClick={()=>void getBalance()}>Обновить баланс</button></div>
   <div><div style={{fontSize:13,color:"#64748b"}}>Национальный каталог</div><div style={{fontSize:22,fontWeight:850}}>{count===null?"—":count+" карточек"}</div><div style={{fontSize:12,color:"#64748b"}}>Число карточек при проверке авторизации</div></div>
   {balances&&<details><summary>Лицевые счета по товарным группам</summary>{balances.length===0?<div>Нет счетов в ответе ЧЗ.</div>:balances.map((x,i)=><div key={i}>Группа {x.productGroupId}: {x.balanceKopecks===null?"не указано":(x.balanceKopecks/100).toLocaleString("ru-RU",{style:"currency",currency:"RUB"})}</div>)}</details>}
  </div>
  <details><summary>Сохранённые параметры устройства</summary><div style={{fontSize:13,marginTop:5}}>Настройка: {info?info.configured?"Найдена":"Не найдена":"Проверяется"} · OMS ID {info?.omsIdHint||"—"} · соединение {info?.connectionHint||"—"}. Токены не выводятся.</div></details>
  {message&&<div role="status" style={{padding:10,borderRadius:9,background:"#ecfdf5",color:"#166534"}}>{message}</div>}
  {error&&<div role="alert" style={{padding:10,borderRadius:9,background:"#fef2f2",color:"#b91c1c"}}>{error}</div>}
 </section>;
}
