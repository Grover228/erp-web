"""Offline real ERP entry point. All non-local requests fulfilled with synthetic fixtures; no live writes or external calendar calls."""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from urllib.parse import urlparse,parse_qs
from datetime import datetime, timedelta, timezone
import json,base64,time,os
from playwright.sync_api import sync_playwright
DIST=Path(__file__).resolve().parent.parent/'dist'
server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=str(DIST)))
Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
uid='12345678-1234-1234-1234-123456789012'
user={'id':uid,'email':'fixture@erp.test','aud':'authenticated','role':'authenticated','app_metadata':{'provider':'email'},'user_metadata':{},'created_at':'2026-01-01T00:00:00Z'}
tok=lambda obj:base64.urlsafe_b64encode(json.dumps(obj).encode()).decode().rstrip('=')
jwt=tok({'alg':'HS256','typ':'JWT'})+'.'+tok({'sub':uid,'email':user['email'],'exp':int(time.time()+7200),'role':'authenticated','aud':'authenticated'})+'.test'
session={'access_token':jwt,'refresh_token':'fake-refresh','expires_at':int(time.time()+7200),'expires_in':7200,'token_type':'bearer','user':user}
emp={'id':'abcdefab-1234-1234-1234-123456789012','auth_user_id':uid,'full_name':'Тест ERP','app_role':'admin','is_active':True,'role':'admin','payment_type':'piece','created_at':'2026-01-01T00:00:00Z','can_use_scanner':True,'can_view_dashboard':True,'can_manage_production':True,'can_manage_directories':True}
msk=timezone(timedelta(hours=3));today=datetime.now(msk).date();day=lambda n:(today+timedelta(days=n)).isoformat()
month_next=(today.replace(day=28)+timedelta(days=4)).replace(day=1).isoformat()
completed=datetime.combine(today,datetime.min.time(),msk).astimezone(timezone.utc).isoformat()
def task(id,title,**kw):return {'id':id,'parent_id':None,'title':title,'branch':'Производство','description':'Фиктивная задача','next_step':'Тестовый следующий шаг','status':'planned','due_on':None,'remind_on':None,'completed_at':None,'is_goal':False,'goal_quantity':None,'goal_unit':'шт.','goal_budget':'','goal_return':'','created_at':'2026-01-01T00:00:00Z',**kw}
tasks=[task('root','Проект комплектов',is_goal=True,due_on=month_next,goal_quantity=100),task('today','Проверить сроки поставки',parent_id='root',status='active',due_on=day(0),remind_on=day(0)),task('late','Старый открытый срок',status='active',due_on=day(-1)),task('remind','Напоминание заранее',status='risk',due_on=day(5),remind_on=day(2)),task('done','Завершённое дело',status='done',due_on=day(-1),remind_on=day(1),completed_at=completed),task('empty','Без даты')]
# Include a far-future open row for precise month-navigation test regardless of today's date.
tasks.append(task('next','Следующий этап',parent_id='root',due_on=month_next))
plan={'content':{'updated':'fixture','metrics':[]}}
def run(browser,width):
 calls=[]
 def mock(route):
  req=route.request;u=urlparse(req.url)
  if u.netloc==urlparse(base).netloc:return route.continue_()
  if 'supabase.co' not in u.netloc:return route.abort()
  headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS','access-control-expose-headers':'content-range'}
  if req.method=='OPTIONS':return route.fulfill(status=204,headers=headers,body='')
  calls.append((req.method,u.path,u.query))
  if u.path.startswith('/auth/v1/user'):data=user
  elif u.path.startswith('/rest/v1/employees'):data=[emp]
  elif u.path.startswith('/rest/v1/user_profiles'):data=[{'role_code':'admin','role':'admin','is_active':True}]
  elif u.path.startswith('/rest/v1/business_management_plan'):
   assert req.method=='GET';data=plan
  elif u.path.startswith('/rest/v1/business_tasks'):
   assert req.method=='GET','no mutation of task records by calendar';data=tasks
  elif u.path.startswith('/rest/v1/business_task_comments'):
   assert req.method=='GET';data=[]
  elif u.path.endswith('/edo-lite-upd'):data={'documents':[],'authorized':True,'expiresAt':'2099-01-01T00:00:00Z','authEnabled':False,'draftEnabled':False,'sendEnabled':False}
  elif u.path.endswith('/edo-lite-archive'):data={'readOnly':True,'complete':True,'documents':[],'results':{'incoming':{'complete':True,'startOffset':0}},'total':0,'needsOurSignature':0}
  elif u.path.endswith('/chz-intro-queue'):data={'queued':0,'awaitingSignature':0,'documents':[],'writeEnabled':False,'submitEnabled':False}
  elif u.path.endswith('/website-orders-readonly'):data={'ok':True,'orders':[]}
  else:data=[]
  return route.fulfill(status=200,headers=headers,content_type='application/json',body=json.dumps(data))
 ctx=browser.new_context(viewport={'width':width,'height':844},device_scale_factor=1,is_mobile=width<500,has_touch=width<500,service_workers='block')
 ctx.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token',"+json.dumps(json.dumps(session))+");localStorage.setItem('erp:last-screen','business-management');")
 ctx.add_init_script("""(()=>{const sdk={CADESCOM_CADES_BES:1,CADESCOM_BASE64_TO_BINARY:1,CreateObjectAsync:async()=>{throw Error('No CryptoPro action permitted in calendar fixture')}};Object.defineProperty(window,'cadesplugin',{configurable:false,get:()=>sdk,set:()=>{}})})();""")
 ctx.route('**/*',mock);page=ctx.new_page();errors=[];page.on('pageerror',lambda err:errors.append(str(err)))
 page.goto(base+'/erp/');page.get_by_role('button',name='Календарь задач',exact=True).wait_for(timeout=25000)
 page.get_by_role('button',name='Календарь задач',exact=True).click()
 cal=page.get_by_role('region',name='Календарь задач',exact=True);cal.wait_for(timeout=15000)
 assert cal.locator('.bm-cal-day').count()==42
 loaded=sum(p.endswith('/business_tasks') for _,p,_ in calls)
 assert loaded>=1
 daylist=cal.get_by_role('region',name='Задачи выбранного дня');daylist.get_by_text('Проверить сроки поставки',exact=True).wait_for(timeout=15000)
 assert daylist.get_by_text('Проверить сроки поставки',exact=True).count()==1
 assert daylist.get_by_text('Напоминание · Срок',exact=True).count()==1
 assert daylist.get_by_text('Производство · Проект комплектов',exact=True).count()==1
 assert daylist.get_by_text('Завершённое дело',exact=True).count()==1
 assert cal.locator(f'button[data-date="{day(0)}"]').get_attribute('aria-current')=='date'
 cal.get_by_role('button',name='Выполненные',exact=True).click();assert daylist.get_by_text('Проверить сроки поставки',exact=True).count()==0;assert daylist.get_by_text('Завершённое дело',exact=True).count()==1
 cal.get_by_role('button',name='Открытые',exact=True).click();assert daylist.get_by_text('Завершённое дело',exact=True).count()==0
 cal.get_by_role('button',name='Все',exact=True).click();assert daylist.get_by_text('Завершённое дело',exact=True).count()==1
 cal.get_by_role('button',name='1 Просрочено').click();late=cal.get_by_role('region',name='Просрочено');late.get_by_text('Старый открытый срок',exact=True).wait_for();assert late.get_by_text('Завершённое дело',exact=True).count()==0
 late.get_by_role('button',name='Свернуть').click()
 cal.get_by_role('button',name='2 Напоминания на 7 дней').click();rem=cal.get_by_role('region',name='Напоминания на 7 дней');assert rem.get_by_text('Проверить сроки поставки',exact=True).count()==1;assert rem.get_by_text('Напоминание заранее',exact=True).count()==1;assert rem.get_by_text('Завершённое дело',exact=True).count()==0;rem.get_by_role('button',name='Свернуть').click()
 cal.get_by_role('button',name='Список по датам',exact=True).click();agenda=cal.get_by_role('region',name='Задачи по датам');agenda.get_by_text('Проверить сроки поставки',exact=True).wait_for()
 cal.get_by_role('button',name='Следующий месяц',exact=True).click();agenda.get_by_text('Следующий этап',exact=True).wait_for()
 cal.get_by_role('button',name='Сегодня',exact=True).click();daylist.get_by_text('Проверить сроки поставки',exact=True).wait_for()
 cal.get_by_text('Без срока и напоминания · 1',exact=True).click();cal.get_by_role('button',name='Открыть задачу: Без даты · Без даты · Запланировано',exact=True).wait_for()
 assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth+1'),f'overflow width {width}'
 screenshot_dir=os.environ.get('ERP_TEST_SCREENSHOTS')
 if screenshot_dir:
  Path(screenshot_dir).mkdir(parents=True,exist_ok=True);page.screenshot(path=str(Path(screenshot_dir)/f'business-calendar-{width}.png'),full_page=True)
 daylist.get_by_role('button',name='Открыть задачу: Проверить сроки поставки · Напоминание · Срок · В работе',exact=True).click()
 editor=page.locator('#business-task-editor');editor.get_by_role('heading',name='Проверить сроки поставки',exact=True).wait_for();assert editor.get_by_label('Дедлайн',exact=True).input_value()==day(0);assert editor.get_by_label('Напомнить',exact=True).input_value()==day(0)
 assert any(p.endswith('/business_task_comments') and 'task_id=eq.today' in q for _,p,q in calls)
 assert sum(p.endswith('/business_tasks') for _,p,_ in calls)==loaded,'calendar must reuse existing task state'
 assert all(method=='GET' for method,p,_ in calls if '/business_task' in p or '/business_management_plan' in p)
 assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth+1'),f'editor overflow {width}'
 assert not errors,errors
 ctx.close();print(f'PASS {width}px: calendar month/agenda, merged event, attention, completion, exact editor, zero mutations/external calendar')
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('ERP_TEST_CHROMIUM','/tmp/chromium'),args=['--no-sandbox'])
 for width in (320,390,1280):run(browser,width)
 browser.close()
server.shutdown()
