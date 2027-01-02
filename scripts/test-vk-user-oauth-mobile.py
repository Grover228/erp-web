"""Offline exact-origin VK ID redirect, callback popup, and ERP admin flow. All remote HTTP mocked."""
from pathlib import Path
from urllib.parse import urlparse,parse_qs,urlencode
from playwright.sync_api import sync_playwright
import json,base64,time,os,mimetypes,subprocess
DIST=Path(__file__).resolve().parent.parent/'dist'
CALLBACK=subprocess.check_output(['node','--input-type=module','-e',"import {GET} from './api/vk-oauth-callback.js'; console.log(await GET(new Request('https://streetstream.ru/api/vk-oauth-callback')).text())"],cwd=DIST.parent,text=True)
ORIGIN='https://streetstream.ru'; app=55009197; group=235899081
uid='12345678-1234-1234-1234-123456789012'; groupMeta={'id':'11111111-1111-1111-1111-111111111111','communityId':group,'screenName':'streetstream13','name':'СТРИТСТРИМ','permissionsMask':134623237,'verifiedAt':'2026-12-30T17:30:00Z'}
user={'id':uid,'email':'test@example.invalid','aud':'authenticated','role':'authenticated','app_metadata':{'provider':'email'},'user_metadata':{},'created_at':'2026-01-01T00:00:00Z'}
enc=lambda x:base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip('=')
jwt=enc({'alg':'HS256','typ':'JWT'})+'.'+enc({'sub':uid,'email':user['email'],'exp':int(time.time()+7200),'role':'authenticated','aud':'authenticated'})+'.mock'
session={'access_token':jwt,'refresh_token':'offline-mock','expires_at':int(time.time()+7200),'expires_in':7200,'token_type':'bearer','user':user}
emp={'id':'abcdefab-1234-1234-1234-123456789012','auth_user_id':uid,'full_name':'Fixture ERP','app_role':'admin','is_active':True,'role':'admin','payment_type':'piece','created_at':'2026-01-01T00:00:00Z','can_use_scanner':True,'can_view_dashboard':True,'can_manage_production':True,'can_manage_directories':True}
enabled=False;connected=False;reject=True;role='admin';calls=[];expired=False;refresh_state='available';refresh_rejected=False
state='A'*43;challenge='B'*43;code='SYNTHETIC_CODE_123';device='mock-device'
def mock(route):
 global connected,expired,refresh_state
 req=route.request;u=urlparse(req.url)
 if u.netloc=='streetstream.ru':
  if u.path=='/api/vk-oauth-callback':
   assert parse_qs(u.query)=={'code':[code],'state':[state],'device_id':[device]}
   return route.fulfill(status=200,content_type='text/html; charset=utf-8',body=CALLBACK)
  p=(DIST/(u.path.lstrip('/')+('index.html' if u.path.endswith('/') else ''))).resolve()
  if not p.is_relative_to(DIST.resolve()) or not p.is_file():return route.fulfill(status=404,body='Not Found')
  return route.fulfill(status=200,path=p,content_type=mimetypes.guess_type(str(p))[0] or 'application/octet-stream')
 if u.netloc=='id.vk.ru':
  assert u.path=='/authorize'
  p=parse_qs(u.query)
  assert p['client_id']==[str(app)] and p['scope']==['wall photos groups'] and p['redirect_uri']==[ORIGIN+'/api/vk-oauth-callback']
  assert p['state']==[state] and p['code_challenge']==[challenge] and p['code_challenge_method']==['s256']
  calls.append('mock-authorize')
  return route.fulfill(status=200,content_type='text/html',body='<p>Offline VK consent simulator</p>')
 if 'supabase.co' not in u.netloc:return route.abort()
 headers={'access-control-allow-origin':ORIGIN,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'}
 if req.method=='OPTIONS':return route.fulfill(status=204,headers=headers,body='')
 b=json.loads(req.post_data or '{}');action=b.get('action')
 if u.path.startswith('/auth/v1/user'):v=user
 elif u.path.startswith('/rest/v1/employees'):v=[{**emp,'app_role':role,'role':role}]
 elif u.path.startswith('/rest/v1/user_profiles'):v=[{'role_code':role,'role':role}]
 elif u.path.endswith('/rest/v1/rpc/erp_is_admin'):v=role=='admin'
 elif u.path.endswith('/ozon-api-connections') and parse_qs(u.query).get('route')==['vk-connection']:v={'ok':True,'readOnly':True,'configured':True,'connection':groupMeta}
 elif u.path.endswith('/ozon-api-connections') and parse_qs(u.query).get('route')==['vk-user-oauth']:
  assert role=='admin';calls.append(action)
  m={'userId':123,'active':not expired and refresh_state=='available','needsRefresh':expired,'refreshState':refresh_state,'expiresAt':'2026-12-31T19:00:00Z','scopes':['wall','photos','groups'],'settingsRead':'unsupported'} if connected else None
  if action=='status':assert b=={'action':'status'};v={'ok':True,'enabled':enabled,'appId':app,'groupId':group,'connection':m,'publicationEnabled':False}
  elif action=='begin':
   assert enabled and b=={'action':'begin'}
   v={'ok':True,'publicationEnabled':False,'authorizationUrl':'https://id.vk.ru/authorize?'+urlencode({'client_id':app,'redirect_uri':ORIGIN+'/api/vk-oauth-callback','scope':'wall photos groups','response_type':'code','state':state,'code_challenge':challenge,'code_challenge_method':'s256'})}
  elif action=='finish':
   assert b=={'action':'finish','state':state,'code':code,'device_id':device}
   if reject:return route.fulfill(status=422,headers=headers,content_type='application/json',body=json.dumps({'ok':False,'code':'provider_rejected','stage':'api_permissions','providerCode':5,'raw':'MUST_NOT_SHOW'}))
   connected=True;v={'ok':True,'connected':True,'publicationEnabled':False}
  elif action=='refresh':
   assert b=={'action':'refresh'} and connected and expired and refresh_state=='available'
   if refresh_rejected:
    refresh_state='reauth_required'
    return route.fulfill(status=422,headers=headers,content_type='application/json',body=json.dumps({'ok':False,'code':'reauth_required','stage':'refresh_exchange','providerCode':'invalid_grant','raw':'MUST_NOT_SHOW'}))
   expired=False;v={'ok':True,'connection':{**m,'active':True,'needsRefresh':False},'refreshed':True,'publicationEnabled':False}
  elif action=='probe_publish':v={'ok':True,'wallRead':{'status':'supported'},'wallPhotoUploadServer':{'status':'supported'},'publicationEnabled':False,'postingVerified':False}
  elif action=='cancel':v={'ok':True,'cancelled':True,'publicationEnabled':False}
  else:raise AssertionError(action)
 elif u.path.endswith('/chz-intro-queue'):v={'queued':0,'awaitingSignature':0,'documents':[],'writeEnabled':False,'submitEnabled':False}
 elif u.path.endswith('/edo-lite-upd'):v={'documents':[],'draftEnabled':False,'sendEnabled':False}
 else:v=[]
 return route.fulfill(status=200,headers=headers,content_type='application/json',body=json.dumps(v))
def open_browser(p,width):
 browser=p.chromium.launch(executable_path=os.environ.get('ERP_TEST_CHROMIUM'),args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--single-process'])
 context=browser.new_context(viewport={'width':width,'height':844},device_scale_factor=1,is_mobile=True,has_touch=True,service_workers='block')
 context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");")
 context.route('**/*',mock)
 page=context.new_page();return browser,context,page
with sync_playwright() as p:
 for width in (320,390):
  enabled=False;connected=False;reject=True;role='admin';calls.clear();expired=False;refresh_state='available';refresh_rejected=False
  browser,context,page=open_browser(p,width);page.goto(ORIGIN+'/erp/?erp_screen=connections')
  panel=page.get_by_role('region',name='Подключения');panel.wait_for(timeout=25000)
  panel.get_by_role('button',name='ВКонтакте',exact=False).click()
  oauth=panel.get_by_label('Личный аккаунт VK для публикаций')
  oauth.get_by_text('Ожидаем подтверждения прав приложения VK',exact=False).wait_for(timeout=25000)
  button=oauth.get_by_role('button',name='Подключить личный аккаунт ВКонтакте')
  assert button.is_disabled() and calls==['status']
  enabled=True
  oauth.get_by_role('button',name='Проверить статус личного аккаунта').click()
  oauth.get_by_text('Личный аккаунт не подключён',exact=True).wait_for(timeout=25000);assert button.is_enabled()
  with page.expect_popup() as pop:button.click()
  popup=pop.value
  popup.get_by_text("Offline VK consent simulator").wait_for(timeout=15000)
  popup.goto(ORIGIN+'/api/vk-oauth-callback?'+urlencode({'code':code,'state':state,'device_id':device}),wait_until="commit")
  oauth.get_by_text('VK не подтвердил вход. Этап: разрешения VK API. Код VK: 5.',exact=True).wait_for(timeout=15000)
  assert 'MUST_NOT_SHOW' not in page.locator('body').inner_text()
  oauth.get_by_role('button',name='Проверить статус личного аккаунта').click()
  oauth.get_by_text('VK не подтвердил вход. Этап: разрешения VK API. Код VK: 5.',exact=True).wait_for(timeout=15000)
  page.reload();panel=page.get_by_role('region',name='Подключения');panel.wait_for(timeout=25000);panel.get_by_role('button',name='ВКонтакте',exact=False).click();oauth=panel.get_by_label('Личный аккаунт VK для публикаций')
  oauth.get_by_text('VK не подтвердил вход. Этап: разрешения VK API. Код VK: 5.',exact=True).wait_for(timeout=15000)
  reject=False;button=oauth.get_by_role('button',name='Подключить личный аккаунт ВКонтакте')
  with page.expect_popup() as pop:button.click()
  popup=pop.value;popup.get_by_text('Offline VK consent simulator').wait_for(timeout=15000)
  popup.goto(ORIGIN+'/api/vk-oauth-callback?'+urlencode({'code':code,'state':state,'device_id':device}),wait_until='commit')
  try:oauth.get_by_text('Личный аккаунт проверен и сохранён.',exact=False).wait_for(timeout=15000)
  except Exception:
   print('MOCK ACTIONS',calls,'UI',oauth.inner_text(), 'POPUP CLOSED',popup.is_closed(),flush=True)
   if not popup.is_closed():print('POPUP URL',popup.url,'POPUP TEXT',popup.locator('body').inner_text(),flush=True)
   raise
  oauth.get_by_text('Авторизация проверена',exact=True).wait_for(timeout=25000)
  assert calls.count('begin')==2 and calls.count('finish')==2 and calls.count('mock-authorize')==2
  assert not any(x in page.locator('body').inner_text() for x in [code,device])
  assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth+1')
  assert connected
  oauth.get_by_role('button',name='Проверить стену и загрузку фото').click();oauth.get_by_text('Чтение стены: Доступно',exact=True).wait_for(timeout=15000);oauth.get_by_text('Сервер загрузки фото: Доступно',exact=True).wait_for(timeout=15000);assert calls.count('probe_publish')==1
  oauth.get_by_text('Чтение настроек сообщества недоступно в VK API.',exact=False).wait_for(timeout=15000)
  expired=True
  oauth.get_by_role('button',name='Проверить статус личного аккаунта').click()
  oauth.get_by_text('Срок ключа истёк; доступно обновление',exact=True).wait_for(timeout=15000)
  assert calls.count('refresh')==0
  oauth.get_by_role('button',name='Обновить авторизацию VK').click()
  oauth.get_by_text('Авторизация обновлена. Публикации не включены.',exact=True).wait_for(timeout=15000)
  oauth.get_by_text('Авторизация проверена',exact=True).wait_for(timeout=15000);assert calls.count('refresh')==1
  expired=True;refresh_rejected=True
  oauth.get_by_role('button',name='Проверить статус личного аккаунта').click()
  oauth.get_by_role('button',name='Обновить авторизацию VK').click()
  oauth.get_by_text('Нужен повторный вход в VK',exact=True).wait_for(timeout=15000)
  assert oauth.get_by_role('button',name='Обновить авторизацию VK').count()==0
  assert oauth.get_by_role('button',name='Проверить стену и загрузку фото').count()==0
  assert oauth.get_by_role('button',name='Подключить личный аккаунт ВКонтакте').is_enabled()
  assert calls.count('refresh')==2 and 'MUST_NOT_SHOW' not in page.locator('body').inner_text()
  assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth+1')
  context.close();browser.close()
  print(f'PASS {width}px disabled gate, exact mock VK popup/callback, one failure persisted and one success, refresh success/failure, no redundant renewal, no credentials rendered, no overflow')
