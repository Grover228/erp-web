import test from 'node:test';import assert from 'node:assert/strict';
import {validBusinessDate,moscowBusinessDate,addBusinessDays,shiftBusinessMonth,businessTaskDay,businessMonthGrid,projectBusinessCalendar,businessCalendarAttention,businessTaskBreadcrumb} from '../src/pages/businessTaskCalendar.mjs';
const t=(id,fields={})=>({id,parent_id:null,title:id,branch:'Производство',status:'planned',due_on:null,remind_on:null,completed_at:null,...fields});
test('strict date-only fields and Moscow completion day across UTC midnight',()=>{
 assert.equal(validBusinessDate('2028-02-29'),true);for(const x of ['2026-02-29','2026-12-32','2026-1-01','2026-12-28T00:00:00Z',null])assert.equal(validBusinessDate(x),false);
 assert.equal(moscowBusinessDate('2026-12-27T21:15:00Z'),'2026-12-28');assert.equal(moscowBusinessDate('2026-12-27T20:59:59Z'),'2026-12-27');
 assert.equal(businessTaskDay(t('done',{status:'done',due_on:'2026-12-29',completed_at:'2026-12-27T21:15:00Z'})),'2026-12-28');assert.equal(businessTaskDay(t('open',{due_on:'2026-12-29',remind_on:'2026-12-28'})),'2026-12-29');
});
test('month grid starts Monday, contains 42 distinct dates, handles leap and December shift',()=>{
 const days=businessMonthGrid('2026-12');assert.equal(days.length,42);assert.equal(days[0].date,'2026-11-30');assert.equal(days.at(-1).date,'2027-01-10');assert.equal(days.filter(x=>x.inMonth).length,31);assert.equal(new Set(days.map(x=>x.date)).size,42);
 assert.equal(businessMonthGrid('2028-02').filter(x=>x.inMonth).length,29);assert.equal(shiftBusinessMonth('2026-12',1),'2027-01');assert.equal(shiftBusinessMonth('2027-01',-1),'2026-12');assert.equal(addBusinessDays('2026-12-28',7),'2027-01-04');assert.deepEqual(businessMonthGrid('bad'),[]);
});
test('one record per task/date; merge deadline+reminder and preserve actual completion distinct from plan',()=>{
 const tasks=[t('one',{due_on:'2026-12-28',remind_on:'2026-12-28'}),t('one',{due_on:'2026-12-28',remind_on:'2026-12-28'}),t('two',{status:'done',due_on:'2026-12-27',remind_on:'2026-12-29',completed_at:'2026-12-27T22:15:00Z'}),t('three',{status:'done',due_on:'2026-12-28',remind_on:'2026-12-27',completed_at:'2026-12-28T03:00:00Z'}),t('four',{status:'active',due_on:'2026-12-27'}),t('five',{status:'risk',remind_on:'2026-12-26'}),t('invalid',{due_on:'2026-02-31'})];
 const e=projectBusinessCalendar(tasks,'2026-12-28');assert.equal(new Set(e.map(x=>x.key)).size,e.length);assert.deepEqual(e.find(x=>x.taskId==='one').kinds,['reminder','deadline']);assert.equal(e.filter(x=>x.taskId==='one').length,1);
 assert.deepEqual(e.filter(x=>x.taskId==='two').map(x=>[x.date,x.kinds]),[['2026-12-27',['deadline']],['2026-12-28',['completion']]]);assert.deepEqual(e.find(x=>x.taskId==='three').kinds,['deadline','completion']);assert.equal(e.find(x=>x.taskId==='four').overdue,true);assert.equal(e.find(x=>x.taskId==='five').overdue,false);assert.ok(e.every(x=>x.taskId!=='invalid'));assert.deepEqual(projectBusinessCalendar(tasks,'bad'),[]);
});
test('attention counters exclude completed and separate overdue/deadlines/reminders',()=>{
 const tasks=[t('late',{due_on:'2026-12-27',remind_on:'2026-12-26'}),t('today',{due_on:'2026-12-28',remind_on:'2026-12-28'}),t('last',{status:'risk',due_on:'2027-01-04',remind_on:'2027-01-04'}),t('far',{due_on:'2027-01-05',remind_on:'2027-01-05'}),t('done',{status:'done',due_on:'2026-12-27',remind_on:'2026-12-28'}),t('empty'),t('remind-only',{remind_on:'2026-12-30'}),t('unscheduled-done',{status:'done'})];
 const a=businessCalendarAttention(tasks,'2026-12-28');assert.deepEqual(a.overdue.map(x=>x.id),['late']);assert.deepEqual(a.upcoming.map(x=>x.id),['today','last']);assert.deepEqual(a.reminders.map(x=>x.id),['late','today','remind-only','last']);assert.deepEqual(a.unscheduled.map(x=>x.id),['empty']);
});
test('breadcrumb reuses hierarchy by exact task id and does not recurse cycles',()=>{
 const a=t('a',{title:'Проект'}),b=t('b',{title:'Этап',parent_id:'a'}),c=t('c',{title:'Задача',parent_id:'b'});assert.equal(businessTaskBreadcrumb(c,[a,b,c]),'Производство · Проект · Этап');
 const cyc=[{...a,parent_id:'b'},b];assert.equal(businessTaskBreadcrumb(cyc[0],cyc),'Производство · Этап');
});
