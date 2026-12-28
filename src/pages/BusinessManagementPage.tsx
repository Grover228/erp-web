import {useEffect,useState} from "react";
import {supabase} from "../supabase";
import "./businessManagement.css";
import BusinessCashForecast,{type FinanceForecast,type FinanceBaseline,type FinanceActuals} from "./BusinessCashForecast";
import BusinessTaskCalendar from "./BusinessTaskCalendar";
import {businessTaskDay,moscowBusinessDate,addBusinessDays} from "./businessTaskCalendar.mjs";

type Status = "done" | "active" | "planned" | "risk";
type Task = {id:string; parent_id:string|null; title:string; branch:string; description:string; next_step:string; status:Status; due_on:string|null; remind_on:string|null; completed_at:string|null;is_goal:boolean;goal_quantity:number|null;goal_unit:string;goal_budget:string;goal_return:string};
type Metric = {label:string; plan:number; actual:number|null; unit:string; note:string};
type Plan = {updated:string; metrics:Metric[];finance?:FinanceForecast;financePlanBaseline?:FinanceBaseline;financeActuals?:FinanceActuals};
type Comment = {id:string;task_id:string;body:string;created_at:string};
type Draft = Pick<Task,"title"|"branch"|"description"|"next_step"|"status"|"due_on"|"remind_on"|"is_goal"|"goal_quantity"|"goal_unit"|"goal_budget"|"goal_return">;
const statusLabel:Record<Status,string>={done:"Выполнено",active:"В работе",planned:"Запланировано",risk:"Требует решения"};
const tabs=["Карта развития","Календарь задач","Финансовый календарь","Таймлайн","План-факт","Риски и решения","Список задач"] as const;
const initialDraft:Draft={title:"",branch:"",description:"",next_step:"",status:"planned",due_on:null,remind_on:null,is_goal:false,goal_quantity:null,goal_unit:"шт.",goal_budget:"",goal_return:""};
const formatDate=(s:string|null)=>s?s.split("-").reverse().join("."):"Без срока";
export default function BusinessManagementPage(){
 const [tab,setTab]=useState<typeof tabs[number]>("Карта развития");
 const [plan,setPlan]=useState<Plan|null>(null),[tasks,setTasks]=useState<Task[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const [selected,setSelected]=useState<string|null>(null),[draft,setDraft]=useState<Draft>(initialDraft),[adding,setAdding]=useState(false),[parent,setParent]=useState<string|null>(null),[busy,setBusy]=useState(false);
 const [comments,setComments]=useState<Comment[]>([]),[comment,setComment]=useState("");
 const load=async()=>{setLoading(true);setError("");try{const [p,t]=await Promise.all([supabase.from("business_management_plan").select("content").eq("id","streetstream").maybeSingle(),supabase.from("business_tasks").select("*").order("created_at")]);if(p.error)throw p.error;if(t.error)throw t.error;setPlan(p.data?.content as Plan??null);setTasks((t.data??[]) as Task[])}catch(e){setError((e as Error).message||"Не удалось загрузить план")}finally{setLoading(false)}};
 useEffect(()=>{void load()},[]);
 useEffect(()=>{if(selected||adding)document.getElementById("business-task-editor")?.scrollIntoView({block:"start",behavior:"smooth"})},[selected,adding]);
 useEffect(()=>{setComment("");setComments([]);if(!selected)return;let alive=true;(async()=>{const r=await supabase.from("business_task_comments").select("id,task_id,body,created_at").eq("task_id",selected).order("created_at");if(alive){if(r.error)setError(r.error.message);else setComments((r.data||[]) as Comment[])}})();return()=>{alive=false}},[selected]);
 const roots=tasks.filter(t=>!t.parent_id),groups=[...new Set(roots.map(t=>t.branch))];
 const goals=roots.filter(t=>t.is_goal).sort((a,b)=>(a.due_on??"9999").localeCompare(b.due_on??"9999"));
 const focus=tasks.find(t=>t.id===selected);
 const children=(id:string)=>tasks.filter(t=>t.parent_id===id);
 const descendants=(id:string,seen=new Set<string>()):Task[]=>{if(seen.has(id))return [];seen.add(id);return children(id).flatMap(t=>[t,...descendants(t.id,seen)])};
 const strategicIds=new Set(goals.flatMap(t=>[t.id,...descendants(t.id).map(x=>x.id)]));
 // Operational history is separate from strategic milestones. Record actual completion day in Moscow time.
 const taskDay=businessTaskDay;
 const todayMoscow=moscowBusinessDate()??new Date().toISOString().slice(0,10);
 const operationalTasks=tasks.filter(t=>!t.is_goal&&taskDay(t)&&(t.status==="done"||!strategicIds.has(t.id)||taskDay(t)!<=(addBusinessDays(todayMoscow,7)??todayMoscow)));
 const operationalDays=[...new Set(operationalTasks.map(t=>taskDay(t)!))].sort((a,b)=>{if(a===todayMoscow)return -1;if(b===todayMoscow)return 1;const af=a>todayMoscow,bf=b>todayMoscow;return af!==bf?(af?-1:1):af?a.localeCompare(b):b.localeCompare(a)});

 const open=(t:Task)=>{setSelected(t.id);setAdding(false);setParent(null);setDraft({title:t.title,branch:t.branch,description:t.description,next_step:t.next_step,status:t.status,due_on:t.due_on,remind_on:t.remind_on,is_goal:t.is_goal,goal_quantity:t.goal_quantity,goal_unit:t.goal_unit,goal_budget:t.goal_budget,goal_return:t.goal_return})};
 const start=(p:Task|null=null,isGoal=false)=>{setParent(p?.id??null);setSelected(null);setAdding(true);setDraft({...initialDraft,branch:p?.branch||groups[0]||"",is_goal:isGoal})};
 const setField=<K extends keyof Draft>(k:K,v:Draft[K])=>setDraft(s=>({...s,[k]:v}));
 const save=async()=>{if(busy||!draft.title.trim()||!draft.branch.trim())return;setBusy(true);setError("");try{const payload={...draft,title:draft.title.trim(),branch:draft.branch.trim()};const r=adding?await supabase.from("business_tasks").insert({...payload,parent_id:parent}).select("*").single():await supabase.from("business_tasks").update(payload).eq("id",selected).select("*").single();if(r.error)throw r.error;const t=r.data as Task;setTasks(prev=>[...prev.filter(x=>x.id!==t.id),t]);open(t)}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const toggle=async(t:Task)=>{if(busy)return;setBusy(true);setError("");try{const r=await supabase.from("business_tasks").update({status:t.status==="done"?"planned":"done"}).eq("id",t.id).select("*").single();if(r.error)throw r.error;const changed=r.data as Task;setTasks(prev=>prev.map(x=>x.id===changed.id?changed:x));if(selected===changed.id)setDraft(s=>({...s,status:changed.status}))}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const addComment=async()=>{if(busy||!selected||!comment.trim())return;setBusy(true);setError("");try{const r=await supabase.from("business_task_comments").insert({task_id:selected,body:comment.trim()}).select("id,task_id,body,created_at").single();if(r.error)throw r.error;setComments(prev=>[...prev,r.data as Comment]);setComment("")}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
 const card=(t:Task)=>{const subs=children(t.id);return <button type="button" key={t.id} className={"bm-task "+t.status} onClick={()=>open(t)}><span className="bm-status">{statusLabel[t.status]}{subs.length?" · "+subs.filter(x=>x.status==="done").length+"/"+subs.length+" подзадач":""}</span><strong>{t.title}</strong><small>{formatDate(t.due_on)}</small></button>};
 function tree(t:Task,depth=0){return <div key={t.id} style={{marginLeft:Math.min(depth,3)*16}}><div className="bm-check-row"><input type="checkbox" checked={t.status==="done"} onChange={()=>void toggle(t)} disabled={busy} aria-label={"Выполнено: "+t.title}/>{card(t)}</div>{children(t.id).map(c=>tree(c,depth+1))}</div>}
 return <div className="bm">
  <header className="bm-hero"><div><div className="bm-kicker">СТРИТСТРИМ · СТРАТЕГИЯ</div><h1>Управление бизнесом</h1><p>Что запускаем, сколько вкладываем и к каким срокам</p></div><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button type="button" onClick={()=>start(null,tab==="Карта развития")}>{tab==="Карта развития"?"+ Новая цель":"+ Новая задача"}</button><button type="button" onClick={()=>void load()} disabled={loading}>Обновить</button></div></header>
  <nav className="bm-tabs" aria-label="Управление бизнесом">{tabs.map(t=><button type="button" key={t} className={tab===t?"active":""} aria-pressed={tab===t} onClick={()=>{setTab(t);setSelected(null);setAdding(false)}}>{t}</button>)}</nav>
  {loading&&<p>Загружаю актуальный план…</p>}{error&&<div role="alert" className="bm-alert">{error}</div>}
  {plan&&<small className="bm-updated">Актуальность показателей: {plan.updated} · цели и прогнозы не равны факту</small>}
  {tab==="Карта развития"&&<section className="bm-strategic">
    <h2>Крупные проекты 2027</h2><p className="bm-updated">{goals.length} проекта · бюджеты и результаты предварительные, не утверждённые закупки</p>
    <div className="bm-goals">{goals.map((g,index)=>{const steps=descendants(g.id),done=steps.filter(t=>t.status==="done").length;return <article key={g.id} className={"bm-goal bm-goal-"+index%3}>
      <div className="bm-goal-top"><span>ПРОЕКТ {String(index+1).padStart(2,"0")}</span><span>{statusLabel[g.status]}</span></div>
      <h3>{g.title}</h3><div className="bm-quantity">{g.goal_quantity===null?"—":Number(g.goal_quantity).toLocaleString("ru-RU")} <small>{g.goal_unit}</small></div>
      <dl><div><dt>Срок</dt><dd>{formatDate(g.due_on)}</dd></div><div><dt>Стоимость запуска</dt><dd>{g.goal_budget||"Оценить"}</dd></div><div><dt>Потенциальный результат</dt><dd>{g.goal_return||"Рассчитать"}</dd></div></dl>
      <div className="bm-goal-progress"><span>Выполнено шагов</span><b>{done}/{steps.length}</b></div><progress max={Math.max(steps.length,1)} value={done}/>
      <p className="bm-goal-next"><b>Следующий шаг:</b> {g.next_step||"Определить"}</p><button type="button" className="bm-open-goal" onClick={()=>open(g)}>Открыть проект →</button>
    </article>})}</div>
    <div className="bm-goal-bottom"><strong>Не смешиваем планы и текущие дела.</strong> Оперативные задачи производства, отгрузок и ERP находятся в «Списке задач».</div>
  </section>}
  {tab==="Календарь задач"&&!loading&&(!error||tasks.length>0)&&<>{error&&<small className="bm-updated">Показаны данные последней успешной загрузки.</small>}<BusinessTaskCalendar tasks={tasks} today={todayMoscow} onOpen={t=>{open(t);if(selected===t.id)document.getElementById("business-task-editor")?.scrollIntoView({block:"start",behavior:"smooth"})}}/></>}
  {tab==="Финансовый календарь"&&<BusinessCashForecast model={plan?.finance} baseline={plan?.financePlanBaseline} actuals={plan?.financeActuals}/>}
  {tab==="Таймлайн"&&<div className="bm-project-timeline"><section className="bm-branch"><h2>Рабочий дневник · план-факт</h2><p className="bm-updated">Завершённые дела по фактической дате, запланированные — по сроку. Все записи можно открыть.</p>{operationalDays.length===0?<p>Нет оперативных задач с датой.</p>:<div className="bm-timeline">{operationalDays.map(day=>{const dayTasks=operationalTasks.filter(t=>taskDay(t)===day);return <div className="bm-timeline-row" key={day}><time>{formatDate(day)}</time><div><small className="bm-updated">{dayTasks.filter(t=>t.status==="done").length}/{dayTasks.length} выполнено</small>{dayTasks.map(t=>card(t))}</div></div>})}</div>}</section>{goals.map(g=><section key={g.id} className="bm-branch"><h2>{g.title} · {g.goal_quantity?.toLocaleString("ru-RU")} {g.goal_unit}</h2><div className="bm-timeline">{[...descendants(g.id).filter(t=>t.due_on),g].filter(t=>t.due_on).sort((a,b)=>a.due_on!.localeCompare(b.due_on!)).map(t=><div className="bm-timeline-row" key={t.id}><time>{formatDate(t.due_on)}</time><div>{card(t)}</div></div>)}</div><small className="bm-updated">Этапы без согласованных дат — внутри проекта.</small></section>)}</div>}
  {tab==="План-факт"&&<><div className="bm-metrics">{(plan?.metrics??[]).map(m=><article key={m.label}><h2>{m.label}</h2><div><span>План <strong>{m.plan.toLocaleString("ru-RU")} {m.unit}</strong></span><span>Факт <strong>{m.actual===null?"Не сверено":m.actual.toLocaleString("ru-RU")+" "+m.unit}</strong></span></div>{m.actual!==null&&m.plan>0&&<><progress value={Math.max(0,Math.min(100,m.actual/m.plan*100))} max={100}/><small>{Math.round(m.actual/m.plan*100)}% плана · {m.actual-m.plan>0?"+":""}{(m.actual-m.plan).toLocaleString("ru-RU")} {m.unit}</small></>}<p>{m.note}</p></article>)}</div><p className="bm-updated">Деньги предприятия — данные ERP; внешние и личные остатки — отдельная сверка «Фабрики к маю». Не складываем дважды.</p></>}
  {tab==="Риски и решения"&&<div className="bm-risks">{tasks.filter(t=>(strategicIds.has(t.id)||t.branch==="Стратегия и деньги")&&(t.status==="risk"||t.status==="active")).map(t=><section key={t.id}>{card(t)}<p>{t.description}</p><b>Следующий шаг: {t.next_step||"Уточнить по факту"}</b></section>)}</div>}
  {tab==="Список задач"&&<div className="bm-risks">{groups.map(g=><section key={g}><h2>{g}</h2>{roots.filter(t=>t.branch===g).map(t=>tree(t))}</section>)}</div>}
  {(focus||adding)&&<section className="bm-detail" id="business-task-editor"><button className="bm-close" type="button" onClick={()=>{setSelected(null);setAdding(false)}} aria-label="Закрыть подробности">×</button><span>{adding?(parent?"Новая подзадача":"Новая задача"):focus!.branch+" · "+statusLabel[focus!.status]}</span><h2>{adding?"Создать задачу":focus!.title}</h2>
    <div className="bm-editor">
      <label>Название<input value={draft.title} onChange={e=>setField("title",e.target.value)}/></label>
      <label>Направление<input list="bm-groups" value={draft.branch} onChange={e=>setField("branch",e.target.value)}/><datalist id="bm-groups">{groups.map(g=><option key={g} value={g}/>)}</datalist></label>
      <label>Статус<select value={draft.status} onChange={e=>setField("status",e.target.value as Status)}>{Object.entries(statusLabel).map(([s,l])=><option key={s} value={s}>{l}</option>)}</select></label>
      <label>Дедлайн<input type="date" value={draft.due_on??""} onChange={e=>setField("due_on",e.target.value||null)}/></label>
      <label>Напомнить<input type="date" value={draft.remind_on??""} onChange={e=>setField("remind_on",e.target.value||null)}/></label>
      {!parent&&!focus?.parent_id&&<label className="bm-wide">Крупная цель<input type="checkbox" checked={draft.is_goal} onChange={e=>setField("is_goal",e.target.checked)}/></label>}
      {draft.is_goal&&<><label>Целевой объём<input type="number" min="1" value={draft.goal_quantity??""} onChange={e=>setField("goal_quantity",e.target.value?Number(e.target.value):null)}/></label><label>Единица<input value={draft.goal_unit} onChange={e=>setField("goal_unit",e.target.value)}/></label><label className="bm-wide">Стоимость запуска<input value={draft.goal_budget} onChange={e=>setField("goal_budget",e.target.value)}/></label><label className="bm-wide">Потенциальный результат<textarea value={draft.goal_return} onChange={e=>setField("goal_return",e.target.value)}/></label></>}
      <label className="bm-wide">Заметки<textarea value={draft.description} onChange={e=>setField("description",e.target.value)}/></label>
      <label className="bm-wide">Следующий шаг<textarea value={draft.next_step} onChange={e=>setField("next_step",e.target.value)}/></label>
      <button className="bm-primary" type="button" disabled={busy||!draft.title.trim()||!draft.branch.trim()} onClick={()=>void save()}>{busy?"Сохраняю…":"Сохранить"}</button>
    </div>
    {focus&&<><div className="bm-subheader"><h3>Подзадачи · {children(focus.id).filter(t=>t.status==="done").length}/{children(focus.id).length}</h3><button className="bm-secondary" type="button" onClick={()=>start(focus)}>+ Подзадача</button></div>{children(focus.id).map(t=>tree(t))}
    <h3>Комментарии</h3>{comments.map(c=><article className="bm-comment" key={c.id}><small>{new Date(c.created_at).toLocaleString("ru-RU")}</small><p>{c.body}</p></article>)}<textarea className="bm-comment-input" value={comment} onChange={e=>setComment(e.target.value)} placeholder="Добавить комментарий"/><button className="bm-secondary" type="button" disabled={busy||!comment.trim()} onClick={()=>void addComment()}>Добавить комментарий</button></>}
  </section>}
 </div>;
}
