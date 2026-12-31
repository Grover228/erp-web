import HistoricalReadonlyChecks from './HistoricalReadonlyChecks';
import {validateSigningStatus,confirmedBlackPackage} from './withdrawalOwnerSigning.mjs';
import GreyWithdrawalPreview from './GreyWithdrawalPreview';
import GroupedWithdrawalPreview from './GroupedWithdrawalPreview';
import {useEffect,useRef,useState} from 'react';
import {supabase} from '../supabase';
import {validateWithdrawalMods,validateWithdrawalEconomics,prefixFeasibility,type ModProof,type EconomicsProof} from './historicalWithdrawalReview.mjs';
import {previewReview,type ReviewProjection} from './historicalWithdrawalSubset.mjs';
import {adultWithdrawalCapabilities,validateSizedWithdrawalCohort,validateAdultWithdrawalEconomics,WITHDRAWAL_SCOPES,EXCEPTION_LABELS,proofFresh,dateProofProjection,type AdultSize,type SizedCohort,type AdultEconomics,type EconomicSize,type GroupSummary} from './adultHistoricalWithdrawalReview.mjs';
import {aggregationSampleCapabilities,validateAggregationSample,SAMPLE_SCOPES,EVENT_LABELS,type AggregationSample} from './historicalAggregationSample.mjs';
const endpoint='chz-bini-black58-cohort';
const money=(n:number)=>(n/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₽';
const when=(at:string)=>new Date(at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
const cardStyle={display:'grid',gap:6,minWidth:0,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:7};
function ProofView({cohort,now}:{cohort:SizedCohort;now:number}){
 return <div role="status" style={{display:'grid',gap:3}}><b>{cohort.complete?'Точная историческая выборка подтверждена':'Частичная историческая выборка'}: {cohort.confirmed} из {cohort.expected}</b><small> · {when(cohort.checkedAt)}. Не является привязкой конкретного КИЗ к продаже.</small>{cohort.complete&&!proofFresh(cohort,now)&&<small>Для новой проверки обновите результат. Отображённые данные относятся к указанному времени.</small>}{cohort.eligibilityByDay&&<details><summary>Даты доступности кодов и контрольный отпечаток</summary>{cohort.cohortDigest&&<small style={{display:'block',overflowWrap:'anywhere'}}>Отпечаток состава: {cohort.cohortDigest}</small>}{cohort.eligibilityByDay.map(d=><small key={d.date} style={{display:'block'}}>{d.date}: {d.count} шт.</small>)}</details>}</div>;
}
function Groups({title,group}:{title:string;group:GroupSummary}){
 return <div style={{display:'grid',gap:3}}><b>{title}: {group.quantity} шт. · {group.groupCount} групп · {money(group.totalMinor)}</b>{group.groupCount>0&&<details><summary>Даты отгрузки, отчёты и суммы</summary>{group.groups.map(g=><small key={g.date+'|'+g.reportDate} style={{display:'block',overflowWrap:'anywhere'}}>{g.date} · отчёт {g.reportDate} · {g.quantity} шт. · {money(g.totalMinor)}</small>)}</details>}</div>;
}
function AdultEconomicView({schedule,cohort,now}:{schedule:EconomicSize;cohort:SizedCohort|null;now:number}){
 const dateProof=dateProofProjection(schedule,cohort,now);
 return <div style={{display:'grid',gap:7}}><small>Экономическая проверка, не документы на подпись.</small><Groups title="Основной массив" group={schedule.main}/><Groups title="Отдельно: ожидают подтверждения хронологии" group={schedule.conditional}/>{dateProof&&<small>По свежим датам ГИС МТ вся историческая выборка доступна с {dateProof.latestEligibilityDate}. После этой даты в основном массиве {dateProof.mainAfterLast} шт., в условном {dateProof.conditionalAfterLast} шт.{dateProof.mainNotAfterLast>0?' Часть основного массива требует дополнительной сверки дат.':''} Это не распределение КИЗ по продажам.</small>}{schedule.exceptions.length>0&&<details><summary>Отдельные исключения и движения</summary>{schedule.exceptions.map(e=><small key={e.category} style={{display:'block'}}>{EXCEPTION_LABELS[e.category]}: {e.quantity} шт.{e.totalMinor!==null?' · '+money(e.totalMinor):''}</small>)}<small>Категории могут пересекаться; не складывать с основным массивом без сверки.</small></details>}</div>;
}

function AggregationSampleView({result}:{result:AggregationSample}){
 return <div role="status" style={{display:'grid',gap:3}}><b>История упаковки: проверено {result.confirmedSamples} КИЗ; события у {result.codesWithHistory}</b><small>Только выборочная проверка · {when(result.checkedAt)}. {result.hasHistoricalAggregation?'В выборке найдены родительские упаковки: '+result.distinctParents+'.':'Родительские упаковки в выборке не подтверждены.'} Результат нельзя переносить на всю партию.</small><details><summary>Даты и виды событий выборки</summary>{result.sourceDateBuckets.map(b=><small key={b.date} style={{display:'block'}}>Доступность КИЗ {b.date}: {b.count} шт.</small>)}{result.events.map(e=><small key={e.operationType+'|'+e.dateBucket} style={{display:'block'}}>{EVENT_LABELS[e.operationType]} · {e.dateBucket==='unknown'?'Дата не указана':e.dateBucket} · {e.count} событий</small>)}{result.parentDigest&&<small style={{display:'block',overflowWrap:'anywhere'}}>Контрольный отпечаток упаковок: {result.parentDigest}</small>}</details><small>Не доказывает принадлежность отдельного кода продаже, состав поставки или МОД. Не для подписи.</small></div>;
}

export default function HistoricalWithdrawalReview(){
 const [blackDone,setBlackDone]=useState(false);
 const [enabled,setEnabled]=useState(false),[adultSizes,setAdultSizes]=useState<AdultSize[]>([]),[busy,setBusy]=useState<AdultSize|null>(null),[stage,setStage]=useState(''),[failures,setFailures]=useState<Partial<Record<AdultSize,string>>>({}),[mods,setMods]=useState<ModProof|null>(null),[cohorts,setCohorts]=useState<Partial<Record<AdultSize,SizedCohort>>>({});
 const [adultEconomics,setAdultEconomics]=useState<AdultEconomics|null>(null);
 const [sampleSizes,setSampleSizes]=useState<AdultSize[]>([]),[sampleBusy,setSampleBusy]=useState<AdultSize|null>(null),[sampleFailures,setSampleFailures]=useState<Partial<Record<AdultSize,string>>>({}),[samples,setSamples]=useState<Partial<Record<AdultSize,AggregationSample>>>({});
 const cohort=cohorts[58]??null;
 const [economics,setEconomics]=useState<EconomicsProof|null>(null);
 const [subset,setSubset]=useState<unknown>(null),[clock,setClock]=useState(Date.now());
 useEffect(()=>{if(!Object.keys(cohorts).length)return;setClock(Date.now());const t=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(t)},[cohorts]);
 const lock=useRef(false),mounted=useRef(false);
 useEffect(()=>{
  let active=true;mounted.current=true;
  supabase.functions.invoke(endpoint,{body:{action:'capability'}}).then(async({data,error})=>{
   if(!active)return;const allowed=!error&&data?.readOnly===true&&data?.withdrawalReviewReadOnly===true;setEnabled(allowed);if(!allowed)return;
   const signing=await supabase.functions.invoke(endpoint,{body:{action:"withdrawal_sign_status"}});
   if(active&&!signing.error){try{setBlackDone(confirmedBlackPackage(await validateSigningStatus(signing.data)))}catch{}}
   const cap=adultWithdrawalCapabilities(data);setAdultSizes(cap.sizes);setSampleSizes(aggregationSampleCapabilities(data));
   const legacy=async()=>{const r=await supabase.functions.invoke(endpoint,{body:{action:'withdrawal_economic_summary'}});if(active&&!r.error){setEconomics(validateWithdrawalEconomics(r.data));setSubset(r.data?.subset??null)}};
   const adult=async()=>{if(!cap.economics)return;const r=await supabase.functions.invoke(endpoint,{body:{action:'withdrawal_adult_economic_review'}});if(active&&!r.error)setAdultEconomics(validateAdultWithdrawalEconomics(r.data))};
   await Promise.allSettled([legacy(),adult()]);
  }).catch(()=>{});
  return()=>{active=false;mounted.current=false};
 },[]);
 async function verify(size:AdultSize){
  if(!enabled||(size!==58&&!adultSizes.includes(size))||lock.current)return;
  lock.current=true;setBusy(size);setFailures(old=>({...old,[size]:''}));setCohorts(old=>{const next={...old};delete next[size];return next});
  const errors:string[]=[];
  try{
   // Retain existing 58+MOD workflow; separate size checks don't duplicate the MOD request.
   if(size===58){setMods(null);try{setStage('Получаем зарегистрированные места деятельности');const a=await supabase.functions.invoke(endpoint,{body:{action:'withdrawal_mods_readonly'}});if(a.error)throw Error('Список мест деятельности не подтверждён. Проверьте подключение Честного знака.');const m=validateWithdrawalMods(a.data);if(!m)throw Error('Ответ МОД не прошёл проверку.');if(mounted.current)setMods(m)}catch(e){errors.push(e instanceof Error?e.message:'МОД не подтверждены.');}}
   if(!mounted.current)return;
   try{setStage('Сверяем исторические КИЗ размера '+size+' по датам');const b=await supabase.functions.invoke(endpoint,{body:{action:WITHDRAWAL_SCOPES[size].action}});if(b.error)throw Error('Историческая выборка пока не подтверждена.');const c=validateSizedWithdrawalCohort(b.data,size);if(!c)throw Error('Ответ по КИЗ не прошёл проверку.');if(mounted.current)setCohorts(old=>({...old,[size]:c}))}catch(e){errors.push(e instanceof Error?e.message:'КИЗ не подтверждены.');}
  }finally{lock.current=false;if(mounted.current){setFailures(old=>({...old,[size]:errors.join(' ')}));setBusy(null);setStage('')}}
 }
 async function verifySample(size:AdultSize){
  if(!enabled||!sampleSizes.includes(size)||lock.current)return;
  lock.current=true;setSampleBusy(size);setSampleFailures(old=>({...old,[size]:''}));setSamples(old=>{const next={...old};delete next[size];return next});
  let message='';
  try{const r=await supabase.functions.invoke(endpoint,{body:{action:SAMPLE_SCOPES[size].action}});if(r.error)throw Error('История упаковки по выборке пока не подтверждена.');const result=validateAggregationSample(r.data,size);if(!result)throw Error('Ответ истории упаковки не прошёл проверку.');if(mounted.current)setSamples(old=>({...old,[size]:result}));}
  catch(e){message=e instanceof Error?e.message:'История упаковки не подтверждена.';}
  finally{lock.current=false;if(mounted.current){setSampleFailures(old=>({...old,[size]:message}));setSampleBusy(null)}}
 }
 function samplePanel(size:AdultSize){if(!sampleSizes.includes(size))return null;return <div style={{display:'grid',gap:3}}><button type="button" className="signature-secondary-action" disabled={busy!==null||sampleBusy!==null} onClick={()=>void verifySample(size)}>Проверить историю упаковки {size} (выборка)</button>{sampleBusy===size&&<small role="status">Проверяем историю упаковки размера {size} по ограниченной выборке…</small>}{sampleFailures[size]&&<small role="alert">{sampleFailures[size]} Данные не изменены.</small>}{samples[size]&&<AggregationSampleView result={samples[size]!}/>}</div>}
 const chronology=economics&&cohort?.complete?prefixFeasibility({groups:economics.documentedByDate.map(d=>({actionDate:d.date,quantity:d.count})),pendingQuantity:economics.pendingQuantity,expectedWhole:economics.wholeQuantity},cohort,economics.provisionalByDate):null;
 const project:ReviewProjection|null=previewReview({economics,subset,cohort,now:clock});
 if(!enabled)return null;
 const onStatus=(s:any)=>{setBlackDone(confirmedBlackPackage(s))};
 if(blackDone)return <section aria-label="Исторический вывод из оборота" style={{display:'grid',gap:7,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:8,minWidth:0}}>
  <b>Исторический вывод из оборота</b><details><summary>Завершено: чёрные бини · 2143 шт. · 108 документов</summary><GroupedWithdrawalPreview completed onStatus={onStatus}/></details><HistoricalReadonlyChecks/><GreyWithdrawalPreview/>
 </section>;
 return <section aria-label="Исторический вывод из оборота" style={{display:'grid',gap:7,borderTop:'1px solid var(--border,#dbe2ea)',paddingTop:8,minWidth:0}}><b>Исторический вывод из оборота · дистанционная продажа</b>{adultSizes.length>0&&<small>Чёрные бини 54, 56 и 58. Каждый размер проверяется отдельно; место отгрузки и связь с продажей подтверждаются отдельно.</small>}<section aria-label="Исторический вывод · размер 58" style={cardStyle}><b>Размер 58</b>{economics?<div style={{display:'grid',gap:3}}><b>Сверено по первичным отчётам: {economics.quantity} шт. · {economics.groups} групп · {money(economics.totalMinor)}</b><small>Ещё {economics.pendingQuantity} шт. · {money(economics.provisionalTotalMinor)} — предварительные начисления, закрывающий отчёт ожидается.</small><small>Общий предварительный объём: {economics.wholeQuantity} шт. · {money(economics.wholeTotalMinor)}. Владелец подтвердил продажу всей исторической партии; индивидуальная привязка КИЗ неизвестна. {economics.oneReturnInTransit?'Один возврат в пути требует отдельной сверки.':''}</small></div>:<small>Защищённая экономическая сводка пока не подтверждена.</small>}<small>Экономические основания, исторические КИЗ и место отгрузки должны быть подтверждены отдельно. Эта проверка ничего не списывает и не подписывает.</small><button type="button" className="signature-secondary-action" disabled={busy!==null||sampleBusy!==null} onClick={()=>void verify(58)}>Проверить исторические КИЗ и МОД</button>{busy===58&&<small role="status">{stage}…</small>}{failures[58]&&<small role="alert">{failures[58]} Данные не изменены.</small>}
 {mods&&<div><b>Зарегистрированные МОД: {mods.count}</b><small> · {when(mods.checkedAt)}. Не доказано место исторических отгрузок.</small>{mods.mods.length>0&&<details><summary>Места деятельности</summary>{mods.mods.map(m=><p key={m.fiasId} style={{overflowWrap:'anywhere',margin:'5px 0'}}>{m.address}</p>)}</details>}</div>}
 {cohort&&<ProofView cohort={cohort} now={clock}/>}
 {chronology&&<div role="status"><b>{chronology.feasible?"Хронология количества кодов и отгрузок совместима":chronology.issues.length?"Хронология не подтверждена: есть ранние отгрузки без достаточного числа кодов":"Объём кодов и отгрузок не совпал"}</b>{chronology.issues.length>0&&<small>Первая дата расхождения: {chronology.issues[0].date} · не хватает {chronology.issues[0].shortfall} шт.</small>}<small>С учётом {chronology.provisional} предварительных продаж; это не назначение КИЗ по конкретным продажам.</small></div>}
 {project&&<><b>Проект экономической сверки: {project.quantity} шт. · {project.groupCount} групп · {money(project.totalMinor)}</b><small>Только суммы по группам. Отдельные КИЗ и цены не сопоставлены. {project.unassignedCount} шт. отдельно: {project.early} до доступности кодов, {project.sameDay} в тот же день, {project.pending} без закрытого отчёта.</small><small>Отменённый возврат в пути: КИЗ неизвестен. Место исторической отгрузки FBO не подтверждено. Подпись и отправка недоступны.</small><details><summary>Экономические группы проекта</summary>{project.groups.map(g=><small key={g.groupRef} style={{display:'block'}}>{g.date} · {g.quantity} шт. · {money(g.totalMinor)}</small>)}</details></>}
 {adultEconomics&&<AdultEconomicView schedule={adultEconomics.sizes[58]} cohort={cohort} now={clock}/>}
 {samplePanel(58)}
 </section>
 {adultSizes.map(size=><section key={size} aria-label={'Исторический вывод · размер '+size} style={cardStyle}><b>Размер {size}</b><button type="button" className="signature-secondary-action" disabled={busy!==null||sampleBusy!==null} onClick={()=>void verify(size)}>Проверить исторические КИЗ {size} по датам</button>{busy===size&&<small role="status">{stage}…</small>}{failures[size]&&<small role="alert">{failures[size]} Данные не изменены.</small>}{cohorts[size]&&<ProofView cohort={cohorts[size]!} now={clock}/>} {adultEconomics&&<AdultEconomicView schedule={adultEconomics.sizes[size]} cohort={cohorts[size]??null} now={clock}/>} {samplePanel(size)}</section>)}
 {adultSizes.length>0&&!adultEconomics&&<small role="status">Общая экономическая сводка по трём размерам пока недоступна. Проверка КИЗ по датам работает отдельно.</small>}
 <GroupedWithdrawalPreview disabled={busy!==null||sampleBusy!==null} onStatus={onStatus}/>
 <GreyWithdrawalPreview disabled={busy!==null||sampleBusy!==null}/>
 <small>Состояние черновиков показано выше. Подпись и отправка требуют отдельного подтверждения.</small></section>;
}
