// Read-only projection of business_tasks. Calendar dates are dates in Moscow, not UTC deadlines.
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const moscowFormatter=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'});
export function validBusinessDate(s){return typeof s==='string'&&DATE.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;}
export function moscowBusinessDate(value=Date.now()){
 if(value===null||!(typeof value==='string'||typeof value==='number'||value instanceof Date))return null;
 const d=new Date(value);return Number.isFinite(d.valueOf())?moscowFormatter.format(d):null;
}
export function addBusinessDays(date,n){if(!validBusinessDate(date)||!Number.isSafeInteger(n))return null;const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
export function shiftBusinessMonth(month,n){if(typeof month!=='string'||!validBusinessDate(month+'-01')||!Number.isSafeInteger(n))return null;const d=new Date(month+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7);}
export function businessTaskDay(task){return task.status==='done'&&task.completed_at?moscowBusinessDate(task.completed_at)??(validBusinessDate(task.due_on)?task.due_on:null):validBusinessDate(task.due_on)?task.due_on:null;}
export function businessMonthGrid(month){
 if(typeof month!=='string'||!validBusinessDate(month+'-01'))return [];
 const first=month+'-01',day=new Date(first+'T00:00:00Z').getUTCDay(),offset=(day+6)%7,start=addBusinessDays(first,-offset);
 return Array.from({length:42},(_,i)=>{const date=addBusinessDays(start,i);return {date,day:Number(date.slice(8,10)),inMonth:date.slice(0,7)===month}});
}
const taskKey=t=>typeof t?.id==='string'&&t.id.length>0;
function uniqueTasks(tasks){const seen=new Set();return Array.isArray(tasks)?tasks.filter(t=>{if(!taskKey(t)||seen.has(t.id))return false;seen.add(t.id);return true}):[];}
const kindOrder=['reminder','deadline','completion'];
const titleSort=(a,b)=>a.task.title.localeCompare(b.task.title,'ru')||a.task.id.localeCompare(b.task.id);
export function projectBusinessCalendar(tasks,today){
 if(!validBusinessDate(today))return [];
 const list=[];
 for(const task of uniqueTasks(tasks)){
  const byDate=new Map();const add=(date,kind)=>{if(!validBusinessDate(date))return;const kinds=byDate.get(date)??[];if(!kinds.includes(kind))kinds.push(kind);byDate.set(date,kinds);};
  add(task.due_on,'deadline');
  // A completed task's reminder is no longer actionable; its planned deadline and actual completion remain visible.
  if(task.status!=='done')add(task.remind_on,'reminder');
  else if(task.completed_at)add(moscowBusinessDate(task.completed_at),'completion');
  for(const [date,kinds] of byDate)list.push({key:task.id+'|'+date,taskId:task.id,date,kinds:kinds.sort((a,b)=>kindOrder.indexOf(a)-kindOrder.indexOf(b)),task,done:task.status==='done',overdue:task.status!=='done'&&kinds.includes('deadline')&&date<today});
 }
 return list.sort((a,b)=>a.date.localeCompare(b.date)||Number(a.done)-Number(b.done)||titleSort(a,b));
}
export function businessCalendarAttention(tasks,today,days=7){
 if(!validBusinessDate(today)||!Number.isSafeInteger(days)||days<0)return {overdue:[],upcoming:[],reminders:[],unscheduled:[]};
 const end=addBusinessDays(today,days),list=uniqueTasks(tasks).filter(t=>t.status!=='done');
 const validDue=t=>validBusinessDate(t.due_on),validRemind=t=>validBusinessDate(t.remind_on),cmp=key=>(a,b)=>(a[key]??'9999').localeCompare(b[key]??'9999')||a.title.localeCompare(b.title,'ru')||a.id.localeCompare(b.id);
 return {overdue:list.filter(t=>validDue(t)&&t.due_on<today).sort(cmp('due_on')),upcoming:list.filter(t=>validDue(t)&&t.due_on>=today&&t.due_on<=end).sort(cmp('due_on')),reminders:list.filter(t=>validRemind(t)&&t.remind_on<=end).sort(cmp('remind_on')),unscheduled:list.filter(t=>!validDue(t)&&!validRemind(t)).sort((a,b)=>a.title.localeCompare(b.title,'ru')||a.id.localeCompare(b.id))};
}
export function businessTaskBreadcrumb(task,tasks){
 const byId=new Map(uniqueTasks(tasks).map(t=>[t.id,t]));const seen=new Set([task.id]),parents=[];let id=task.parent_id;
 while(typeof id==='string'&&!seen.has(id)&&byId.has(id)){const parent=byId.get(id);seen.add(id);parents.unshift(parent.title);id=parent.parent_id;}
 return [task.branch,...parents].filter(Boolean).join(' · ');
}
