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
role="admin"
def mock(route):
 req=route.request;url=urlparse(req.url)
 if url.netloc==urlparse(base).netloc:return route.continue_()
 if "supabase.co" not in url.netloc:return route.abort()
 headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}
 if req.method=="OPTIONS":return route.fulfill(status=204,headers=headers,body="")
 if url.path.startswith("/auth/v1/user"):data=user
 elif url.path.startswith("/rest/v1/employees"):data=[{**emp,"app_role":role,"role":role}]
 elif url.path.startswith("/rest/v1/user_profiles"):data=[{"role_code":role,"role":role}]
 elif url.path.endswith("/yandex-badge-control"):
  assert json.loads(req.post_data or "{}").get("action")=="status"
  data={"ok":True,"state":{"enabled":False,"publishEnabled":False,"effectiveSync":False,"effectivePublish":False,"canEnableSync":False,"canEnablePublish":False,"canDisableSync":True,"exposure":0,"unresolved":False,"reasons":[]}}
 elif url.path.endswith("/chz-fbo-introduction"):data={"documents":[]}
 elif url.path.endswith("/ozon-fbo-supply"):data={"ok":True,"data":[]}
 elif url.path.endswith("/edo-lite-upd"):data={"documents":[],"draftEnabled":False,"sendEnabled":False}
 elif url.path.endswith("/chz-intro-queue"):data={"queued":0,"awaitingSignature":0,"documents":[],"writeEnabled":False,"submitEnabled":False}
 elif url.path.endswith("/ozon-order-sync"):data={"rows":[],"total":0,"fresh":True}
 else:data=[]
 return route.fulfill(status=200,headers=headers,content_type="application/json",body=json.dumps(data))

def open_erp(page,path):
 page.goto(base+path)
 page.wait_for_selector("button[aria-label='Открыть меню']",timeout=25000)
 page.wait_for_selector("#app-splash",state="hidden",timeout=25000)

with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM"),args=["--no-sandbox"])
 for width in (320,390):
  role="admin"
  context=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=True,has_touch=True,service_workers="block")
  context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");")
  context.route("**/*",mock)
  page=context.new_page();errors=[];page.on("pageerror",lambda err:errors.append(str(err)))
  open_erp(page,"/erp/?erp_screen=ozon&ozon_tab=fbo")
  tabs=page.get_by_role("tablist",name="Маркетплейсы")
  ozon=tabs.get_by_role("tab",name="Ozon",exact=True)
  yandex=tabs.get_by_role("tab",name="Яндекс Маркет",exact=True)
  ozon.wait_for();assert ozon.get_attribute("aria-selected")=="true"
  page.get_by_text("Канбан поставок FBO",exact=False).first.wait_for(timeout=25000)
  page.get_by_role("button",name="Открыть меню").click()
  menu=page.locator("aside")
  assert menu.get_by_role("button",name="Маркетплейсы",exact=True).count()==1
  assert menu.get_by_role("button",name="Ozon",exact=True).count()==0
  assert menu.get_by_role("button",name="Яндекс Маркет",exact=True).count()==0
  menu.get_by_role("button",name="Маркетплейсы",exact=True).click()
  yandex.click()
  page.get_by_text("Управление обменом Яндекса",exact=True).wait_for(timeout=25000)
  assert yandex.get_attribute("aria-selected")=="true"
  assert page.get_by_role("switch").count()==2
  assert all(s.get_attribute("aria-checked")=="false" for s in page.get_by_role("switch").all())
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
  ozon.click()
  page.get_by_text("Канбан поставок FBO",exact=False).first.wait_for(timeout=25000)
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
  open_erp(page,"/erp/?erp_screen=yandex-market")
  yandex.wait_for();assert yandex.get_attribute("aria-selected")=="true"
  assert not errors,errors
  context.close()
  print(f"PASS {width}: one menu, two tabs, old links, Ozon tab retained, Yandex switches unchanged")
 role="manager"
 context=browser.new_context(viewport={"width":390,"height":844},service_workers="block")
 context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");")
 context.route("**/*",mock);page=context.new_page();open_erp(page,"/erp/?erp_screen=yandex-market")
 page.get_by_role("button",name="Открыть меню").click()
 assert page.locator("aside").get_by_role("button",name="Маркетплейсы",exact=True).count()==0
 assert page.get_by_role("tablist",name="Маркетплейсы").count()==0
 print("PASS manager has no marketplace access")
 context.close();browser.close()
server.shutdown()
