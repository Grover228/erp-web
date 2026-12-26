import {useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
import OzonApiConnections from "./OzonApiConnections";
import ChestnyZnakConnectionPanel from "./ChestnyZnakConnectionPanel";
import {getCryptoProCertificates,signChallengeWithCryptoPro,type CryptoProCertificateInfo} from "../integrations/cryptoproTest";
import {CONNECTION_SECTIONS,parseAuthorizationStatus,type ConnectionSection} from "./connectionsNavigation.mjs";
import "./connections-center.css";

const definitions={
 ozon:{name:"Ozon",description:"Seller API · Performance API · доставка"},
 yandex:{name:"Яндекс Маркет",description:"Обмен заказами, остатки и диагностика"},
 chz:{name:"Честный ЗНАК",description:"ГИС МТ · СУЗ · УКЭП / Рутокен"},
 edo:{name:"ЭДО Лайт",description:"Сессия электронного документооборота"}
} as const;
async function call(action:string,body:Record<string,unknown>={}){
 const {data,error}=await supabase.functions.invoke("edo-lite-upd",{body:{action,...body}});
 if(error||!data||data.error)throw new Error("ЭДО не подтвердил запрос. Проверьте соединение.");
 return data;
}
function Status({value}:{value:boolean|null}){
 return <span className="connection-chip" data-status={value===null?"unknown":value?"yes":"no"}>{value===null?"Не подтверждено":value?"Активно":"Не активно"}</span>;
}
function OzonDeliveryStatus(){
 const [status,setStatus]=useState<{points:boolean;quote:boolean}|null>(null),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
 const lock=useRef(false);
 async function check(){
  if(lock.current)return;lock.current=true;setBusy(true);setFailed(false);
  try{const r=await fetch("/api/ozon-delivery",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"status"}),cache:"no-store"});
   const d=await r.json();if(!r.ok||d.ok!==true||typeof d.pointsEnabled!=="boolean"||typeof d.quoteEnabled!=="boolean")throw Error("Не подтверждено");
   setStatus({points:d.pointsEnabled,quote:d.quoteEnabled});
  }catch{setStatus(null);setFailed(true)}finally{lock.current=false;setBusy(false)}
 }
 return <div className="connection-inner"><h3>Ozon Доставка</h3><p>Проверка доступности пунктов выдачи и расчёта. Напрямую состояние токена не показывает.</p><div className="connection-status-row"><span>Пункты выдачи</span><Status value={status?.points??null}/></div><div className="connection-status-row"><span>Расчёт доставки</span><Status value={status?.quote??null}/></div><button className="connection-button" type="button" disabled={busy} onClick={()=>void check()}>{busy?"Проверяем…":"Проверить доступность"}</button>{failed&&<small role="status">Ответ сервиса не подтверждён.</small>}</div>;
}
function YandexConnection({onOpen}:{onOpen:()=>void}){
 const [status,setStatus]=useState<{sync:boolean;publish:boolean}|null>(null),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
 const seq=useRef(0);
 async function check(){const id=++seq.current;setBusy(true);setFailed(false);try{
  const {data,error}=await supabase.functions.invoke("yandex-badge-control",{body:{action:"status"}});
  if(error||data?.ok!==true||typeof data.state?.effectiveSync!=="boolean"||typeof data.state?.effectivePublish!=="boolean")throw Error("Не подтверждено");
  if(id===seq.current)setStatus({sync:data.state.effectiveSync,publish:data.state.effectivePublish});
 }catch{if(id===seq.current){setStatus(null);setFailed(true)}}finally{if(id===seq.current)setBusy(false)}}
 useEffect(()=>{void check();return()=>{seq.current++}},[]);
 return <div className="connection-inner"><p>Рабочие переключатели и полная сверка остаются в существующем разделе Яндекс Маркета. Здесь только проверка состояния обмена; ключи не отображаются.</p>
  <div className="connection-status-row"><span>Обмен заказами</span><Status value={status?.sync??null}/></div>
  <div className="connection-status-row"><span>Передача остатков</span><Status value={status?.publish??null}/></div>
  <div className="connection-actions"><button type="button" className="connection-button" disabled={busy} onClick={()=>void check()}>{busy?"Проверяем…":"Обновить статус"}</button><button type="button" className="connection-button primary" onClick={onOpen}>Открыть настройки Яндекс Маркета</button></div>
  {failed&&<small role="status">Состояние обмена не подтверждено.</small>}
  <small>Отдельное добавление API-ключа через этот экран пока не поддерживается сервером.</small>
 </div>;
}
export function EdoConnection({authEnabled,onOpen,onRenewed,compact=false,disabled=false,refreshRequest=0,onBusyChange}:{authEnabled:boolean|null;onOpen?:()=>void;onRenewed:()=>Promise<unknown>;compact?:boolean;disabled?:boolean;refreshRequest?:number;onBusyChange?:(busy:boolean)=>void}){
 const [status,setStatus]=useState<{authorized:boolean;expiresAt:string|null}|null>(null),[certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 const lock=useRef(false),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 function working(value:boolean){if(mounted.current){setBusy(value);onBusyChange?.(value)}}
 async function refresh(){if(lock.current)return;lock.current=true;working(true);setNotice("");try{setStatus(parseAuthorizationStatus(await call("auth_status")))}catch{setStatus(null);setNotice("Статус авторизации ЭДО не подтверждён.")}finally{lock.current=false;working(false)}}
 useEffect(()=>{void refresh()},[refreshRequest]);
 async function findCertificate(){if(lock.current||disabled||authEnabled!==true)return;lock.current=true;working(true);setNotice("");setThumb("");try{
   const now=Date.now();const found=(await getCryptoProCertificates()).filter(c=>c.hasPrivateKey&&Date.parse(c.validFrom)<=now&&Date.parse(c.validTo)>now);
   setCerts(found);if(found.length===1)setThumb(found[0].thumbprint);if(!found.length)setNotice("Действующий сертификат УКЭП не найден.");
 }catch{setCerts([]);setNotice("Не удалось прочитать сертификаты КриптоПро.")}finally{lock.current=false;working(false)}}
 async function authorize(){
  if(lock.current||disabled||authEnabled!==true||status?.authorized!==false||!thumb||!certs.some(c=>c.thumbprint===thumb))return;
  if(!window.confirm("Подтвердить только вход в ЭДО Лайт с помощью УКЭП? Документы не будут подписаны или отправлены."))return;
  lock.current=true;working(true);setNotice("");
  try{
   const chosen=certs.find(c=>c.thumbprint===thumb)!;
   if(!chosen.hasPrivateKey||Date.parse(chosen.validFrom)>Date.now()||Date.parse(chosen.validTo)<=Date.now())throw Error("Сертификат устарел");
   const r=await call("auth_challenge");
   if(r.authorized!==true){
    if(typeof r.challenge!=="string"||!r.challenge||r.challenge.length>10000||typeof r.uuid!=="string"||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(r.uuid))throw Error("Запрос авторизации не подтверждён");
    const signature=await signChallengeWithCryptoPro(r.challenge,thumb,false);
    const response=await call("auth_signin",{uuid:r.uuid,signature,confirmed:true});
    if(response.authorized!==true)throw Error("Авторизация не подтверждена");
   }
   const checked=parseAuthorizationStatus(await call("auth_status"));setStatus(checked);
   if(checked.authorized!==true)throw Error("Авторизация не подтверждена");
   setNotice("Вход в ЭДО подтверждён. Документы не подписаны.");if(mounted.current)await onRenewed();
  }catch{setStatus(null);setNotice("Не удалось подтвердить вход. Обновите статус перед повторной попыткой.")}finally{working(false);lock.current=false}
 }
 const canAuthorize=authEnabled===true&&status?.authorized===false;
 if(compact&&status?.authorized===true)return notice?<p role="status" className="edo-inline-auth-confirmed">{notice}</p>:null;
 const unavailable=busy||disabled;
 return <div className={"connection-inner"+(compact?" connection-inner--compact":"")}>
  <div className="connection-status-row"><span>{compact?(status?.authorized===false?(status.expiresAt?"Сессия ЭДО Лайт истекла":"Нужен вход в ЭДО Лайт"):"Авторизация ЭДО Лайт"):"Сессия ЭДО Лайт"}</span><Status value={status?.authorized??null}/></div>
  {!!status?.expiresAt&&<small>Срок: {new Date(status.expiresAt).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} МСК</small>}
  <p>{compact?"Войдите через УКЭП здесь. После подтверждения история обновится.":"Вход выполняется вручную через КриптоПро и Рутокен. Права на подписание и отправку документа остаются в рабочей очереди."}</p>
  {authEnabled!==true&&<small>{authEnabled===false?"Вход через ERP пока не разрешён сервером.":"Возможность входа не подтверждена сервером."}</small>}
  <div className="connection-actions"><button type="button" className="connection-button" disabled={unavailable} onClick={()=>void refresh()}>Обновить статус</button>{canAuthorize&&<button type="button" className="connection-button" disabled={unavailable} onClick={()=>void findCertificate()}>Найти сертификат УКЭП</button>}</div>
  {canAuthorize&&certs.length>0&&<label>Сертификат УКЭП<select aria-label="Сертификат ЭДО" disabled={unavailable} value={thumb} onChange={e=>setThumb(e.target.value)}><option value="">Выберите сертификат</option>{certs.map(c=><option key={c.thumbprint} value={c.thumbprint}>{c.subjectName} · до {new Date(c.validTo).toLocaleDateString("ru-RU")}</option>)}</select></label>}
  {canAuthorize&&certs.length>0&&<button type="button" className="connection-button primary" disabled={unavailable||!thumb} onClick={()=>void authorize()}>Подтвердить вход через УКЭП</button>}
  {notice&&<small role="status">{notice}</small>}
  {!compact&&onOpen&&<button type="button" className="connection-button" onClick={onOpen}>Перейти к документам на подпись</button>}
 </div>;
}
export default function ConnectionsCenter({authEnabled,onOpenIntegration,onRenewed}:{authEnabled:boolean|null;onOpenIntegration:(section:ConnectionSection)=>void;onRenewed:()=>Promise<unknown>}){
 const [active,setActive]=useState<ConnectionSection|null>(null);
 return <section className="connections-page" aria-label="Подключения">
  <header className="connections-header"><h2>Подключения</h2><p>Управляйте действующими интеграциями в одном месте. Токены и сохранённые секретные ключи не отображаются.</p></header>
  {CONNECTION_SECTIONS.map(section=><article className="connection-card" key={section}>
   <button className="connection-summary" type="button" aria-expanded={active===section} aria-controls={"connection-content-"+section} onClick={()=>setActive(active===section?null:section)}><span><b>{definitions[section].name}</b><small>{definitions[section].description}</small></span><span aria-hidden="true">{active===section?"⌃":"⌄"}</span></button>
   <div id={"connection-content-"+section} hidden={active!==section} className="connection-content">
    {active===section&&section==="ozon"&&<><OzonApiConnections/><OzonDeliveryStatus/><button className="connection-button" type="button" onClick={()=>onOpenIntegration("ozon")}>Перейти в Ozon</button></>}
    {active===section&&section==="yandex"&&<YandexConnection onOpen={()=>onOpenIntegration("yandex")}/>}
    {active===section&&section==="chz"&&<><ChestnyZnakConnectionPanel onRenewed={async()=>{await onRenewed()}}/><button type="button" className="connection-button" onClick={()=>onOpenIntegration("chz")}>Открыть Честный ЗНАК</button></>}
    {active===section&&section==="edo"&&<EdoConnection authEnabled={authEnabled} onRenewed={onRenewed} onOpen={()=>onOpenIntegration("edo")}/>}
   </div>
  </article>)}
  <small className="connections-footnote">Новые интеграции будут появляться здесь только после подключения серверного защищённого хранилища. Рабочие настройки источников сохранены.</small>
 </section>;
}
