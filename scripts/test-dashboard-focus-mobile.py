"""Offline focused dashboard mobile smoke test. Run after npm run build with Python playwright + Chromium.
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
fail_yandex=False
requests=[]
from datetime import datetime,timezone
def mock(route):
 req=route.request;url=urlparse(req.url)
 if url.netloc==urlparse(base).netloc:return route.continue_()
 if "supabase.co" not in url.netloc:return route.abort()
 requests.append((req.method,url.path,req.post_data))
 headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}
 if req.method=="OPTIONS":return route.fulfill(status=204,headers=headers,body="")
 if url.path.startswith("/auth/v1/user"):data=user
 elif url.path.startswith("/rest/v1/employees"):data=[{**emp,"app_role":role,"role":role}]
 elif url.path.startswith("/rest/v1/user_profiles"):data=[{"role_code":role,"role":role}]
 elif url.path.endswith("/rest/v1/rpc/erp_is_admin"):data=True
 elif url.path.endswith("/yandex-market-readonly"):
  assert json.loads(req.post_data)=={"action":"orders_preview"}
  if fail_yandex:return route.fulfill(status=503,headers=headers,content_type="application/json",body='{}')
  stamp=datetime.now(timezone.utc).isoformat()
  data={"ok":True,"readOnly":True,"writes":False,"checkedAt":stamp,"period":{"from":"2026-11-29","to":"2026-12-28"},"orders":[{"orderId":"123456","remoteStatus":"PROCESSING","createdAt":stamp,"updatedAt":stamp,"lines":[{"lineId":"1","offerId":"led-haval","quantity":1}]}]}
 elif url.path.endswith("/website-orders-readonly"):data={"ok":True,"orders":[]}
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
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox"])
 for width in (320,390):
  for theme in ("light","dark"):
   requests.clear();fail_yandex=False
   context=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=True,has_touch=True,service_workers="block",color_scheme=theme)
   context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");localStorage.setItem('erp-dashboard-order-v1:"+uid+"',JSON.stringify(['active','signature','fbs','staff','website-orders','labels','print-consumption','recent']));")
   context.route("**/*",mock)
   page=context.new_page();errors=[];page.on("pageerror",lambda err:errors.append(str(err)))
   open_erp(page,"/erp/?erp_screen=dashboard")
   yandex=page.get_by_role("region",name="Заказы Яндекс Маркета")
   yandex.get_by_text("led-haval × 1 шт.",exact=True).wait_for(timeout=25000)
   assert yandex.get_by_role("button",name="Яндекс Маркет: 1").count()==1
   assert yandex.get_by_text("Срок отгрузки не подтверждён",exact=True).count()==1
   ids=page.locator("[data-dashboard-block]").evaluate_all("(els)=>els.map(e=>e.dataset.dashboardBlock)")
   assert ids[0]=="signature",ids
   assert set(ids)=={"signature","fbs","fbs-returns","website-orders","yandex-orders","print-consumption"},ids
   assert page.get_by_text("Моя операция",exact=True).count()==0
   assert page.get_by_text("Дашборд производства",exact=True).count()==0
   assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
   fail_yandex=True
   yandex.get_by_role("button",name="Обновить",exact=True).click()
   yandex.get_by_text("Не удалось получить свежий список.",exact=True).wait_for(timeout=10000)
   assert yandex.get_by_role("button",name="Яндекс Маркет: —").count()==1
   assert yandex.get_by_text("led-haval × 1 шт.",exact=True).count()==1
   # Existing label entry point opens the exact service section; no print job is created.
   # Whole header closes even when work remains; manual collapse survives reload.
   yandex.get_by_role("button",name="Яндекс Маркет: —").click()
   assert yandex.get_by_text("led-haval × 1 шт.",exact=True).count()==0
   fail_yandex=False
   page.reload();open_erp(page,"/erp/?erp_screen=dashboard")
   yandex=page.get_by_role("region",name="Заказы Яндекс Маркета")
   yandex.get_by_role("button",name="Яндекс Маркет: 1").wait_for(timeout=25000)
   assert yandex.get_by_role("button",name="Яндекс Маркет: 1").get_attribute("aria-expanded")=="false"
   yandex.get_by_role("button",name="Яндекс Маркет: 1").click()
   yandex.get_by_text("led-haval × 1 шт.",exact=True).wait_for()
   page.get_by_role("region",name="Печать этикеток").get_by_role("button",name="Печать этикеток",exact=True).click()
   page.get_by_role("button",name="Печать этикеток ЧЗ",exact=True).click()
   page.get_by_role("button",name="Служебное",exact=True).wait_for(timeout=25000)
   assert page.get_by_role("button",name="Служебное",exact=True).get_attribute("aria-pressed")=="true"
   assert page.get_by_text("Ручная печать этикеток (резерв)",exact=True).is_visible()
   assert not [e for e in errors if e!="Плагин недоступен"],errors  # CryptoPro is absent in this offline browser.
   assert all(m!="POST" or not path.endswith("/print_jobs") for m,path,b in requests)
   context.close()
   print(f"PASS focused dashboard {width}px {theme}: exact six cards, Yandex freshness, label deep-link, no overflow")
 browser.close()
server.shutdown()
