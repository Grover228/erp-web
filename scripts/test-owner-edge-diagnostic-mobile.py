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
active=True
diag_calls=[]
def mock(route):
 req=route.request;url=urlparse(req.url)
 if url.netloc==urlparse(base).netloc:return route.continue_()
 if "supabase.co" not in url.netloc:return route.abort()
 headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}
 if req.method=="OPTIONS":return route.fulfill(status=204,headers=headers,body="")
 if url.path.startswith("/auth/v1/user"):data=user
 elif url.path.startswith("/rest/v1/employees"):data=[{**emp,"app_role":role,"role":role,"is_active":active}]
 elif url.path.startswith("/rest/v1/user_profiles"):data=[{"role_code":role,"role":role}]
 elif url.path.endswith("/rpc/erp_is_admin"):data=role=="admin" and active
 elif url.path.endswith("/ozon-promotions"):
  q=parse_qs(url.query);b=json.loads(req.post_data or "{}")
  if q.get("diagnostic")==["ozon-promo-probe"]:
   assert b=={};diag_calls.append("ozon");data={"actions":[{"private":"not-visible"}],"auto_add_waves":[{"total":1,"products":[{"price":10,"offer_id":"private-test-product"}]}]}
  else:
   assert b=={"action":"list_auto_add"};data={"waves":[],"total_products":0}
 elif url.path.endswith("/chz-readonly-auth-test"):
  q=parse_qs(url.query);b=json.loads(req.post_data or "{}")
  assert q.get("diagnostic")==["legacy-auth-test"] and b=={"action":"challenge"};diag_calls.append("chz");data={"mode":"sandbox","uuid":uid,"data":"private-test-challenge"}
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
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM"),args=["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--use-angle=swiftshader"])
 for width in (320,390):
  role="admin";active=True;diag_calls.clear()
  context=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=True,has_touch=True,service_workers="block")
  context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");")
  context.route("**/*",mock);page=context.new_page()
  open_erp(page,"/erp/?erp_screen=ozon&ozon_tab=promotions")
  page.get_by_text("Техническая сверка (только владелец)",exact=True).wait_for(timeout=25000)
  assert diag_calls==[]
  page.get_by_text("Техническая сверка (только владелец)",exact=True).click()
  page.get_by_role("button",name="Проверить диагностический маршрут Ozon").click()
  page.get_by_text("Диагностический маршрут подтверждён.",exact=False).wait_for(timeout=25000)
  assert diag_calls==["ozon"] and page.get_by_text("private-test-product").count()==0
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
  page.get_by_role("button",name="Открыть меню").click()
  page.get_by_role("button",name="Честный ЗНАК 🟨",exact=True).click()
  page.get_by_role("button",name="Служебное",exact=True).click()
  page.get_by_text("Диагностика подключения Честного знака",exact=True).click()
  page.locator("details:visible").filter(has_text="Демонстрационный контур ЧЗ:").get_by_text("Техническая сверка (только владелец)",exact=True).last.click()
  assert diag_calls==["ozon"]
  page.get_by_role("button",name="Проверить запрос демонстрационного ЧЗ").click()
  page.get_by_text("Запрос демонстрационного ЧЗ получен. Подпись и вход не выполнялись.",exact=True).wait_for(timeout=25000)
  assert diag_calls==["ozon","chz"] and page.get_by_text("private-test-challenge").count()==0
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
  context.close();print(f"PASS {width}: owner-only explicit two diagnostic routes, count-only, no background or signing, no secret display")
 role="manager";active=True;diag_calls.clear()
 context=browser.new_context(viewport={"width":390,"height":844},service_workers="block")
 context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");")
 context.route("**/*",mock);page=context.new_page();open_erp(page,"/erp/?erp_screen=ozon&ozon_tab=promotions")
 assert page.get_by_text("Техническая сверка (только владелец)",exact=True).count()==0 and diag_calls==[]
 context.close();browser.close();print("PASS manager no owner controls")
server.shutdown()
