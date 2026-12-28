import {useMemo,useState} from 'react';
import {addBusinessDays,shiftBusinessMonth,businessMonthGrid,projectBusinessCalendar,businessCalendarAttention,businessTaskBreadcrumb,validBusinessDate,type BusinessCalendarTask,type BusinessCalendarEvent,type BusinessTaskStatus} from './businessTaskCalendar.mjs';
import './businessTaskCalendar.css';
const monthFormatter=new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',month:'long',year:'numeric'});
const dayFormatter=new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',day:'numeric',month:'long',year:'numeric',weekday:'long'});
const shortDate=(s:string|null)=>validBusinessDate(s)?s.split('-').reverse().join('.'):'Без даты';
const longDate=(s:string)=>dayFormatter.format(new Date(s+'T00:00:00Z'));
const statusLabel:Record<BusinessTaskStatus,string>={done:'Выполнено',active:'В работе',planned:'Запланировано',risk:'Требует решения'};
const kindLabel:Record<BusinessCalendarEvent['kinds'][number],string>={reminder:'Напоминание',deadline:'Срок',completion:'Выполнено'};
type Attention='overdue'|'upcoming'|'reminders';
type Filter='all'|'open'|'done';
const attentionLabels:Record<Attention,string>={overdue:'Просрочено',upcoming:'Сроки на 7 дней',reminders:'Напоминания на 7 дней'};
const dotCount=(n:number)=>n>99?'99+':n;
const filters:Record<Filter,string>={all:'Все',open:'Открытые',done:'Выполненные'};
export default function BusinessTaskCalendar<T extends BusinessCalendarTask>({tasks,today,onOpen}:{tasks:T[];today:string;onOpen:(task:T)=>void}){
 const [month,setMonth]=useState(()=>today.slice(0,7)),[selected,setSelected]=useState(today),[view,setView]=useState<'month'|'agenda'>('month'),[filter,setFilter]=useState<Filter>('all'),[attention,setAttention]=useState<Attention|null>(null);
 const allEvents=useMemo(()=>projectBusinessCalendar(tasks,today),[tasks,today]);
 const events=useMemo(()=>allEvents.filter(e=>filter==='all'||(filter==='done'?e.done:!e.done)),[allEvents,filter]);
 const byDate=useMemo(()=>{const m=new Map<string,BusinessCalendarEvent<T>[]>();for(const e of events){const a=m.get(e.date)??[];a.push(e);m.set(e.date,a);}return m;},[events]);
 const attentionTasks=useMemo(()=>businessCalendarAttention(tasks,today),[tasks,today]);
 const monthEvents=events.filter(e=>e.date.startsWith(month+'-'));
 const dayEvents=byDate.get(selected)??[];
 const agendaDays=[...new Set(monthEvents.map(e=>e.date))];
 const selectDate=(date:string)=>{setSelected(date);setMonth(date.slice(0,7))};
 const moveMonth=(offset:number)=>{const next=shiftBusinessMonth(month,offset);if(next){setMonth(next);setSelected(next===today.slice(0,7)?today:next+'-01')}};
 const renderTask=(task:T,subtitle:string,kind?:BusinessCalendarEvent<T>)=><button key={kind?.key??task.id} type="button" className={'bm-cal-task '+task.status+(kind?.overdue?' overdue':'')} onClick={()=>onOpen(task)} aria-label={'Открыть задачу: '+task.title+' · '+subtitle+' · '+statusLabel[task.status]}>
  <span className="bm-cal-task-heading"><strong>{task.title}</strong><span className={'bm-cal-status '+task.status}>{statusLabel[task.status]}</span></span>
  <span className="bm-cal-path">{businessTaskBreadcrumb(task,tasks)}</span>
  <span className="bm-cal-tags">{subtitle}{kind?.overdue?' · Просрочено':''}</span>
 </button>;
 const renderEvent=(e:BusinessCalendarEvent<T>)=>renderTask(e.task,e.kinds.map(k=>kindLabel[k]).join(' · '),e);
 return <section className="bm-cal" aria-label="Календарь задач">
  <div className="bm-cal-header"><div><h2>Календарь задач</h2><p>Сроки и напоминания из плана развития. Открой любое дело прямо из календаря.</p></div><button type="button" className="bm-cal-today" onClick={()=>{selectDate(today);setView('month')}}>Сегодня</button></div>
  <div className="bm-cal-attention" aria-label="Что требует внимания">{(['overdue','upcoming','reminders'] as const).map(a=><button type="button" key={a} className={'bm-cal-counter '+a} aria-pressed={attention===a} onClick={()=>setAttention(attention===a?null:a)}><strong>{attentionTasks[a].length}</strong><span>{attentionLabels[a]}</span></button>)}</div>
  {attention&&<section className="bm-cal-attention-list" aria-label={attentionLabels[attention]}><h3>{attentionLabels[attention]}</h3>{attentionTasks[attention].length===0?<p>Таких открытых задач нет.</p>:attentionTasks[attention].map(t=>renderTask(t,(attention==='reminders'?'Напомнить ':'Срок ')+shortDate(attention==='reminders'?t.remind_on:t.due_on)))}<button type="button" className="bm-cal-subtle" onClick={()=>setAttention(null)}>Свернуть</button></section>}
  <div className="bm-cal-nav"><button type="button" aria-label="Предыдущий месяц" onClick={()=>moveMonth(-1)}>‹</button><h3 aria-live="polite">{monthFormatter.format(new Date(month+'-01T00:00:00Z')).replace(/ г\.$/,'')}</h3><button type="button" aria-label="Следующий месяц" onClick={()=>moveMonth(1)}>›</button></div>
  <div className="bm-cal-options"><div className="bm-cal-segment" aria-label="Вид календаря"><button type="button" aria-pressed={view==='month'} onClick={()=>setView('month')}>Месяц</button><button type="button" aria-pressed={view==='agenda'} onClick={()=>setView('agenda')}>Список по датам</button></div><div className="bm-cal-segment" aria-label="Статус задач">{(Object.keys(filters) as Filter[]).map(f=><button type="button" key={f} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{filters[f]}</button>)}</div></div>
  {view==='month'?<div className="bm-cal-layout"><section className="bm-cal-month" aria-label="Месяц"><div className="bm-cal-weekdays" aria-hidden="true">{['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(d=><span key={d}>{d}</span>)}</div><div className="bm-cal-grid">{businessMonthGrid(month).map(day=>{const items=byDate.get(day.date)??[],open=items.filter(i=>!i.done).length,done=items.length-open,late=items.some(i=>i.overdue);return <button type="button" key={day.date} data-date={day.date} className={'bm-cal-day'+(day.inMonth?'':' adjacent')+(day.date===selected?' selected':'')+(day.date===today?' today':'')+(late?' late':'')} aria-current={day.date===today?'date':undefined} aria-pressed={day.date===selected} aria-label={longDate(day.date)+(items.length?`; открытых ${open}, выполненных ${done}`:'; нет задач')} onClick={()=>selectDate(day.date)}><span>{day.day}</span><span className="bm-cal-dots" aria-hidden="true">{open>0&&<i className={late?'late':'open'}>{dotCount(open)}</i>}{done>0&&<i className="done">{dotCount(done)}</i>}</span></button>})}</div><div className="bm-cal-legend"><span><i className="open"/>Открытые</span><span><i className="done"/>Выполненные</span><span><i className="late"/>Просроченные</span></div></section>
  <section className="bm-cal-day-list" aria-label="Задачи выбранного дня"><h3>{longDate(selected)}</h3>{dayEvents.length?dayEvents.map(renderEvent):<p>На этот день нет задач по выбранному фильтру.</p>}</section></div>:
  <section className="bm-cal-agenda" aria-label="Задачи по датам">{agendaDays.length?agendaDays.map(date=><section key={date}><h3>{longDate(date)}</h3>{(byDate.get(date)??[]).map(renderEvent)}</section>):<p>В этом месяце нет задач по выбранному фильтру.</p>}</section>}
  {attentionTasks.unscheduled.length>0&&<details className="bm-cal-unscheduled"><summary>Без срока и напоминания · {attentionTasks.unscheduled.length}</summary>{attentionTasks.unscheduled.map(t=>renderTask(t,'Без даты'))}</details>}
  <small className="bm-cal-note">Напоминания отображаются внутри ERP: наступившие и до {shortDate(addBusinessDays(today,7))}. Внешние уведомления и события календарей не создаются.</small>
 </section>;
}
