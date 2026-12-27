import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {registrationRequest,registrationResult,type RegistrationCapability,type RegistrationResult} from './modRegistration.mjs';
import {validateWithdrawalMods,type ModProof} from './historicalWithdrawalReview.mjs';
export default function ModRegistrationPanel({cap,onRegistry}:{cap:RegistrationCapability,onRegistry:(m:ModProof)=>void}){
 const [fias,setFias]=useState(cap.fiasId),[address,setAddress]=useState(cap.address),[result,setResult]=useState<RegistrationResult|null>(null),[busy,setBusy]=useState(false),[confirmed,setConfirmed]=useState(false),[message,setMessage]=useState('');
 const lock=useRef(false),attempted=useRef(false),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const matching=!!registrationRequest(cap,fias,address);
 async function run(execute=false){
  if(!matching||lock.current||execute&&(attempted.current||result?.state!=='not_registered'||!result.checkedAt||Date.now()-Date.parse(result.checkedAt)>120000||Date.now()<Date.parse(result.checkedAt)))return;
  const body=registrationRequest(cap,fias,address,execute,confirmed);if(!body)return;
  lock.current=true;setBusy(true);setMessage('');setConfirmed(false);
  if(execute)attempted.current=true;
  try{
   const r=await supabase.functions.invoke('chz-bini-black58-cohort',{body});if(r.error)throw Error();
   const value=registrationResult(r.data,cap);if(!value)throw Error();
   const registry=value.registry?validateWithdrawalMods(value.registry):null;
   if(value.state!=='pending_verification'&&!registry)throw Error();
   if(mounted.current){setResult(value);if(registry)onRegistry(registry);}
  }catch{if(mounted.current){setResult(null);setMessage(execute?'Результат регистрации не подтверждён. Не повторяйте регистрацию; проверьте список МОД.':'Список МОД не подтверждён. Проверьте подключение Честного знака.');}}
  finally{lock.current=false;if(mounted.current)setBusy(false)}
 }
 const canExecute=matching&&cap.registrationEnabled&&!attempted.current&&result?.state==='not_registered'&&confirmed&&!busy;
 const edit=(setter:(s:string)=>void,s:string)=>{setter(s);setResult(null);setConfirmed(false);setMessage('')};
 return <details style={{minWidth:0,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:6}}><summary>Регистрация собственного МОД</summary><div style={{display:'grid',gap:7,minWidth:0,marginTop:6}}><small>Лёгкая промышленность · ИП. Один точный адрес дома. Источник: {cap.addressSource==='dadata_fias_verified'?'ДаДата / ФИАС; прямой ответ ФНС не получен. Проверка при регистрации — ГИС МТ.':'официальный ГАР.'} Это не подтверждает место исторических отгрузок и не выводит коды из оборота.</small>
 <label>Адрес по ГАР<input style={{width:'100%',boxSizing:'border-box'}} value={address} disabled={busy} onChange={e=>edit(setAddress,e.target.value)}/></label>
 <label>GUID дома<input style={{width:'100%',boxSizing:'border-box'}} value={fias} disabled={busy} onChange={e=>edit(setFias,e.target.value)} autoComplete="off" spellCheck={false}/></label>
 {!matching&&<small role="alert">Адрес или GUID не совпадает с подтверждённым домом ГАР.</small>}
 <button className="signature-secondary-action" type="button" disabled={busy||!matching} onClick={()=>void run()}>Проверить адрес и существующий МОД</button>
 {result?.state==='registered'&&<small role="status">МОД найден в реестре: {result.providerAddress}. Повторная регистрация не нужна.</small>}
 {result?.state==='not_registered'&&<small role="status">Этот МОД ещё не зарегистрирован.</small>}
 {result?.state==='pending_verification'&&<small role="alert">Результат регистрации ожидает подтверждения в реестре. Не повторяйте регистрацию.</small>}
 {!cap.registrationEnabled&&<small>Регистрация пока не включена.</small>}
 {cap.registrationEnabled&&result?.state==='not_registered'&&!attempted.current&&<><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Подтверждаю, что это мой фактический адрес деятельности.</label><button className="signature-secondary-action" type="button" disabled={!canExecute} onClick={()=>void run(true)}>Зарегистрировать МОД в Честном знаке</button></>}
 {busy&&<small role="status">Проверяем реестр…</small>}
 {message&&<small role="alert">{message}</small>}
 </div></details>
}
