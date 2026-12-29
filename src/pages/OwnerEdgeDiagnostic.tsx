import {useRef,useState} from 'react';
import {supabase} from '../supabase';
import {runOwnerDiagnostic,type OwnerEdgeDiagnosticResult} from './ownerEdgeDiagnostic.mjs';
export default function OwnerEdgeDiagnostic({kind,enabled}:{kind:'ozon'|'chz';enabled:boolean}){
 const lock=useRef(false),[busy,setBusy]=useState(false),[result,setResult]=useState<OwnerEdgeDiagnosticResult|null>(null),[failed,setFailed]=useState(false);
 if(!enabled)return null;
 async function run(){if(!enabled||lock.current)return;lock.current=true;setBusy(true);setResult(null);setFailed(false);try{setResult(await runOwnerDiagnostic(supabase,kind,enabled))}catch{setFailed(true)}finally{lock.current=false;setBusy(false)}}
 return <details style={{padding:12,marginTop:10,border:'1px solid #94a3b8',borderRadius:10}}><summary style={{cursor:'pointer',fontWeight:700}}>Техническая сверка (только владелец)</summary>
 <p>{kind==='ozon'?'Чтение диагностического списка акций. Цены, товары и участие в акциях не изменяются.':'Демонстрационный контур ЧЗ: получить запрос без подписи и без входа в реальный кабинет. Данные запроса не показываются и не сохраняются.'}</p>
 <button type="button" disabled={busy} onClick={()=>void run()}>{busy?'Проверяю…':kind==='ozon'?'Проверить диагностический маршрут Ozon':'Проверить запрос демонстрационного ЧЗ'}</button>
 <div role="status" aria-live="polite">{failed?'Не удалось подтвердить диагностический маршрут.':result?.kind==='ozon'?<>Диагностический маршрут подтверждён. Акций: {result.actions}; волн: {result.waves}; позиций: {result.positions}.</>:result?.kind==='chz'?'Запрос демонстрационного ЧЗ получен. Подпись и вход не выполнялись.':null}</div></details>;
}
