"""Offline actual ERP entry-point checks. Browser routes ALL external HTTP to synthetic fixtures.
No live ERP/CryptoPro/authentication/document actions.
"""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from threading import Thread
from urllib.parse import urlparse
import time,json,base64,os
from playwright.sync_api import sync_playwright
DIST=Path(__file__).resolve().parent.parent/"dist"
server=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(DIST)))
Thread(target=server.serve_forever,daemon=True).start()
base=f"http://127.0.0.1:{server.server_port}"
uid="12345678-1234-1234-1234-123456789012"
user={"id":uid,"email":"example@erp.test","aud":"authenticated","role":"authenticated","app_metadata":{"provider":"email"},"user_metadata":{},"created_at":"2026-01-01T00:00:00Z"}
tok=lambda obj:base64.urlsafe_b64encode(json.dumps(obj).encode()).decode().rstrip("=")
jwt=tok({"alg":"HS256","typ":"JWT"})+"."+tok({"sub":uid,"email":user["email"],"exp":int(time.time()+7200),"role":"authenticated","aud":"authenticated"})+".test"
session={"access_token":jwt,"refresh_token":"fake-refresh","expires_at":int(time.time()+7200),"expires_in":7200,"token_type":"bearer","user":user}
emp={"id":"abcdefab-1234-1234-1234-123456789012","auth_user_id":uid,"full_name":"Тест ERP","app_role":"admin","is_active":True,"role":"admin","payment_type":"piece","created_at":"2026-01-01T00:00:00Z","can_use_scanner":True,"can_view_dashboard":True,"can_manage_production":True,"can_manage_directories":True}
import subprocess
raw=subprocess.check_output(["node","--input-type=module","-e","import {fixture,fixtureNew} from './scripts/black58-cohort-ui.test.mjs'; console.log('FIXTURE:'+JSON.stringify({58:fixture(),54:fixtureNew(54),56:fixtureNew(56)}))"],cwd=DIST.parent,text=True)
fixture=json.loads(next(x[8:] for x in raw.splitlines() if x.startswith('FIXTURE:')))
def run(browser,width,mode):
 enabled=mode!="denied"
 state={"calls":[],"checks":{54:0,56:0,58:0}}
 def mock(route):
  req=route.request;url=urlparse(req.url)
  if url.netloc==urlparse(base).netloc:return route.continue_()
  if "supabase.co" not in url.netloc:return route.abort()
  headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}
  if req.method=="OPTIONS":return route.fulfill(status=204,headers=headers,body="")
  body=json.loads(req.post_data or "{}");action=body.get("action");status=200
  if url.path.startswith("/auth/v1/user"):data=user
  elif url.path.startswith("/rest/v1/employees"):data=[emp]
  elif url.path.startswith("/rest/v1/user_profiles"):data=[{"role_code":"admin","role":"admin","is_active":True}]
  elif url.path.endswith("/chz-bini-black58-cohort"):
   state["calls"].append(action)
   assert action in ("capability","check_black54_cohort","check_black56_cohort","check_black58_cohort") and set(body)=={"action"}
   if action=="capability":
    data={"readOnly":True,"enabled":enabled,"article":"bini-black-58"}
    if mode=="v2":data["articles"]=["bini-black-54","bini-black-56","bini-black-58"]
   else:
    size=int(action[11:13]);state["checks"][size]+=1
    data=fixture[str(size)] if state["checks"][size]==1 else fixture["54"] if size==56 else {**fixture[str(size)],"discovery":999}
  elif url.path.endswith("/chestny-znak-auth"):data={"configured":True,"connected":True,"expiresAt":"2099-01-01T00:00:00Z","apiVersion":"v3","gisConnected":True,"gisExpiresAt":"2099-01-01T00:00:00Z"}
  elif url.path.endswith("/chz-working-connection"):data={"configured":True,"gis":{"active":True,"expiresAt":"2099-01-01T00:00:00Z"},"suz":{"active":True}}
  else:data=[]
  return route.fulfill(status=status,headers=headers,content_type="application/json",body=json.dumps(data))
 context=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=width<500,has_touch=width<500,service_workers="block")
 context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token',"+json.dumps(json.dumps(session))+");localStorage.setItem('erp:last-screen','chestny-znak');")
 context.route("**/*",mock);page=context.new_page();page.goto(base+"/erp/")
 page.wait_for_selector("button[aria-label='Профиль пользователя']",timeout=25000)
 nav=page.get_by_role("navigation",name="Честный ЗНАК");nav.get_by_role("button",name="Реестр кодов",exact=True).click()
 page.wait_for_function("document.querySelector('[aria-label=\"Реестр кодов маркировки\"]')!==null")
 if enabled:
  region=page.get_by_role('region',name='История чёрных бини 58');region.wait_for(timeout=25000)
  assert sum(state["checks"].values())==0,"automatic provider request"
  old=region.get_by_role('button',name='Проверить историю чёрных бини 58')
  if mode=="v2":
   extra=region.get_by_role('region',name='История чёрных бини 54 и 56')
   extra.wait_for(timeout=10000)
   for size in (54,56):
    extra.get_by_role('button',name=f'Проверить историю чёрных бини {size}').click()
    r=extra.get_by_role('article',name=f'Результат сверки {size}')
    r.get_by_text('Текущий объём проверен точными ответами',exact=True).wait_for(timeout=25000)
    assert state["checks"][size]==1
    if size==54:assert r.get_by_text("Поставка Москва: исключено",exact=False).count()==1
    else:assert not r.get_by_text("Поставка Москва: исключено",exact=False).count()
    assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth+1'),"overflow"
   assert state["checks"][58]==0 and state["calls"]==["capability","check_black54_cohort","check_black56_cohort"]
   extra.get_by_role('button',name='Проверить историю чёрных бини 56').click()
   extra.get_by_text('56: Ответ по этому размеру не прошёл сверку.',exact=False).wait_for(timeout=25000)
   assert extra.get_by_role('article',name='Результат сверки 54').count()==1
   assert extra.get_by_role('article',name='Результат сверки 56').count()==0
  else:
   assert not region.get_by_role('region',name='История чёрных бини 54 и 56').count()
  old.click()
  region.get_by_text('Партия 1–23 декабря:',exact=False).wait_for(timeout=25000)
  assert state["checks"][58]==1
  assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth+1'),"overflow"
 else:
  page.wait_for_timeout(1000)
  assert state['calls']==['capability'] and not page.get_by_role('region',name='История чёрных бини 58').count()
 context.close();print(f'PASS {width}px mode={mode}: actual ERP registry entry, no automatic action, aggregate and invalid response, no overflow, mocked only')
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox"])
 for width in (320,390,1280):run(browser,width,'v2')
 run(browser,390,'v1');run(browser,390,'denied');browser.close()
server.shutdown()
