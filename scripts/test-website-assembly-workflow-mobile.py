"""Offline mobile smoke test. Run after npm run build with Python playwright + Chromium.
All external HTTP is mocked; no actual ERP/Ozon reads or writes occur.
"""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from urllib.parse import urlparse, parse_qs
import time, json, base64, os
from playwright.sync_api import sync_playwright

DIST=Path(__file__).resolve().parent.parent/"dist"
server=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(DIST)))
Thread(target=server.serve_forever,daemon=True).start()
base=f"http://127.0.0.1:{server.server_port}"
uid="12345678-1234-1234-1234-123456789012"
user={"id":uid,"email":"example@erp.test","aud":"authenticated","role":"authenticated","app_metadata":{"provider":"email"},"user_metadata":{},"created_at":"2026-01-01T00:00:00Z"}
token=lambda obj:base64.urlsafe_b64encode(json.dumps(obj).encode()).decode().rstrip("=")
jwt=token({"alg":"HS256","typ":"JWT"})+"."+token({"sub":uid,"email":user["email"],"exp":int(time.time()+7200),"role":"authenticated","aud":"authenticated"})+".test"
session={"access_token":jwt,"refresh_token":"fake-refresh","expires_at":int(time.time()+7200),"expires_in":7200,"token_type":"bearer","user":user}
emp={"id":"abcdefab-1234-1234-1234-123456789012","auth_user_id":uid,"full_name":"Тест ERP","app_role":"admin","is_active":True,"role":"admin","payment_type":"piece","created_at":"2026-01-01T00:00:00Z","can_use_scanner":True,"can_view_dashboard":True,"can_manage_production":True,"can_manage_directories":True}
paths=[]
state={"pending":False,"label":"Демо обработан","approved":False,"assembly":"new","actions":[]}
status_id="00000000-0000-0000-0000-000000000011"
def mock(route):
    req=route.request; url=urlparse(req.url)
    if url.netloc==urlparse(base).netloc: return route.continue_()
    if "supabase.co" not in url.netloc: return route.abort()
    paths.append((req.method,url.path))
    headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}
    if req.method=="OPTIONS": return route.fulfill(status=204,headers=headers,body="")
    if url.path.startswith("/auth/v1/user"): data=user
    elif url.path.startswith("/rest/v1/employees"): data=[emp]
    elif url.path.startswith("/rest/v1/user_profiles"): data=[{"role_code":"admin","role":"admin"}]
    elif url.path.endswith('/erp_is_admin'): data=True
    elif url.path.startswith('/rest/v1/status_categories'): data=[{'id':'00000000-0000-0000-0000-000000000010'}]
    elif url.path.startswith('/rest/v1/statuses'): data=[{'id':status_id,'code':'test_stock_issued','name':state['label'],'color':'#15803d','sort_order':100},{'id':'00000000-0000-0000-0000-000000000012','code':'new','name':'Новый','color':'#2563eb','sort_order':10}]
    elif url.path.endswith('/update_website_status_label'):
        body=req.post_data_json;assert body['p_id']==status_id;state['label']=body['p_name'];data=True
    elif url.path.endswith('/website-orders-assembly'):
        payload=req.post_data_json;assert set(payload)=={'action','externalId'};assert payload['externalId']=='8945e703-3238-41b0-9b6b-c67d5c142f77';assert state['pending'] and state['approved'];act=payload['action'];expected={'reserve':('new','in_assembly'),'assemble':('in_assembly','assembled'),'cancel':('assembled','cancelled')}[act];assert state['assembly']==expected[0];state['assembly']=expected[1];state['actions'].append(act);data={'ok':True,'status':state['assembly'],'replayed':False}
    elif url.path.endswith('/website-orders-readonly'): data={"ok":True,"orders":[{"externalId":"8945e703-3238-41b0-9b6b-c67d5c142f77","source":"website","test":True,"status":"test_draft","createdAt":"2026-12-24T13:21:46Z","goodsKopecks":13900,"deliveryKopecks":9500,"totalKopecks":23400,"items":[{"id":"wipes-3","quantity":1}],"pickupAddress":"Тестовый пункт","stockIssueStatus":"not_processed" if state["pending"] else "completed","assemblyStatus":state["assembly"] if state["pending"] else "test_stock_issued","canAssemble":state["approved"] if state["pending"] else False}]}
    elif url.path.startswith("/rest/v1/colors"): data=[{"id":"example-color","name":"Белый (тест)","hex":"#ffffff","is_active":True}]
    elif url.path.endswith("/chz-working-connection"): data={"configured":False,"omsIdHint":None,"connectionHint":None,"gis":{"active":False,"expiresAt":None},"suz":{"active":False,"expiresAt":None,"lastPingOk":None}}
    elif url.path.endswith("/chestny-znak-auth"): data={"configured":False,"connected":False,"gisConnected":False,"expiresAt":None}
    else: data=[]
    return route.fulfill(status=200,content_type="application/json",headers=headers,body=json.dumps(data))



with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM"),args=["--no-sandbox","--disable-gpu"])
 for width in [320,390]:
  state.update({'pending':False,'approved':False,'assembly':'new','actions':[]})
  context=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=True,has_touch=True,service_workers="block")
  context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");")
  context.route("**/*",mock);page=context.new_page();page.goto(base+'/erp/');page.wait_for_selector("button[aria-label='Открыть меню']",timeout=25000);page.wait_for_selector('#app-splash',state='hidden',timeout=25000)
  page.get_by_role('button',name='Открыть меню').click();page.locator('aside button').filter(has_text='Сайт').first.click();page.get_by_text('Демо обработан',exact=True).wait_for(timeout=10000)
  assert page.get_by_role('button',name='Принять в сборку').count()==0
  state['pending']=True;page.get_by_role('button',name='Обновить').click();page.get_by_text('Новый',exact=True).wait_for();assert page.get_by_role('button',name='Принять в сборку').count()==0
  state['approved']=True;page.get_by_role('button',name='Обновить').click();page.get_by_role('button',name='Принять в сборку').wait_for();page.get_by_role('button',name='Принять в сборку').click();page.get_by_text('В сборке',exact=True).wait_for();page.get_by_role('button',name='Собран',exact=True).click();page.get_by_text('Собран',exact=True).wait_for();assert page.get_by_role('button',name='Передан в доставку').count()==0;page.get_by_role('button',name='Отменить сборку').click();page.get_by_text('Отменён',exact=True).wait_for();assert state['actions']==['reserve','assemble','cancel'];assert page.get_by_role('button',name='Принять в сборку').count()==0
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');print(width,'PASS: completed no repeat; unauthorized no action; exact action chain reserve/assemble/cancel; no fictitious shipping')
  page.get_by_role('button',name='Открыть меню').click();page.locator('aside button').filter(has_text='Дашборд').first.click();page.locator('[data-dashboard-block="website-orders"]').wait_for();assert page.locator('[data-dashboard-block="signature"]').count()==1;print(width,'PASS: dashboard reuses website panel, signature queue retained');context.close()
 browser.close()
server.shutdown()
