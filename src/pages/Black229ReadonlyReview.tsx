import {useRef,useState} from 'react';
import {supabase} from '../supabase';
import {runBlack229Readonly} from './black229Readonly.mjs';
export default function Black229ReadonlyReview({disabled=false,onBusyChange}:{disabled?:boolean;onBusyChange?:(busy:boolean)=>void}={}){
 const lock=useRef(false),[busy,setBusy]=useState(false),[stage,setStage]=useState(''),[error,setError]=useState(''),[rows,setRows]=useState<any[]>([]);
 async function check(){if(disabled||lock.current)return;lock.current=true;setBusy(true);onBusyChange?.(true);setRows([]);setError('');
  try{await runBlack229Readonly(async(action:string)=>{const {data,error}=await supabase.functions.invoke('chz-bini-black58-cohort',{body:{action}});if(error)throw Error('Свежая сверка ГИС не подтверждена. Проверка остановлена.');return data},{onStage:setStage,onResult:(r:any)=>setRows(x=>[...x,r])})}
  catch(e){setError(e instanceof Error?e.message:'Свежая сверка ГИС не подтверждена.')}
  finally{lock.current=false;setBusy(false);setStage('');onBusyChange?.(false)}
 }
 const count=rows.reduce((n,r)=>n+r.residual,0);
 return <section aria-label="Остаток 229 исторических чёрных шапок" style={{display:'grid',gap:6,minWidth:0,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:8}}>
  <b>Остаток старых чёрных бини · 229 шт.</b>
  <small>79 / 73 / 77. Отдельная ручная сверка с ГИС МТ и закрытым пакетом 2143 кодов. 53 поздних выкупа и 5 списаний подтверждены по первичке; связь конкретной единицы с документом пока не установлена.</small>
  <button type="button" className="signature-secondary-action" disabled={busy||disabled} onClick={()=>void check()}>Сверить остаток 229 в ГИС</button>
  {busy&&<small role="status">Проверяем размер {stage}… До двух минут на размер. Не повторяйте запрос.</small>}
  {error&&<small role="alert">{error}</small>}
  {rows.length>0&&<div role="status"><b>Подтверждён актуальный состав: {count} из 229</b>{rows.map(r=><div key={r.size} style={{display:'grid',gap:2}}><small>Размер {r.size} · остаток {r.residual} · ранее выведено {r.closed} · выкупы {r.buyoutQuantity} · хронология выкупов {r.chronologySufficient?'достаточна по количеству':'не подтверждена по количеству'}</small>{r.events.map((e:any,i:number)=><small key={i}>{e.kind==='LOSS'?'Утрата':'Утилизация'} · {e.count} шт. · {e.eventDate} · кодов, доступных до предельной даты: {e.chronologicalCapacity}</small>)}</div>)}
  <small>Сверка не назначает конкретные коды событиям и не выполняет вывод из оборота.</small></div>}
 </section>
}
