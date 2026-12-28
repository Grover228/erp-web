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

refs=json.loads('[{"type":"jacket","height":null,"article":"JACKET-DEMI-DRAFT-V1","product_id":"638a9fdb-a2a2-4d8a-aea7-c5f6aa62bfba","card_id":"760ef300-c009-489a-8d7c-c98d8c60428f"},{"type":"shirt","height":"110","article":"TSHIRT-KIDS-DRAFT-110","product_id":"cd8f7e9f-6ae2-450c-8745-e68a761ea19b","card_id":"943d2829-acc5-4cc9-a964-f5bd50f8f30c"},{"type":"shorts","height":"110","article":"SHORTS-KIDS-DRAFT-110","product_id":"4fff0390-66ff-4d58-bfe1-792b2a40da50","card_id":"0be30208-b724-440e-a308-f9d378950b67"},{"type":"shirt","height":"116","article":"TSHIRT-KIDS-DRAFT-116","product_id":"5d53276a-8f28-44ea-af3a-3f53bc6d9cd3","card_id":"5f63bd9d-4551-46a2-afde-04219aa895ff"},{"type":"shorts","height":"116","article":"SHORTS-KIDS-DRAFT-116","product_id":"02fa582d-1c51-4ec7-a7de-c826e1bd83e3","card_id":"96cf97c7-57de-440c-8f38-787b50901bc8"},{"type":"shirt","height":"122","article":"TSHIRT-KIDS-DRAFT-122","product_id":"7d276ff8-8339-42eb-94a6-fd87f7527525","card_id":"b96d6717-1491-40e7-ac52-665d6d4c872c"},{"type":"shorts","height":"122","article":"SHORTS-KIDS-DRAFT-122","product_id":"38f71f35-7fad-4cac-a2ee-aba91bed9cd8","card_id":"734c3618-f8c6-44ed-82c5-1bc45c54e136"}]')
refs={d['card_id']:d for d in refs}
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
  elif u.path.startswith('/rest/v1/tech_card_operations') and 'tech_card_id' in q:
   assert req.method=='GET';k=q.get('tech_card_id',[''])[0][3:];d=refs[k]
   if d['type']=='jacket':names=['Раскрой','Карман и клапан ×2','Сборка верха и рукавов','Капюшон и люверсы','Сборка подкладки','Молния и шнур','Соединение верха и подкладки','Упаковка'];times=[6,9,13,8,12,9,12,7];prices=[35,52.5,75.83,46.67,70,52.5,70,40.83];baseline=[12,12,18,10,18,12,16,8]
   elif d['type']=='shirt':names=['Футболка: '+x for x in ['раскрой','плечевые швы','горловина','втачивание рукавов','боковые швы','подгибка низа и рукавов','контроль и упаковка']];times=[1.5,.8,1.4,1.4,1.3,2.1,1];prices=[10,5,8,8,8,11,5];baseline=None
   else:names=['Шорты: '+x for x in ['раскрой','соединение деталей','шаговые и боковые швы','цельнокроеный пояс, вставка резинки','подгибка низа','контроль и упаковка']];times=[1.5,2,2,1.7,1.2,1];prices=[10,12,12,10,6,5];baseline=None
   data=[{'id':'fixture-op-'+str(i),'tech_card_id':k,'sort_order':i+1,'operation_name':name,'planned_time_min':times[i],'price':prices[i],'comment':f'исходная оценка {baseline[i]} мин' if baseline else 'fixture'} for i,name in enumerate(names)]
  elif u.path.startswith('/rest/v1/tech_card_materials') and 'tech_card_id' in q:
   assert req.method=='GET';k=q.get('tech_card_id',[''])[0][3:];d=refs[k];data=[{'id':'fixture-mat','tech_card_id':k,'material_id':'fixture-material','quantity':.195,'materials':{'name':'Кулирка','production_unit':{'name':'Погонный метр'}},'comment':'Черновик'}] if d['type']=='shorts' else []
  elif u.path.startswith('/rest/v1/tech_card_consumables') and 'tech_card_id' in q:
   assert req.method=='GET';k=q.get('tech_card_id',[''])[0][3:];d=refs[k];data=[{'id':'fixture-con','tech_card_id':k,'consumable_id':'fixture-consumable','quantity':.5,'consumables':{'name':'Резинка','units':{'name':'Метр'}},'comment':'Черновик'}] if d['type']=='shorts' else []
  elif u.path.startswith('/rest/v1/tech_cards') and 'id' in q:
   assert req.method=='GET';k=q['id'][0][3:];d=refs[k];data=[{'id':k,'product_id':d['product_id'],'name':'Техкарта '+d['article'],'is_active':False,'version':1,'comment':'Черновик','products':{'id':d['product_id'],'name':d['article'],'article':d['article'],'is_active':False,'item_id':None,'gtin':None,'default_price':None}}]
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
 gc.get_by_role('button',name='Техкарта',exact=True).click();draft=jc.get_by_role('region',name='Проект техкарты');draft.get_by_text('76 мин',exact=True).wait_for();draft.get_by_text('106 мин',exact=True).wait_for();assert draft.get_by_text('8. Упаковка',exact=True).count()==1;no_overflow();snap('tech')
 with page.expect_download() as event:draft.get_by_role('button',name='Скачать проект техкарты (JSON)',exact=True).click()
 payload=json.loads(Path(event.value.path()).read_text());assert payload['is_active']==False and len(payload['tech_card_operations'])==8 and payload['productionReady']==False
 draft.get_by_role('button',name='Редактировать техкарту ERP',exact=True).click();page.get_by_text('Черновая техкарта · неактивна',exact=True).wait_for();assert page.get_by_text('Создать техкарту',exact=True).count()==0;assert page.get_by_text('Редактировать список операций',exact=True).count()==0;page.get_by_role('button',name='×',exact=True).last.click();draft.get_by_text('76 мин',exact=True).wait_for()
 gc.get_by_role('button',name='Лекала',exact=True).click();jc.get_by_text('Мерки условного образца, см',exact=True).click();jc.get_by_label('Обхват груди фигуры',exact=True).fill('102');jc.get_by_text('120,0 см',exact=True).wait_for();jc.get_by_role('button',name='Вернуть условный образец',exact=True).click();jc.get_by_text('118,0 см',exact=True).wait_for()
 gc.get_by_role('button',name='3D-примерка',exact=True).click();jc.get_by_text('Физическая 3D-симуляция этой куртки не проводилась',exact=False).wait_for();assert gc.locator('.gc-canvas').count()==0
 gc.locator('select').first.select_option('tshirt');assert gc.locator('select').count()==2;assert gc.get_by_role('button',name='Расход и себестоимость',exact=True).count()==0
 gc.get_by_role('button',name='Техкарта',exact=True).click();shirt=gc.get_by_role('region',name='Проект техкарты');shirt.get_by_text('55 ₽',exact=True).wait_for();shirt.get_by_text('7. Футболка: контроль и упаковка',exact=True).wait_for();assert shirt.get_by_text('8. Шорты',exact=False).count()==0;no_overflow()
 gc.locator('select').nth(1).select_option('110');shirt.get_by_text('Техкарта футболки, рост 110',exact=True).wait_for();shirt.get_by_text('55 ₽',exact=True).wait_for();no_overflow()
 gc.locator('select').first.select_option('shorts');shorts=gc.get_by_role('region',name='Проект техкарты');shorts.get_by_text('Техкарта шорт, рост 110',exact=True).wait_for();shorts.get_by_text('9,4 мин',exact=True).wait_for();shorts.get_by_text('55 ₽',exact=True).wait_for();shorts.get_by_text('6. Шорты: контроль и упаковка',exact=True).wait_for();no_overflow()
 assert all(m=='GET' for m,p,q in calls if '/supplier_receipt' in p or '/tech_card' in p);assert len([x for x in calls if x[1].endswith('/supplier_receipts')])==1;assert not errors,errors
 ctx.close();print(f'PASS {width}px: actual constructor entry, editable pattern, shell and liner layout, SVG 1:1, private receipt/fallback, cost, no writes, child tab preserved')
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('ERP_TEST_CHROMIUM','/tmp/chromium'),args=['--no-sandbox'])
 for width in (320,390,1280):run(browser,width)
 browser.close()
server.shutdown()
