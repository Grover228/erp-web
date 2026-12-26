import {useEffect,useState} from "react";
import {supabase} from "../supabase";
import {fixedContributionPlan} from "../../supabase/functions/_shared/taxFundCore.mjs";
import {moscowToday} from "../../supabase/functions/_shared/usnTaxCore.mjs";
const money=(n:number|null|undefined)=>Number.isSafeInteger(n)?new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB"}).format(Number(n)/100):"—";
type Cycle={date:string;fixed:number;usn:number|null;usnState:string;combined:number|null};
type Fund={state:string;reserve:number|null;available:number|null;liquid?:number;shortage?:number;cashThrough?:string;ensThrough?:string;fullObligation?:number;remainingObligation?:number;owed?:Record<string,number>;paid?:Record<string,number>;reserveBy?:Record<string,number>;reservedFixedTarget?:number;unallocatedDeposit?:number;excess?:Record<string,number>;cycles?:Cycle[];annualFinal?:{amount:number;date:string;reduction:number}|null};
const fmt=(d:string)=>d.split("-").reverse().join(".");
const guide=[
 "1. Подтвердите переход на УСН 6% с 01.01.2027 в ФНС. До подтверждения фонд не работает.",
 "2. Проверьте данные Ozon, кассовый реестр и возвраты. Выплаты Ozon не прибавляйте к выручке; прямые доходы сверяйте по банковским записям ERP и документам. Банк остаётся ручным.",
 "3. Сверьте ЕНС: зачтённые налог и взносы отдельно от незачтённых перечислений. При отсутствии свежих сведений резерв и доступные деньги не считаются подтверждёнными.",
 "4. Сформируйте Excel за период и проверьте суммы. Уведомление КНД 1110355, годовую декларацию и платежи оформляйте в личном кабинете ФНС; результат проверяйте по квитанции.",
 "5. При недоступности данных Ozon обновите просроченный ключ в существующей вкладке «Добавить / обновить ключ Озона»; отсутствие начислений не равно нулевому доходу."
];
export default function TaxFundPanel({sourceStatus,registerStatus}:{sourceStatus?:string;registerStatus?:string}){
 const [fund,setFund]=useState<Fund|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const started=moscowToday()>="2027-01-01";
 async function refresh(){if(!started||busy)return;setBusy(true);setError("");setFund(null);
  try{const {data,error}=await supabase.functions.invoke("finance-tax-fund-preview",{body:{}});
   if(error||!data||!["inactive","awaiting_evidence","current","stale","scope_review"].includes(data.state))throw Error("unavailable");
   setFund(data);
  }catch{setError("Подтверждённый резерв пока недоступен. Остатки счетов не меняются.");}
  finally{setBusy(false);}
 }
 useEffect(()=>{if(started)void refresh()},[started]);
 const state=!started?"inactive":fund?.state;
 const labels:Record<string,string>={inactive:"Не активирован: требуется подтверждение УСН с 01.01.2027.",awaiting_evidence:"Режим подтверждён, ждём сверку поступлений, возвратов и зачётов ЕНС.",stale:"Последняя подтверждённая сверка устарела. Доступные средства не рассчитаны.",current:"Виртуальный резерв по подтверждённым данным.",scope_review:"Достигнут предел применимости расчёта без НДС. Резерв и свободные средства требуют новой проверки."};
 return <section className="tax-card" aria-label="Налоговый фонд">
  <h3>Налоговый фонд · 2027</h3><p>Отдельный расчётный резерв. Денег между счетами не переводит.</p>
  <p role="status">{error||labels[state||""]||(busy?"Получаем данные…":"Резерв пока не подтверждён.")}</p>
  <div className="tax-grid"><article><small>Накоплено в резерве (виртуально)</small><b>{money(fund?.reserve)}</b></article><article><small>Средства бизнес-счетов по данным ERP</small><b>{money(fund?.liquid)}</b></article><article><small>Доступно после резерва</small><b>{money(fund?.available)}</b></article><article><small>Расчётная обязанность за год</small><b>{money(fund?.fullObligation)}</b></article><article><small>Осталось по расчёту</small><b>{money(fund?.remainingObligation)}</b></article><article><small>Зачтено в обязательства по ЕНС</small><b>{fund?.paid?money(Object.values(fund.paid).reduce((a,b)=>a+b,0)):"—"}</b></article></div>
  {fund?.shortage!==undefined&&fund.shortage>0&&<p role="alert">Недостаточно доступных средств: {money(fund.shortage)}</p>}
  {fund?.cashThrough&&<p>Доход проверен по {fmt(fund.cashThrough)}, ЕНС — по {fmt(fund.ensThrough||fund.cashThrough)}.</p>}
  {fund?.reserveBy&&<p>УСН: {money(fund.reserveBy.usn)} · фиксированные взносы: {money(fund.reserveBy.fixed)} · дополнительный 1%: {money(fund.reserveBy.additional)}. Незачтённый ЕНП не вычитается из резерва: {money(fund.unallocatedDeposit)}.</p>}
  <h4>Рекомендуемый график платежей</h4>
  <div className="tax-calendar">{fixedContributionPlan().map((r,i)=>{const c=fund?.cycles?.[i];return <div key={r.date}><time>{fmt(r.date)}</time><div>Взносы: {money(r.amount)}{i<3&&<small>УСН: {money(c?.usn)}{c?.usnState==="provisional"?" · предварительно":""}</small>}{c?.combined!==null&&c?.combined!==undefined&&<small>По расчёту всего: {money(c.combined)}</small>}</div></div>})}</div>
  {fund?.annualFinal&&<p>Окончательный расчёт УСН на {fmt(fund.annualFinal.date)}: {money(fund.annualFinal.amount)}; уменьшение: {money(fund.annualFinal.reduction)}.</p>}
  <p>Рекомендуемые даты совмещены с апрельским, июльским, октябрьским и декабрьским циклом. Официальный срок фиксированных взносов — 28.12.2027. Авансы УСН — 28.04, 28.07, 28.10; итог за год — 28.04.2028. Дополнительный 1% — отдельно, срок 01.07.2028 с переносом, рабочий календарь уточняется.</p>
  <div className="tax-actions"><button type="button" onClick={()=>void refresh()} disabled={!started||busy}>Обновить резерв</button><a href="https://lkip2.nalog.ru/lk" target="_blank" rel="noreferrer">Открыть кабинет ФНС</a></div>
  <details><summary>Как работать без помощника</summary><ol>{guide.map((line,i)=><li key={i}>{line.replace(/^\d+\. /,"")}</li>)}</ol>
   <p>Источники сейчас: {sourceStatus||"Ожидается сверка"} · {registerStatus||"Кассовый реестр не подтверждён"}.</p>
   <p>Результат ФНС: не получен автоматически. Квитанцию о приёме проверяйте в кабинете; хранение подтверждения в налоговом фонде пока не подключено.</p>
   <button type="button" onClick={()=>{const blob=new Blob([guide.join("\n\n")+"\n\nСроки 2027: авансы 28.04 / 28.07 / 28.10, фиксированные взносы 28.12. Итоговый УСН 28.04.2028. Дополнительный 1% — до 01.07.2028 с законным переносом."],{type:"text/plain;charset=utf-8"});const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="Стритстрим-налоговый-фонд-2027.txt";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}}>Скачать инструкцию</button>
  </details>
 </section>
}
