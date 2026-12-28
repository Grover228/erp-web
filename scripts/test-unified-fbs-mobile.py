"""Offline unified FBS dashboard mobile smoke test. Run after npm run build with Python playwright + Chromium.
All external HTTP is mocked; no actual ERP/Ozon reads or writes occur.
"""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from urllib.parse import urlparse, parse_qs
import time, json, base64, os, re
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
  data={"ok":True,"readOnly":True,"writes":False,"checkedAt":stamp,"period":{"from":"2026-11-29","to":"2026-12-28"},"orders":[{"orderId":"123456","remoteStatus":"PROCESSING","remoteSubstatus":"STARTED","createdAt":stamp,"updatedAt":stamp,"shipmentDate":"2026-12-28","shipmentTime":"12:30:00","shipmentPlan":{"type":"IMPORT","address":"Тестовый пункт Яндекс","until":"2026-12-28T09:30:00Z"},"lines":[{"lineId":"1","offerId":"led-haval","offerName":"Haval","quantity":1}]}]}
 elif url.path.endswith("/website-orders-readonly"):data={"ok":True,"orders":[]}
 elif url.path.endswith("/yandex-badge-control"):
  assert json.loads(req.post_data or "{}").get("action")=="status"
  data={"ok":True,"state":{"enabled":False,"publishEnabled":False,"effectiveSync":False,"effectivePublish":False,"canEnableSync":False,"canEnablePublish":False,"canDisableSync":True,"exposure":0,"unresolved":False,"reasons":[]}}
 elif url.path.endswith("/chz-fbo-introduction"):data={"documents":[]}
 elif url.path.endswith("/ozon-fbo-supply"):data={"ok":True,"data":[]}
 elif url.path.endswith("/edo-lite-upd"):data={"documents":[],"draftEnabled":False,"sendEnabled":False}
 elif url.path.endswith("/chz-intro-queue"):data={"queued":0,"awaitingSignature":0,"documents":[],"writeEnabled":False,"submitEnabled":False}
 elif url.path.endswith("/ozon-order-sync"):data={"rows":[{"posting_number":"123-456-1","status":"awaiting_deliver","substatus":"","shipment_at":"2026-12-28T13:00:00Z","products":[{"offer_id":"led-volvo","name":"Volvo","sku":"1234","quantity":1}]}],"total":1,"fresh":True,"refreshedAt":datetime.now(timezone.utc).isoformat()}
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
   fbs=page.get_by_role("region",name="Заказы FBS")
   fbs.get_by_text("led-haval × 1 шт.",exact=True).wait_for(timeout=25000)
   assert fbs.get_by_text("Заказ 123456",exact=True).count()==1
   assert fbs.get_by_text("123-456-1",exact=True).count()==1
   assert fbs.get_by_role("button",name="Печать Яндекс 58×40").is_enabled()
   assert fbs.get_by_text("Куда сдавать: Тестовый пункт Яндекс",exact=True).count()==1
   assert "Заказы FBS: 2" in fbs.get_by_role("button").first.inner_text()
   rows=fbs.locator("ul.production-fbs-list > li").all_text_contents()
   assert len(rows)==2 and "Яндекс Маркет" in rows[0] and "Ozon" in rows[1],rows
   ids=page.locator("[data-dashboard-block]").evaluate_all("(els)=>els.map(e=>e.dataset.dashboardBlock)")
   assert ids[0]=="signature",ids
   assert set(ids)=={"signature","fbs","fbs-returns","website-orders","print-consumption"},ids
   assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
   assert fbs.get_by_text("Короткий номер этикетки Ozon").count()==0
   assert fbs.get_by_text("Артикул на транспортном ярлыке (1 товар)").count()==0
   # User may collapse; persisted old yandex-orders block never reappears.
   fbs.get_by_role("button").first.click()
   assert not fbs.get_by_text("Заказ 123456",exact=True).is_visible()
   fail_yandex=True
   page.reload();open_erp(page,"/erp/?erp_screen=dashboard")
   fbs=page.get_by_role("region",name="Заказы FBS")
   fbs.get_by_role("button",name=re.compile("Заказы FBS: ≥1")).wait_for(timeout=25000)
   assert fbs.get_by_text("Заказ 123456",exact=True).count()==0
   fbs.get_by_role("button",name=re.compile("Заказы FBS: ≥1")).click()
   fbs.get_by_text("Яндекс: новые данные не подтверждены.",exact=False).wait_for(timeout=15000)
   assert fbs.get_by_text("123-456-1",exact=True).count()==1
   assert not [e for e in errors if e!="Плагин недоступен"],errors
   assert all(m!="POST" or not path.endswith("/print_jobs") for m,path,b in requests)
   assert not any("label_preview" in (b or "") for m,path,b in requests)
   context.close()
   print(f"PASS unified dashboard {width}px {theme}: five cards, deadline sort, truthful channel freshness, no auxiliary labels or writes")
 browser.close()
server.shutdown()
