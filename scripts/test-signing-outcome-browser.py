"""ERP352 offline dashboard smoke. All remote requests fulfilled by mocks or blocked; no real signing."""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from urllib.parse import urlparse
import time,json,base64,os,hashlib
from playwright.sync_api import sync_playwright
DIST=Path(__file__).resolve().parent.parent/'dist'
server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=str(DIST)))
Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
uid='12345678-1234-1234-1234-123456789012'
user={'id':uid,'email':'test@example.invalid','aud':'authenticated','role':'authenticated','app_metadata':{'provider':'email'},'user_metadata':{},'created_at':'2026-01-01T00:00:00Z'}
token=lambda x:base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip('=')
jwt=token({'alg':'HS256','typ':'JWT'})+'.'+token({'sub':uid,'email':user['email'],'exp':int(time.time()+7200),'role':'authenticated','aud':'authenticated'})+'.mock'
session={'access_token':jwt,'refresh_token':'offline-mock','expires_at':int(time.time()+7200),'expires_in':7200,'token_type':'bearer','user':user}
emp={'id':'abcdefab-1234-1234-1234-123456789012','auth_user_id':uid,'full_name':'Fixture ERP','app_role':'admin','is_active':True,'role':'admin','payment_type':'piece','created_at':'2026-01-01T00:00:00Z','can_use_scanner':True,'can_view_dashboard':True,'can_manage_production':True,'can_manage_directories':True}
digest=lambda x:hashlib.sha256(json.dumps(x,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()
batch='96442ac3-0b1f-4dfb-906b-ec18050862a4'
row={'id':'b3774db1-ede4-4f60-b19c-b2eb0f70a7b5','date':'2026-11-16','reference':'Без номера','count':1,'totalMinor':0,'payloadHash':'1662c25a86f2637e24f7004a8e30e20ce840653bbb2cd44a7877eebed880e220','state':'prepared','externalId':None,'upstreamStatus':None}
proof='a'*64
util={'prepared':True,'signEnabled':False,'sendEnabled':False,'ownerInnHash':proof,'batch':{'id':batch,'proofHash':proof,'manifestHash':digest([batch,proof,[[row[k] for k in ['id','payloadHash','count','totalMinor','date','reference']]]]),'allocationDigest':digest([[row[k] for k in ['date','reference','count','payloadHash']]]),'documents':[row]}}
empty={'prepared':False,'signEnabled':False,'sendEnabled':False}
calls=[]
def mock(route):
 req=route.request;u=urlparse(req.url)
 if u.netloc==urlparse(base).netloc:return route.continue_()
 if 'supabase.co' not in u.netloc:return route.abort()
 headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'}
 if req.method=='OPTIONS':return route.fulfill(status=204,headers=headers,body='')
 if u.path.startswith('/auth/v1/user'):v=user
 elif u.path.startswith('/rest/v1/employees'):v=[emp]
 elif u.path.startswith('/rest/v1/user_profiles'):v=[{'role_code':'admin','role':'admin'}]
 elif u.path.endswith('/rest/v1/rpc/erp_is_admin'):v=True
 elif u.path.endswith('/chz-bini-black58-cohort'):
  action=json.loads(req.post_data or '{}').get('action');calls.append(action)
  if action=='withdrawal_grey56_util_sign_status':v=util
  elif action in ['withdrawal_sign_status','withdrawal_grey_draft_readback','withdrawal_grey_sign_status','withdrawal_grey_buyout_sign_status']:v=empty
  elif action=='capability':v={'readOnly':True,'withdrawalReviewReadOnly':True,'adultEconomicReview':False}
  elif 'sign_' in str(action) or 'prepare' in str(action):raise AssertionError('No signing or mutation in smoke')
  else:v={}
 elif u.path.endswith('/chz-intro-queue'):v={'queued':0,'awaitingSignature':0,'documents':[],'writeEnabled':False,'submitEnabled':False}
 elif u.path.endswith('/edo-lite-upd'):v={'documents':[],'draftEnabled':False,'sendEnabled':False}
 elif u.path.endswith('/ozon-order-sync'):v={'rows':[],'total':0,'fresh':True}
 elif u.path.endswith('/website-orders-readonly'):v={'ok':True,'orders':[]}
 elif u.path.endswith('/chz-fbo-introduction'):v={'documents':[]}
 elif u.path.endswith('/ozon-fbo-supply'):v={'ok':True,'data':[]}
 elif u.path.endswith('/yandex-badge-control'):v={'ok':True,'state':{'enabled':False,'publishEnabled':False,'effectiveSync':False,'effectivePublish':False,'canEnableSync':False,'canEnablePublish':False,'canDisableSync':True,'exposure':0,'unresolved':False,'reasons':[]}}
 elif u.path.endswith('/yandex-market-readonly'):v={'ok':True,'readOnly':True,'writes':False,'checkedAt':'2026-12-29T16:00:00Z','orders':[]}
 else:v=[]
 return route.fulfill(status=200,headers=headers,content_type='application/json',body=json.dumps(v))
with sync_playwright() as p:
 for width in (320,390):
  util.update(signEnabled=False,sendEnabled=False);row.update(state='prepared',externalId=None,upstreamStatus=None)
  browser=p.chromium.launch(executable_path=os.environ.get('ERP_TEST_CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--single-process'])
  context=browser.new_context(viewport={'width':width,'height':844},device_scale_factor=1,is_mobile=True,has_touch=True,service_workers='block')
  context.add_init_script("try{localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token',"+json.dumps(json.dumps(session))+");}catch{}")
  context.route('**/*',mock)
  page=context.new_page();errs=[];page.on('pageerror',lambda e:errs.append(str(e)))
  n=calls.count('withdrawal_grey56_util_sign_status')
  page.goto(base+'/erp/?erp_screen=dashboard')
  page.wait_for_selector("button[aria-label='Открыть меню']",timeout=30000)
  page.wait_for_selector('#app-splash',state='hidden',timeout=30000)
  q=page.get_by_role('region',name='На подпись',exact=True);q.wait_for(timeout=20000)
  header=q.locator('.signature-priority-header')
  if header.get_attribute('aria-expanded')=='false':header.click()
  page.wait_for_timeout(1000)
  panel=q.get_by_role('region',name='Подпись утилизации серой 56')
  assert panel.count()==0
  util.update(signEnabled=True,sendEnabled=True)
  page.evaluate("window.dispatchEvent(new Event('erp:historical-signature-updated'))")
  panel.wait_for(timeout=25000)
  q.get_by_text('Готово: 1 документ',exact=True).wait_for()
  assert panel.get_by_role('button',name='Подписать и отправить пакет').is_disabled()
  assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth+1')
  page.evaluate("window.dispatchEvent(new CustomEvent('erp:historical-signature-outcome',{detail:{variant:'util56',text:'Утилизация: подтверждён приём ГИС: 0 из 1; черновики: 1; Повторной отправки автоматически не будет.',error:true}}))")
  q.get_by_role('alert').get_by_text('Утилизация:',exact=False).wait_for()
  page.evaluate("window.dispatchEvent(new Event('erp:historical-signature-updated'))")
  page.wait_for_timeout(500)
  assert q.get_by_role('alert').get_by_text('Утилизация:',exact=False).count()==1
  row.update(state='confirmed',externalId='33333333-3333-4333-8333-333333333333',upstreamStatus='CHECKED_OK')
  page.evaluate("window.dispatchEvent(new Event('erp:historical-signature-updated'))")
  panel.wait_for(state='detached',timeout=15000)
  assert q.get_by_text('Готово: 1 документ',exact=True).count()==0
  assert q.get_by_role('alert').get_by_text('Утилизация:',exact=False).count()==1
  q.get_by_role('button',name='Закрыть результат').click()
  assert q.get_by_role('alert').get_by_text('Утилизация:',exact=False).count()==0
  assert all(e=='Плагин недоступен' for e in errs),errs
  assert calls.count('withdrawal_grey56_util_sign_status')-n<=5
  print(f'PASS {width}px ready one only, no duplicate status, no auto sign, removed on confirmed, no overflow')
  context.close();browser.close()
server.shutdown()
