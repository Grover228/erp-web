import {useState} from 'react';
import WithdrawalBatchOwnerSigning from './WithdrawalBatchOwnerSigning';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,hex=/^[a-f0-9]{64}$/;
export default function RegistryWithdrawalQueue({rows}:{rows:any[]|null}){
 const [selected,setSelected]=useState<string|null>(null);
 if(rows===null)return <small>Статус универсального реестра не подтверждён.</small>;
 const valid=rows.every(r=>r&&uuid.test(r.batch)&&hex.test(r.manifestHash)&&['lp.distance.v1','lp.other-buyout.v1'].includes(r.policy)&&['qty','docs','totalMinor','prepared','pending','confirmed','rejected','blocked'].every(k=>Number.isSafeInteger(r[k])&&r[k]>=0)&&r.docs===r.prepared+r.pending+r.confirmed+r.rejected);
 if(!valid)return <small>Состав реестра не подтверждён.</small>;
 if(!rows.length)return null;
 return <section aria-label="Проверенные пакеты исторического вывода" style={{display:'grid',gap:8,minWidth:0}}>{rows.map(r=><div className="signature-incoming-card" key={r.batch} style={{display:'grid',gap:5,minWidth:0,overflowWrap:'anywhere'}}>
 <b>{r.policy==='lp.distance.v1'?'Дистанционная продажа':'Выкуп маркетплейсом'}</b><small>{r.docs} док. · {r.qty} кодов · {r.prepared} черновиков · {r.pending} в обработке</small>
 <button type="button" onClick={()=>setSelected(old=>old===r.batch?null:r.batch)}>{selected===r.batch?'Свернуть пакет':'Проверить готовность и открыть пакет'}</button>
 {selected===r.batch&&<WithdrawalBatchOwnerSigning key={r.batch} registryDraft={r}/>}
 </div>)}</section>;
}
