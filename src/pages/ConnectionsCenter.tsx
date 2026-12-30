import {useEffect,useRef,useState} from "react";
import {useUpdList} from "./OzonFboUpdPanel";
import {edoAuthorizationGate} from "./connectionsNavigation.mjs";
import {supabase} from "../supabase";
import OzonApiConnections from "./OzonApiConnections";
import VkUserOAuthConnection from "./VkUserOAuthConnection";
import VkCommunityConnection from "./VkCommunityConnection";
import TochkaAcquiringConnection from "./TochkaAcquiringConnection";
import ChestnyZnakConnectionPanel from "./ChestnyZnakConnectionPanel";
import {getCryptoProCertificates,signChallengeWithCryptoPro,type CryptoProCertificateInfo} from "../integrations/cryptoproTest";
import {CONNECTION_SECTIONS,parseAuthorizationStatus,parseOzonDeliveryFlags,parseYandexReadOnlyStatus,type ConnectionSection} from "./connectionsNavigation.mjs";
import "./connections-center.css";

const definitions={
 ozon:{name:"Ozon",description:"Seller API · Performance API · доставка"},
 yandex:{name:"Яндекс Маркет",description:"Чтение отдельно от обмена заказами и публикации остатков"},
 chz:{name:"Честный ЗНАК",description:"ГИС МТ · СУЗ · УКЭП / Рутокен"},
 edo:{name:"ЭДО Лайт",description:"Сессия электронного документооборота"},
 tochka:{name:"Точка Банк",description:"Интернет-эквайринг · сайт"},
 vk:{name:"ВКонтакте",description:"Сообщество Стритстрим · VK API"}
} as const;
async function call(action:string,body:Record<string,unknown>={}){
 const {data,error}=await supabase.functions.invoke("edo-lite-upd",{body:{action,...body}});
 if(error||!data||data.error)throw new Error("ЭДО не подтвердил запрос. Проверьте соединение.");
 return data;
}
function Status({value}:{value:boolean|null}){
 return <span className="connection-chip" data-status={value===null?"unknown":value?"yes":"no"}>{value===null?"Не подтверждено":value?"Активно":"Не активно"}</span>;
}
function Availability({value,onLabel,offLabel}:{value:boolean|null;onLabel:string;offLabel:string}){
 return <span className="connection-chip" data-status={value===null?"unknown":value?"yes":"no"}>{value===null?"Не подтверждено":value?onLabel:offLabel}</span>;
}
function OzonDeliveryStatus(){
 const [status,setStatus]=useState<{points:boolean;quote:boolean}|null>(null),[busy,setBusy]=useState(false),[problem,setProblem]=useState<string|null>(null);
 const lock=useRef(false);
 async function check(){
  if(lock.current)return;lock.current=true;setBusy(true);setProblem(null);setStatus(null);
  try{
   const r=await fetch("/api/ozon-delivery",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"status"}),cache:"no-store",signal:AbortSignal.timeout(12000)});
   const data=await r.json().catch(()=>null);
   if(!r.ok){setProblem(r.status===503&&data?.code==="delivery_pending"
    ?"Публичная доставка на сайте отключена или её прокси не настроен."
    :"Не удалось получить настройки доставки на сайте.");return;}
   setStatus(parseOzonDeliveryFlags(data));
  }catch{setProblem("Не удалось получить настройки доставки на сайте.");}finally{lock.current=false;setBusy(false)}
 }
 return <div className="connection-inner">
  <h3>Ozon Доставка · сайт</h3>
  <p>Это настройки сайта, а не проверка OAuth или ответов Ozon. Запросы карты ПВЗ и тарифа здесь не выполняются.</p>
  <div className="connection-status-row"><span>Показ пунктов выдачи</span><Availability value={status?.points??null} onLabel="Включён на сайте" offLabel="Выключен на сайте"/></div>
  <div className="connection-status-row"><span>Расчёт доставки</span><Availability value={status?.quote??null} onLabel="Включён на сайте" offLabel="Выключен на сайте"/></div>
  {status?.quote===true&&status.points===false&&<small role="status">Для публичного расчёта нужно также включить показ ПВЗ.</small>}
  <button className="connection-button" type="button" disabled={busy} onClick={()=>void check()}>{busy?"Проверяем…":"Проверить настройки сайта"}</button>
  {problem&&<small role="status">{problem}</small>}
 </div>;
}
function YandexConnection({onOpen}:{onOpen:()=>void}){
 const [status,setStatus]=useState<{sync:boolean;publish:boolean}|null>(null),[readOnly,setReadOnly]=useState<boolean|null>(null),[busy,setBusy]=useState(false),[problems,setProblems]=useState<string[]>([]);
 const seq=useRef(0);
 async function check(){
  const id=++seq.current;setBusy(true);setProblems([]);setStatus(null);setReadOnly(null);
  const [read,control]=await Promise.allSettled([
   supabase.functions.invoke("yandex-market-readonly",{body:{action:"status"}}),
   supabase.functions.invoke("yandex-badge-control",{body:{action:"status"}})
  ]);
  if(id!==seq.current)return;
  const errors:string[]=[];
  try{
   if(read.status!=="fulfilled"||read.value.error)throw Error("Не подтверждено");
   setReadOnly(parseYandexReadOnlyStatus(read.value.data));
  }catch{errors.push("Настройку чтения подтвердить не удалось.");}
  if(control.status==="fulfilled"&&!control.value.error&&control.value.data?.ok===true&&
   typeof control.value.data.state?.effectiveSync==="boolean"&&typeof control.value.data.state?.effectivePublish==="boolean"){
   setStatus({sync:control.value.data.state.effectiveSync,publish:control.value.data.state.effectivePublish});
  }else errors.push("Состояние автоматического обмена не подтверждено.");
  setProblems(errors);setBusy(false);
 }
 useEffect(()=>{void check();return()=>{seq.current++}},[]);
 return <div className="connection-inner">
  <div className="connection-status-row"><span>Доступ только на чтение</span><Availability value={readOnly} onLabel="Ключ настроен" offLabel="Ключ не настроен"/></div>
  <p>Работоспособность чтения проверяется в списке заказов Яндекс Маркета. Статус настройки не проверяет ответ Маркета.</p>
  <div className="connection-status-row"><span>Автоматический обмен заказами</span><Availability value={status?.sync??null} onLabel="Включён" offLabel="Выключен"/></div>
  <div className="connection-status-row"><span>Публикация остатков</span><Availability value={status?.publish??null} onLabel="Включена" offLabel="Выключена"/></div>
  <div className="connection-actions"><button type="button" className="connection-button" disabled={busy} onClick={()=>void check()}>{busy?"Проверяем…":"Обновить статус"}</button><button type="button" className="connection-button primary" onClick={onOpen}>Открыть Яндекс Маркет</button></div>
  {problems.map(problem=><small key={problem} role="status">{problem}</small>)}
 </div>;
}
export function EdoConnection({authEnabled,onOpen,onRenewed,compact=false,disabled=false,refreshRequest=0,onBusyChange,onStatusChange}:{authEnabled:boolean|null;onOpen?:()=>void;onRenewed:()=>Promise<unknown>;compact?:boolean;disabled?:boolean;refreshRequest?:number;onBusyChange?:(busy:boolean)=>void;onStatusChange?:(authorized:boolean|null)=>void}){
 const gateFeed=useUpdList(true,true);authEnabled=gateFeed.error?null:gateFeed.result?edoAuthorizationGate(gateFeed.result):authEnabled;
 const [status,setStatus]=useState<{authorized:boolean;expiresAt:string|null}|null>(null),[certs,setCerts]=useState<CryptoProCertificateInfo[]>([]),[thumb,setThumb]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 const lock=useRef(false),mounted=useRef(true);
 useEffect(()=>{onStatusChange?.(status?.authorized??null)},[status,onStatusChange]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 function working(value:boolean){if(mounted.current){setBusy(value);onBusyChange?.(value)}}
 async function refresh(){if(lock.current)return;lock.current=true;working(true);setNotice("");try{setStatus(parseAuthorizationStatus(await call("auth_status")))}catch{setStatus(null);setNotice("Статус авторизации ЭДО не подтверждён.")}finally{lock.current=false;working(false)}}
 useEffect(()=>{void refresh()},[refreshRequest]);
 // Exact session expiry and explicit actions remain; no focus-driven duplicate auth_status.
 useEffect(()=>{
  if(!compact||status?.authorized!==true||!status.expiresAt)return;
  const remaining=Date.parse(status.expiresAt)-Date.now();
  const timer=window.setTimeout(()=>{setStatus(null);void refresh()},Math.min(Math.max(0,remaining+100),2147483647));
  return()=>window.clearTimeout(timer);
 },[compact,status]);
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
 const unavailable=busy||disabled;
 return <div className={"connection-inner"+(compact?" connection-inner--compact":"")} aria-label={compact?"Вход в ЭДО Лайт через УКЭП":undefined}>
  {compact&&<h3>Вход в ЭДО Лайт через УКЭП</h3>}
  <div className="connection-status-row"><span>{compact?(status?.authorized===false?(status.expiresAt?"Сессия ЭДО Лайт истекла":"Нужен вход в ЭДО Лайт"):"Авторизация ЭДО Лайт"):"Сессия ЭДО Лайт"}</span><Status value={status?.authorized??null}/></div>
  {!!status?.expiresAt&&<small>Срок: {new Date(status.expiresAt).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} МСК</small>}
  <p>{compact?(status?.authorized===true?"Сессия действует. Повторный вход потребуется после истечения срока.":"Войдите через УКЭП здесь. После подтверждения история обновится."):"Вход выполняется вручную через КриптоПро и Рутокен. Права на подписание и отправку документа остаются в рабочей очереди."}</p>
  {status?.authorized!==true&&authEnabled!==true&&<small>{authEnabled===false?"Вход через ERP пока не разрешён сервером.":"Возможность входа не подтверждена сервером."}</small>}
  <div className="connection-actions">
   {canAuthorize&&<button type="button" className={"connection-button"+(compact?" primary":"")} disabled={unavailable} onClick={()=>void findCertificate()}>{compact?"Войти через УКЭП":"Найти сертификат УКЭП"}</button>}
   <button type="button" className="connection-button" disabled={unavailable} onClick={()=>void refresh()}>{busy?"Проверяем…":"Обновить статус"}</button>
  </div>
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
    {active===section&&section==="tochka"&&<TochkaAcquiringConnection/>}
    {active===section&&section==="vk"&&<><VkCommunityConnection/><VkUserOAuthConnection/></>}
    {active===section&&section==="edo"&&<EdoConnection authEnabled={authEnabled} onRenewed={onRenewed} onOpen={()=>onOpenIntegration("edo")}/>}
   </div>
  </article>)}
  <small className="connections-footnote">Новые интеграции будут появляться здесь только после подключения серверного защищённого хранилища. Рабочие настройки источников сохранены.</small>
 </section>;
}
