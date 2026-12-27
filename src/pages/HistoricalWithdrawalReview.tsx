import ModRegistrationPanel from "./ModRegistrationPanel";
import {registrationCapability,type RegistrationCapability} from "./modRegistration.mjs";
import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {validateWithdrawalMods,validateWithdrawalCohort,validateWithdrawalEconomics,prefixFeasibility,type ModProof,type CohortProof,type EconomicsProof} from './historicalWithdrawalReview.mjs';
const endpoint='chz-bini-black58-cohort';
const money=(n:number)=>(n/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
const when=(at:string)=>new Date(at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
export default function HistoricalWithdrawalReview(){
 const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false),[stage,setStage]=useState(''),[failure,setFailure]=useState(''),[mods,setMods]=useState<ModProof|null>(null),[cohort,setCohort]=useState<CohortProof|null>(null);
 const [registration,setRegistration]=useState<RegistrationCapability|null>(null);
 const [economics,setEconomics]=useState<EconomicsProof|null>(null);
 const lock=useRef(false),mounted=useRef(false);
 useEffect(()=>{mounted.current=true;supabase.functions.invoke(endpoint,{body:{action:'capability'}}).then(async({data,error})=>{if(!mounted.current)return;const allowed=!error&&data?.readOnly===true&&data?.withdrawalReviewReadOnly===true;setEnabled(allowed);if(!allowed)return;setRegistration(registrationCapability(data?.modRegistration));const r=await supabase.functions.invoke(endpoint,{body:{action:'withdrawal_economic_summary'}});if(mounted.current&&!r.error)setEconomics(validateWithdrawalEconomics(r.data))}).catch(()=>{});return()=>{mounted.current=false}},[]);
 async function verify(){
  if(!enabled||lock.current)return;lock.current=true;setBusy(true);setFailure('');setMods(null);setCohort(null);
  const errors:string[]=[];
  try{
   try{setStage('Получаем зарегистрированные места деятельности');const a=await supabase.functions.invoke(endpoint,{body:{action:'withdrawal_mods_readonly'}});if(a.error)throw Error('Список мест деятельности не подтверждён. Проверьте подключение Честного знака.');const m=validateWithdrawalMods(a.data);if(!m)throw Error('Ответ МОД не прошёл проверку.');if(mounted.current)setMods(m)}catch(e){errors.push(e instanceof Error?e.message:'МОД не подтверждены.');}
   if(!mounted.current)return;
   try{setStage('Сверяем точную историческую выборку ГИС МТ');const b=await supabase.functions.invoke(endpoint,{body:{action:'withdrawal_cohort_readonly'}});if(b.error)throw Error('Историческая выборка пока не подтверждена.');const c=validateWithdrawalCohort(b.data);if(!c)throw Error('Ответ по КИЗ не прошёл проверку.');if(mounted.current)setCohort(c)}catch(e){errors.push(e instanceof Error?e.message:'КИЗ не подтверждены.');}
  }finally{lock.current=false;if(mounted.current){setFailure(errors.join(' '));setBusy(false);setStage('')}}
 }
 const chronology=economics&&cohort?.complete?prefixFeasibility({groups:economics.documentedByDate.map(d=>({actionDate:d.date,quantity:d.count})),pendingQuantity:economics.pendingQuantity,expectedWhole:economics.wholeQuantity},cohort,economics.provisionalByDate):null;
 if(!enabled)return null;
 return <section aria-label="Исторический вывод из оборота" style={{display:'grid',gap:7,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:8,minWidth:0}}><b>Исторический вывод из оборота · дистанционная продажа</b>{economics?<div style={{display:'grid',gap:3}}><b>Сверено по первичным отчётам: {economics.quantity} шт. · {economics.groups} групп · {money(economics.totalMinor)}</b><small>Ещё {economics.pendingQuantity} шт. · {money(economics.provisionalTotalMinor)} — предварительные начисления, закрывающий отчёт ожидается.</small><small>Общий предварительный объём: {economics.wholeQuantity} шт. · {money(economics.wholeTotalMinor)}. Владелец подтвердил продажу всей исторической партии; индивидуальная привязка КИЗ неизвестна. {economics.oneReturnInTransit?'Один возврат в пути требует отдельной сверки.':''}</small></div>:<small>Защищённая экономическая сводка пока не подтверждена.</small>}<small>Экономические основания, исторические КИЗ и место отгрузки должны быть подтверждены отдельно. Эта проверка ничего не списывает и не подписывает.</small><button type="button" className="signature-secondary-action" disabled={busy} onClick={()=>void verify()}>Проверить исторические КИЗ и МОД</button>{busy&&<small role="status">{stage}…</small>}{failure&&<small role="alert">{failure} Данные не изменены.</small>}
 {mods&&<div><b>Зарегистрированные МОД: {mods.count}</b><small> · {when(mods.checkedAt)}. Не доказано место исторических отгрузок.</small>{mods.mods.length>0&&<details><summary>Места деятельности</summary>{mods.mods.map(m=><p key={m.fiasId} style={{overflowWrap:'anywhere',margin:'5px 0'}}>{m.address}</p>)}</details>}</div>}
 {registration&&<ModRegistrationPanel key={registration.fiasId} cap={registration} onRegistry={setMods}/>}
 {cohort&&<div role="status"><b>{cohort.complete?'Точная историческая выборка подтверждена':'Частичная историческая выборка'}: {cohort.confirmed} из {cohort.expected}</b><small> · {when(cohort.checkedAt)}. Не является привязкой конкретного КИЗ к продаже.</small>{cohort.eligibilityByDay&&<details><summary>Даты доступности кодов и контрольный отпечаток</summary>{cohort.cohortDigest&&<small style={{display:"block",overflowWrap:"anywhere"}}>Отпечаток состава: {cohort.cohortDigest}</small>}{cohort.eligibilityByDay.map(d=><small key={d.date} style={{display:'block'}}>{d.date}: {d.count} шт.</small>)}</details>}</div>}
 {chronology&&<div role="status"><b>{chronology.feasible?"Хронология количества кодов и отгрузок совместима":chronology.issues.length?"Хронология не подтверждена: есть ранние отгрузки без достаточного числа кодов":"Объём кодов и отгрузок не совпал"}</b>{chronology.issues.length>0&&<small>Первая дата расхождения: {chronology.issues[0].date} · не хватает {chronology.issues[0].shortfall} шт.</small>}<small>С учётом {chronology.provisional} предварительных продаж; это не назначение КИЗ по конкретным продажам.</small></div>}
 <small>Черновики юридических документов не созданы. Подпись/отправка недоступны до полного подтверждения первичных документов, состава и фактического МОД.</small></section>;
}
