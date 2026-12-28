"""Offline real ERP entry point with synthetic owner and receipt; all external requests mocked/blocked."""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from urllib.parse import urlparse,parse_qs
import json,base64,time,os
from playwright.sync_api import sync_playwright
DIST=Path(__file__).resolve().parent.parent/'dist';server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=str(DIST)));Thread(target=server.serve_forever,daemon=True).start();base=f'http://127.0.0.1:{server.server_port}'
uid='12345678-1234-1234-1234-123456789012';user={'id':uid,'email':'fixture@erp.test','aud':'authenticated','role':'authenticated','app_metadata':{'provider':'email'},'user_metadata':{},'created_at':'2026-01-01T00:00:00Z'}
tok=lambda obj:base64.urlsafe_b64encode(json.dumps(obj).encode()).decode().rstrip('=');jwt=tok({'alg':'HS256','typ':'JWT'})+'.'+tok({'sub':uid,'email':user['email'],'exp':int(time.time()+7200),'role':'authenticated','aud':'authenticated'})+'.test';session={'access_token':jwt,'refresh_token':'fake-refresh','expires_at':int(time.time()+7200),'expires_in':7200,'token_type':'bearer','user':user}
emp={'id':'abcdefab-1234-1234-1234-123456789012','auth_user_id':uid,'full_name':'Тест ERP','app_role':'admin','is_active':True,'role':'admin','payment_type':'piece','created_at':'2026-01-01T00:00:00Z','can_use_scanner':True,'can_view_dashboard':True,'can_manage_production':True,'can_manage_directories':True}
receipt={'id':'receipt-fixture','receipt_number':'ПР-000017','receipt_date':'2026-06-15','status':'posted'}
items=[{'supplier_receipt_id':'receipt-fixture','item_type':'material','material_id':'76b1d649-b89a-46dd-81b1-9fe48496a918','quantity':10,'price':150},{'supplier_receipt_id':'receipt-fixture','item_type':'material','material_id':'0abe4466-9e1a-4c7b-a858-c3df647e9c95','quantity':20,'price':200}]
def run(browser,width):
 calls=[]
 def mock(route):
  req=route.request;u=urlparse(req.url)
  if u.netloc==urlparse(base).netloc:return route.continue_()
  if 'supabase.co' not in u.netloc:return route.abort()
  headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS','access-control-expose-headers':'content-range'}
  if req.method=='OPTIONS':return route.fulfill(status=204,headers=headers,body='')
  calls.append((req.method,u.path,u.query));q=parse_qs(u.query)
  if u.path.startswith('/auth/v1/user'):data=user
  elif u.path.startswith('/rest/v1/employees'):data=[emp]
  elif u.path.startswith('/rest/v1/user_profiles'):data=[{'role_code':'admin','role':'admin','is_active':True}]
  elif u.path.startswith('/rest/v1/supplier_receipts'):
   assert req.method=='GET';assert q.get('receipt_number')==['eq.ПР-000017'];assert q.get('receipt_date')==['eq.2026-06-15'];data=[] if width==320 else [receipt]
  elif u.path.startswith('/rest/v1/supplier_receipt_items'):
   assert req.method=='GET';assert q.get('supplier_receipt_id')==['eq.receipt-fixture'];data=items
  elif u.path.endswith('/garment-constructor-readonly'):data={'error':'private child bundle unavailable in fixture'}
  elif u.path.endswith('/edo-lite-upd'):data={'documents':[],'authorized':True,'expiresAt':'2099-01-01T00:00:00Z','authEnabled':False,'draftEnabled':False,'sendEnabled':False}
  elif u.path.endswith('/edo-lite-archive'):data={'readOnly':True,'complete':True,'documents':[],'results':{'incoming':{'complete':True,'startOffset':0}},'total':0,'needsOurSignature':0}
  elif u.path.endswith('/chz-intro-queue'):data={'queued':0,'awaitingSignature':0,'documents':[],'writeEnabled':False,'submitEnabled':False}
  elif u.path.endswith('/website-orders-readonly'):data={'ok':True,'orders':[]}
  else:data=[]
  return route.fulfill(status=200,headers=headers,content_type='application/json',body=json.dumps(data))
 ctx=browser.new_context(viewport={'width':width,'height':844},device_scale_factor=1,is_mobile=width<500,has_touch=width<500,service_workers='block',accept_downloads=True)
 ctx.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token',"+json.dumps(json.dumps(session))+");localStorage.setItem('erp:last-screen','production');")
 ctx.add_init_script("""(()=>{const sdk={CADESCOM_CADES_BES:1,CADESCOM_BASE64_TO_BINARY:1,CreateObjectAsync:async()=>{throw Error('No CryptoPro action permitted in jacket fixture')}};Object.defineProperty(window,'cadesplugin',{configurable:false,get:()=>sdk,set:()=>{}})})();""")
 ctx.route('**/*',mock);page=ctx.new_page();page.set_default_timeout(8500);errors=[];page.on('pageerror',lambda err:errors.append(str(err)))
 page.goto(base+'/erp/');page.get_by_role('button',name='Конструктор',exact=True).wait_for(timeout=25000);page.get_by_role('button',name='Конструктор',exact=True).click()
 gc=page.get_by_role('region',name='Конструктор одежды');gc.locator('select').first.select_option('jacket');jc=gc.get_by_role('region',name='Взрослая демисезонная куртка');jc.wait_for(timeout=15000)
 assert gc.locator('select').count()==1;assert jc.locator('.jc-parts figure').count()==7
 jc.get_by_text('Перед · 2 шт. (зеркально)',exact=True).wait_for();jc.get_by_text('Клапан (лицо + обтачка) · 4 шт.',exact=True).wait_for()
 jc.get_by_role('button',name='Увеличить Перед',exact=True).click();jc.get_by_role('region',name='Увеличенное лекало: Перед',exact=True).wait_for();jc.get_by_role('button',name='Закрыть',exact=True).click()
 jc.get_by_role('button',name='Подкладка · 7 деталей',exact=True).click();assert jc.locator('.jc-parts figure').count()==4
 jc.get_by_role('button',name='Верх · 15 деталей',exact=True).click()
 with page.expect_download() as event:jc.get_by_role('button',name='Скачать лекала и раскладку 1:1 SVG',exact=True).click()
 svg=Path(event.value.path()).read_text();assert 'width="163.7cm"' in svg and '100 x 100 mm' in svg and svg.count('<polygon ')==30
 def no_overflow():
  dims=gc.evaluate('e=>({width:e.clientWidth,scroll:e.scrollWidth,viewport:innerWidth,document:document.documentElement.scrollWidth})');assert dims['scroll']<=dims['width']+1,dims;assert dims['document']<=dims['viewport']+1,dims
 def snap(name):
  folder=os.environ.get('ERP_TEST_SCREENSHOTS')
  if folder:Path(folder).mkdir(parents=True,exist_ok=True);jc.screenshot(path=str(Path(folder)/f'{name}-{width}.png'))
 no_overflow();snap('patterns')
 gc.get_by_role('button',name='Раскладка стола',exact=True).click();jc.get_by_text('163,7 см',exact=True).wait_for();assert jc.locator('.jc-marker polygon').count()==15
 jc.get_by_role('checkbox',name='Показать швы и метки').check();assert jc.locator('.jc-marker polygon').count()==30
 jc.get_by_role('button',name='Увеличить схему',exact=True).click();no_overflow();jc.get_by_role('button',name='Свернуть схему',exact=True).click()
 widthInput=jc.get_by_label('Ширина верха, см',exact=True);widthInput.fill('181');assert jc.locator('.jc-marker').count()==0;widthInput.fill('150');assert jc.locator('.jc-marker').count()==1
 jc.get_by_role('button',name='Подкладка · 7 деталей',exact=True).click();jc.get_by_text('159,3 см',exact=True).wait_for();snap('layout');no_overflow()
 gc.get_by_role('button',name='Расход и себестоимость',exact=True).click();jc.locator('.gc-stats>div').filter(has_text='Переменная стоимость').wait_for();shell=jc.get_by_label('Верх, ₽/кг',exact=True);liner=jc.get_by_label('Флис, ₽/кг',exact=True)
 if width==320:
  jc.get_by_text('Проведённые позиции приёмки не подтверждены',exact=False).wait_for();assert shell.input_value()=='' and liner.input_value()==''
  shell.fill('150');liner.fill('200');jc.get_by_label('Верх, кг по приёмке',exact=True).fill('10');jc.get_by_label('Флис, кг по приёмке',exact=True).fill('20')
 else:
  jc.get_by_text('прочитаны две проведённые строки',exact=False).wait_for();assert shell.input_value()=='150' and liner.input_value()=='200'
 assert jc.get_by_text('2,36 м/кг',exact=False).count()>0;assert jc.get_by_text('молнии 50 см не подходят',exact=False).count()>0
 variable=jc.locator('.gc-stats>div').filter(has_text='Переменная стоимость').inner_text();assert '—' not in variable,variable
 jc.get_by_text('Операции и работа — предварительное время',exact=True).click();jc.get_by_label('Ставка, ₽/час',exact=True).fill('400');assert jc.locator('.gc-stats>div').filter(has_text='Переменная стоимость').inner_text()!=variable
 jc.get_by_text('Операции и работа — предварительное время',exact=True).click();no_overflow();snap('cost')
 gc.get_by_role('button',name='Лекала',exact=True).click();jc.get_by_text('Мерки условного образца, см',exact=True).click();jc.get_by_label('Обхват груди фигуры',exact=True).fill('102');jc.get_by_text('120,0 см',exact=True).wait_for();jc.get_by_role('button',name='Вернуть условный образец',exact=True).click();jc.get_by_text('118,0 см',exact=True).wait_for()
 gc.get_by_role('button',name='3D-примерка',exact=True).click();jc.get_by_text('Физическая 3D-симуляция этой куртки не проводилась',exact=False).wait_for();assert gc.locator('.gc-canvas').count()==0
 gc.locator('select').first.select_option('tshirt');assert gc.locator('select').count()==2;assert gc.get_by_role('button',name='Расход и себестоимость',exact=True).count()==0
 assert all(m=='GET' for m,p,q in calls if '/supplier_receipt' in p);assert len([x for x in calls if x[1].endswith('/supplier_receipts')])==1;assert not errors,errors
 ctx.close();print(f'PASS {width}px: actual constructor entry, editable pattern, shell and liner layout, SVG 1:1, private receipt/fallback, cost, no writes, child tab preserved')
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('ERP_TEST_CHROMIUM','/tmp/chromium'),args=['--no-sandbox'])
 for width in (320,390,1280):run(browser,width)
 browser.close()
server.shutdown()
