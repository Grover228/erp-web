import {useEffect,useRef,useState} from "react";
import {supabase} from "../supabase";
type Status={configured:boolean;verifiedAt:string|null;merchantCount:number};
const messages:Record<string,string>={
 invalid_input:"Проверьте JWT-ключ и client_id.",client_id_mismatch:"client_id не совпадает с ключом.",
 bank_access_denied:"Банк не подтвердил разрешения ключа.",bank_acquiring_not_confirmed:"Банк пока не подтвердил активную торговую точку.",
 bank_company_unconfirmed:"Банк не подтвердил компанию Стритстрим.",bank_busy:"Банк пока не ответил. Сделайте повторную проверку позднее.",
 connection_changed:"Подключение изменилось параллельно. Обновите статус.",
 bank_unavailable:"Не удалось связаться с Точка Банком.",bank_response_unconfirmed:"Ответ банка не удалось подтвердить.",
 cashbox_check_pending:"Проверка кассы ещё не подключена.",owner_required:"Подключение доступно владельцу.",storage_unavailable:"Хранилище пока не подтвердило операцию."
};
function parse(data:any):Status{
 if(data?.ok!==true||data?.paymentsEnabled!==false||data?.webhooksEnabled!==false||typeof data.configured!=="boolean"||
 !Number.isSafeInteger(data.merchantCount)||data.merchantCount<0||data.merchantCount>500||
 (data.configured?(data.merchantCount<1||typeof data.verifiedAt!=="string"||!Number.isFinite(Date.parse(data.verifiedAt))):(data.merchantCount!==0||data.verifiedAt!==null)))throw Error();
 return {configured:data.configured,verifiedAt:data.verifiedAt,merchantCount:data.merchantCount};
}
export default function TochkaAcquiringConnection(){
 const [status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[cashbox,setCashbox]=useState<{state:string;observedAt:string}|null>(null);
 const token=useRef<HTMLInputElement>(null),clientId=useRef<HTMLInputElement>(null),lock=useRef(false),mounted=useRef(true);
 async function call(body:{action:"tochka_status"}|{action:"tochka_verify_and_save";token:string;clientId:string}){
  const {data,error}=await supabase.functions.invoke("ozon-api-connections",{body,headers:{"x-erp-connection-provider":"tochka"}});
  if(error){
   let code="storage_unavailable";try{const r=await (error as any).context?.json();if(typeof r?.code==="string"&&messages[r.code])code=r.code}catch{}
   throw Error(code);
  }
  if(data?.ok!==true)throw Error(typeof data?.code==="string"&&messages[data.code]?data.code:"storage_unavailable");
  return parse(data);
 }
 async function statusCheck(){
  if(lock.current)return;lock.current=true;setBusy(true);setNotice("");
  try{const s=await call({action:"tochka_status"});if(mounted.current)setStatus(s)}catch{if(mounted.current){setStatus(null);setNotice("Подключение пока не подтверждено сервером.")}}
  finally{lock.current=false;if(mounted.current)setBusy(false)}
 }
 useEffect(()=>{mounted.current=true;void statusCheck();return()=>{mounted.current=false;if(token.current)token.current.value="";if(clientId.current)clientId.current.value=""}},[]);
 async function cashboxCheck(){
  if(lock.current||!status?.configured||status.merchantCount!==1)return;
  lock.current=true;setBusy(true);setCashbox(null);setNotice("");
  try{const r=await supabase.functions.invoke("ozon-api-connections",{body:{action:"tochka_cashbox_status"},headers:{"x-erp-connection-provider":"tochka"}});if(r.error||r.data?.ok!==true||!['reported','not_reported','unknown'].includes(r.data.cashboxState)||!Number.isFinite(Date.parse(r.data.observedAt))||r.data.fiscalReady!==false||r.data.paymentsEnabled!==false)throw Error();if(mounted.current)setCashbox({state:r.data.cashboxState,observedAt:r.data.observedAt});}
  catch{if(mounted.current)setNotice("Банк пока не подтвердил сведения о кассе.")}
  finally{lock.current=false;if(mounted.current)setBusy(false)}
 }
 async function save(e:React.FormEvent){
  e.preventDefault();if(lock.current||status===null||!token.current||!clientId.current)return;
  const value=token.current.value.trim(),id=clientId.current.value.trim();
  if(!value||!id){setNotice("Укажите JWT-ключ и client_id.");return}
  if(status.configured&&!window.confirm("Заменить сохранённый ключ Точка Банка после проверки нового?"))return;
  token.current.value="";clientId.current.value="";lock.current=true;setBusy(true);setNotice("");
  try{const s=await call({action:"tochka_verify_and_save",token:value,clientId:id});if(mounted.current){setStatus(s);setCashbox(null);setNotice("Ключ принят и торговая точка подтверждена. Оплаты на сайте ещё не включены.")}}
  catch(e){if(mounted.current)setNotice(messages[e instanceof Error?e.message:""]??"Не удалось подтвердить подключение. Обновите статус перед повтором.")}
  finally{lock.current=false;if(mounted.current)setBusy(false)}
 }
 return <div className="connection-inner">
  <h3>Точка Банк · интернет-эквайринг</h3>
  <div className="connection-status-row"><span>Ключ и торговая точка</span><span className="connection-chip" data-status={status===null?"unknown":status.configured?"yes":"no"}>{status===null?"Не подтверждено":status.configured?"Подтверждены":"Не подключены"}</span></div>
  {status?.verifiedAt&&<small>Проверка: {new Date(status.verifiedAt).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} МСК · торговых точек: {status.merchantCount}</small>}
  <p>В Точка Банке: Сервисы → Все сервисы → Интеграции и API → Создать JWT-ключ. Введите ключ и client_id из банка. Ключ после сохранения не отображается.</p>
  <form autoComplete="off" onSubmit={save} className="connection-inner">
   <label>JWT-ключ<input ref={token} type="password" name="tochka-jwt" autoComplete="new-password" autoCapitalize="off" spellCheck={false} maxLength={16384} required disabled={busy||status===null}/></label>
   <label>client_id<input ref={clientId} type="password" name="tochka-client-id" autoComplete="new-password" autoCapitalize="off" spellCheck={false} maxLength={128} required disabled={busy||status===null}/></label>
   <div className="connection-actions"><button className="connection-button primary" type="submit" disabled={busy||status===null}>{busy?"Проверяем…":"Проверить и сохранить ключ"}</button><button className="connection-button" type="button" disabled={busy} onClick={()=>void statusCheck()}>Обновить статус</button></div>
  </form>
  {status?.configured&&status.merchantCount===1&&<button className="connection-button" type="button" disabled={busy} onClick={()=>void cashboxCheck()}>Проверить кассу в банке</button>}
  {cashbox&&<small role="status">{cashbox.state==='reported'?'Банк вернул сведения о кассе.':cashbox.state==='not_reported'?'Банк не указал подключённую кассу.':'Ответ банка не подтверждает наличие кассы.'} Проверка {new Date(cashbox.observedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК. Возможность выдачи двух чеков ещё нужно подтвердить.</small>}
  <small>Проверяются только данные компании и торговых точек. Оплаты, возвраты и вебхуки ещё не включены.</small>
  {notice&&<small role="status">{notice}</small>}
 </div>;
}
