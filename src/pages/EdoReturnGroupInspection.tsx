import {exactRecoverySignatureGroup} from './edoReturnRecoverySign.mjs';
import EdoReturnRecovery from './EdoReturnRecovery';
import {recoveryRequest} from './edoReturnRecovery.mjs';
import {incidentRequest,inspectReturnIncident,type IncidentProof} from './edoReturnIncident.mjs';
import EdoReturnGroupSigning from './EdoReturnGroupSigning';
import {exactSignaturePacket} from './edoReturnGroupSign.mjs';
import EdoReturnGroupPreparation from './EdoReturnGroupPreparation';
import {exactPrepPacket} from './edoReturnGroupPrep.mjs';
import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {groupInspectRequest,inspectReturnGroup} from './edoReturnGroupInspect.mjs';
import type {IncomingReviewMatrix} from './incomingSignature.mjs';
type Group=IncomingReviewMatrix['groups'][number];
type Result={phase:'checking'|'verified'|'unconfirmed';count?:number;checkedAt?:number;nameCaveatCount?:number;message?:string};
const when=(ms:number)=>new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(ms)+' МСК';
export default function EdoReturnGroupInspection({groups,disabled=false,allowSignature=false,signatureOnly=false}:{groups:Group[];disabled?:boolean;allowSignature?:boolean;signatureOnly?:boolean}){
 const [prepOpen,setPrepOpen]=useState(false);
 const [recoveryGroup,setRecoveryGroup]=useState<Group|null>(null);
 const [signPacket,setSignPacket]=useState<Group[]|null>(null);
 const [childSign,setChildSign]=useState<Group|null>(null);
 const signablePacket=allowSignature?exactSignaturePacket(groups):null;
 const prepPacket=exactPrepPacket(groups);
 const [results,setResults]=useState<Record<string,Result>>({}),[busy,setBusy]=useState(false);
 const [incidentProof,setIncidentProof]=useState<IncidentProof|null>(null),[incidentError,setIncidentError]=useState('');
 const generation=useRef(0),lock=useRef(false);
 const identity=JSON.stringify(groups.map(g=>[g.kind,g.batchId,g.keys.slice().sort(),g.projectionKnown,g.preparationAvailable,g.signatureAvailable,g.authorizedTitles,g.members,g.incidentKey,g.recoveryAvailable,g.recoverySignatureAvailable,g.recoveryChild,g.authorizedRecoveryTitles]));
 useEffect(()=>{generation.current++;lock.current=false;setResults({});setIncidentProof(null);setIncidentError('');setBusy(false);setPrepOpen(false);return()=>{generation.current++;lock.current=false}},[identity]);
 const eligible=groups.filter(g=>!g.signatureAvailable&&!g.incidentKey&&!g.recoveryChild&&!!groupInspectRequest(g));
 const total=eligible.reduce((n,g)=>n+g.count,0);
 async function inspect(selected:Group[]){
  if(disabled||lock.current||!selected.length||selected.some(g=>!groupInspectRequest(g)))return;
  const id=++generation.current;lock.current=true;setBusy(true);
  setResults(s=>{const x={...s};for(const g of selected)delete x[g.kind];return x});
  try{
   for(const group of selected){
    if(id!==generation.current)return;
    setResults(s=>({...s,[group.kind]:{phase:'checking'}}));
    try{
     const proof=await inspectReturnGroup(group,(endpoint:string,body:Record<string,unknown>)=>supabase.functions.invoke(endpoint,{body}));
     if(id===generation.current)setResults(s=>({...s,[group.kind]:{phase:'verified',...proof}}));
    }catch(e){if(id===generation.current)setResults(s=>({...s,[group.kind]:{phase:'unconfirmed',message:e instanceof Error?e.message:'Группа не подтверждена.'}}));}
   }
  }finally{if(id===generation.current){lock.current=false;setBusy(false)}}
 }
 async function inspectIncident(g:Group){
  if(disabled||lock.current||!incidentRequest(g))return;
  const id=++generation.current;lock.current=true;setBusy(true);setIncidentProof(null);setIncidentError('');
  try{const proof=await inspectReturnIncident(g,(endpoint,body)=>supabase.functions.invoke(endpoint,{body}));if(id===generation.current)setIncidentProof(proof)}catch(e){if(id===generation.current)setIncidentError(e instanceof Error?e.message:'Проверка не подтверждена. Повтор запрещён.')}finally{if(id===generation.current){lock.current=false;setBusy(false)}}
 }
 if(!groups.length&&!signPacket&&!recoveryGroup&&!childSign)return null;
 if(signatureOnly)return <section aria-label="Готовые возвратные УПД" style={{display:"grid",gap:6}}>
  {signablePacket&&<button type="button" className="signature-main-action" disabled={disabled||busy||!!signPacket} onClick={()=>setSignPacket(signablePacket)}>Подписать 11 проверенных возвратных УПД</button>}
  {groups.filter(g=>allowSignature&&!!exactRecoverySignatureGroup(g)).map(g=><button key={g.kind} type="button" className="signature-main-action" disabled={disabled||busy||!!childSign||!!signPacket} onClick={()=>setChildSign(g)}>Подписать 8 восстановленных УПД</button>)}
  {childSign&&<EdoReturnGroupSigning groups={[childSign]} recovery onClose={()=>setChildSign(null)}/>}
  {signPacket&&<EdoReturnGroupSigning groups={signPacket} onClose={()=>setSignPacket(null)}/>}
 </section>;

 return <section aria-label="Проверка групп возвратов" style={{display:'grid',gap:8,minWidth:0}}>
  <small>Проверка оригиналов и статусов оператора. Без явного подтверждения владельца подпись не выполняется.</small>
  {signablePacket&&<button type="button" className="signature-main-action" disabled={disabled||busy||!!signPacket||prepOpen} onClick={()=>setSignPacket(signablePacket)}>Подписать 11 проверенных возвратных УПД</button>}
  {childSign&&<EdoReturnGroupSigning groups={[childSign]} recovery onClose={()=>setChildSign(null)}/>}
  {recoveryGroup&&<EdoReturnRecovery group={recoveryGroup} onClose={()=>setRecoveryGroup(null)}/>}
  {signPacket&&<EdoReturnGroupSigning groups={signPacket} onClose={()=>setSignPacket(null)}/>}
  {eligible.length===2&&total===11&&<button type="button" className="signature-secondary-action" disabled={disabled||busy||!!signPacket} onClick={()=>void inspect(eligible)}>Проверить 11 возвратов</button>}
  {prepPacket&&<button type="button" className="signature-main-action" disabled={disabled||busy||prepOpen} onClick={()=>setPrepOpen(true)}>Подготовить 11 возвратных УПД</button>}
  {prepOpen&&prepPacket&&<EdoReturnGroupPreparation groups={groups} disabled={disabled||busy} onClose={()=>setPrepOpen(false)}/>}
  {groups.map(g=>{const r=results[g.kind];if(g.recoveryChild)return <div key={g.kind} style={{display:"grid",gap:5,border:"1px solid #b45309",borderRadius:8,padding:10}}><b>Технический пакет восстановлен · 8 возвратов</b><small>Связь с исходным остановленным пакетом подтверждена. Ранее подтверждённые документы не затрагиваются.</small>{allowSignature&&exactRecoverySignatureGroup(g)?<button type="button" className="signature-main-action" disabled={disabled||busy||!!childSign||!!signPacket||!!recoveryGroup} onClick={()=>setChildSign(g)}>Подписать 8 восстановленных УПД</button>:<small>Подпись и отправка пока выключены; требуется отдельная сверка текущего статуса.</small>}</div>;if(g.incidentKey){const member=g.members.find(m=>m.documentKey===g.incidentKey);return <div key={g.kind} style={{display:'grid',gap:6,border:'1px solid #b45309',borderRadius:8,padding:10,minWidth:0}} aria-label="Остановленный пакет возвратов">
   <b>Пакет остановлен · 8 возвратов</b>
   <small>1 документ требует сверки: № {member?.number??'—'}. Остальные 7 — без повторной отправки до проверки пакета.</small>
   <button type="button" className="signature-secondary-action" disabled={disabled||busy||!!signPacket||!incidentRequest(g)} onClick={()=>void inspectIncident(g)}>Проверить остановленный документ</button>
   {busy&&<small role="status">Проверяем пакет и статус оператора…</small>}
   {incidentProof&&<small role="status">Проверено {when(incidentProof.checkedAt)}. Ошибка до обращения к оператору; титул не подписан у оператора, события отправки нет. Оригинал совпал, квитанции ЭДО не изменились. 7 документов не начинали отправлять. Повторная подпись и отправка запрещены.</small>}
   {incidentError&&<small role="alert">{incidentError}</small>}
   {allowSignature&&recoveryRequest(g)?<><button type="button" className="signature-main-action" disabled={disabled||busy||!!signPacket||!!recoveryGroup} onClick={()=>setRecoveryGroup(g)}>Восстановить пакет 8 возвратов</button><small>Разрешено только техническое восстановление после новой проверки. Подпись и отправка выключены.</small></>:<small>Только чтение. Восстановление и повторная подпись недоступны.</small>}
  </div>;}return <div key={g.kind} style={{display:'grid',gap:4,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:4,minWidth:0}}>
   <b>{g.kind==='return_unmarked'?'Без маркировки':'Документальная сверка одежды'}: {g.count}</b>
   <small>{g.expiredUnsent?'Старые титулы просрочены, известной отправки нет.':'Актуальность титулов требует проверки.'}</small>
   {!g.signatureAvailable&&<button type="button" className="signature-secondary-action" disabled={disabled||busy||!!signPacket||!groupInspectRequest(g)} onClick={()=>void inspect([g])}>Проверить группу ({g.count})</button>}
   {!groupInspectRequest(g)&&<small>Защищённый состав группы не подтверждён.</small>}
   {r?.phase==='checking'&&<small role="status">Проверяем всю группу…</small>}
   {r?.phase==='verified'&&<small role="status">Проверено {r.count} из {g.count} на {when(r.checkedAt!)}. Оригиналы совпали, старые титулы просрочены; события отправки нет. {r.nameCaveatCount?('Расхождение ФИО в оригинале: '+r.nameCaveatCount+' · потребуется отдельное подтверждение. '):''}К подготовке и подписи не готово.</small>}
   {r?.phase==='unconfirmed'&&<small role="alert">{r.message}</small>}
   <button type="button" className="signature-secondary-action" disabled>Подготовить группу ({g.count}) · {g.signatureAvailable?'титулы уже подготовлены':prepPacket?'в общем пакете':'пока недоступно'}</button>
  </div>})}
 </section>;
}
