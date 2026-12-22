import {useState} from "react";
type Month={month:string;existing:number;newSales:number;regular:number;projects:number};
export type FinanceForecast={baseline:number;reserve:number;updated:string;note:string;scenarios:Record<"cautious"|"working"|"strong",Month[]>};
const format=(n:number)=>Math.round(n).toLocaleString("ru-RU")+" ₽";
const labels={cautious:"Осторожный",working:"Рабочий",strong:"Сильный"} as const;
export default function BusinessCashForecast({model}:{model:FinanceForecast|undefined}){
 const [scenario,setScenario]=useState<keyof typeof labels>("working"),[month,setMonth]=useState(0),[opening,setOpening]=useState("");
 if(!model)return <div className="bm-alert">Финансовый прогноз пока не подготовлен.</div>;
 const raw=opening.trim()?Number(opening):model.baseline;
 const start=Number.isFinite(raw)&&raw>=0?raw:model.baseline;
 let balance=start;
 const timeline=model.scenarios[scenario].map(m=>({...m,balance:balance+=m.existing+m.newSales-m.regular-m.projects}));
 const i=Math.min(month,timeline.length-1),m=timeline[i];if(!m)return null;
 const selected=timeline.slice(0,i+1);const min=Math.min(...timeline.map(t=>t.balance)),max=Math.max(start,...timeline.map(t=>t.balance));
 const yMin=Math.min(0,min),yMax=Math.max(model.reserve,max);const y=(v:number)=>30+(yMax-v)/Math.max(1,yMax-yMin)*200;const x=(idx:number)=>46+idx*70;
 const points=timeline.map((t,idx)=>x(idx)+","+y(t.balance)).join(" ");
 return <section className="bm-cash">
  <div className="bm-cash-intro"><h2>Финансовый календарь 2027</h2><p>Гипотетический остаток денег бизнеса на конец выбранного месяца. Это модель, не банковский баланс.</p><div className="bm-tabs">{Object.entries(labels).map(([k,l])=><button key={k} className={scenario===k?"active":""} type="button" onClick={()=>setScenario(k as keyof typeof labels)}>{l}</button>)}</div></div>
  <div className="bm-cash-input"><label>Стартовая сумма бизнеса, ₽ <input type="number" min="0" placeholder={String(model.baseline)} value={opening} onChange={e=>setOpening(e.target.value)}/></label><button type="button" onClick={()=>setOpening("")}>Вернуть исходный расчёт</button><small>Изменение — только сценарный расчёт, не изменение учёта.</small></div>
  <div className={"bm-cash-balance "+(m.balance<0?"danger":m.balance<model.reserve?"warning":"safe")}><span>Конец месяца · {m.month} 2027</span><strong>{format(m.balance)}</strong><b>{m.balance<0?"Кассовый разрыв":m.balance<model.reserve?"Ниже резерва":"Выше минимального резерва"}</b><small>Целевой резерв: {format(model.reserve)}</small></div>
  <label className="bm-slider">Выбрать месяц<input type="range" min="0" max={timeline.length-1} step="1" value={i} onChange={e=>setMonth(Number(e.target.value))} aria-label="Месяц прогноза"/></label>
  <div className="bm-month-ticks">{timeline.map((t,idx)=><button type="button" key={t.month} className={idx===i?"current":""} onClick={()=>setMonth(idx)}>{t.month.slice(0,3)}</button>)}</div>
  <svg className="bm-chart" viewBox="0 0 862 270" role="img" aria-label="График прогнозного остатка по месяцам"><line x1="46" y1={y(model.reserve)} x2="816" y2={y(model.reserve)} stroke="#b58437" strokeWidth="2" strokeDasharray="7 6"/><text x="48" y={y(model.reserve)-7} fill="#986728" fontSize="12">Резерв</text><line x1="46" y1={y(0)} x2="816" y2={y(0)} stroke="#ba6464" strokeWidth="1"/><polyline points={points} fill="none" stroke="#20887d" strokeWidth="4" strokeLinejoin="round"/>{timeline.map((t,idx)=><g key={t.month}><circle cx={x(idx)} cy={y(t.balance)} r={idx===i?7:4} fill={idx===i?"#183b49":"#20887d"}/><text x={x(idx)} y="254" textAnchor="middle" fontSize="12" fill="#526777">{t.month.slice(0,3)}</text></g>)}</svg>
  <div className="bm-cash-months"><article><span>Поступления в месяце</span><strong>{format(m.existing+m.newSales)}</strong><small>Текущий ассортимент {format(m.existing)}<br/>Новые товары {format(m.newSales)}</small></article><article><span>Расходы в месяце</span><strong>{format(m.regular+m.projects)}</strong><small>Регулярные {format(m.regular)}<br/>Проекты {format(m.projects)}</small></article><article><span>С начала года</span><strong>{format(selected.reduce((n,t)=>n+t.existing+t.newSales,0))}</strong><small>Поступления после Ozon, не прибыль<br/>Расходы {format(selected.reduce((n,t)=>n+t.regular+t.projects,0))}</small></article><article><span>Минимум за год</span><strong>{format(min)}</strong><small>{timeline.find(t=>t.balance===min)?.month} · {min<model.reserve?"нужно снизить/перенести затраты":"резерв сохраняется"}</small></article></div>
  <div className="bm-alert"><b>Исходные данные · {model.updated}</b><p>{model.note}</p></div>
 </section>;
}
