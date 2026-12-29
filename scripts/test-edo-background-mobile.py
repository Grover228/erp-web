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
 elif url.path.endswith("/edo-lite-archive"):
  assert json.loads(req.post_data or "{}").get("action")=="metadata"
  data={"readOnly":True,"complete":True,"total":1,"needsOurSignature":1,"results":{"incoming":{"complete":True,"startOffset":0}},"documents":[{"direction":"incoming","documentKey":"a"*64,"needsOurSignature":True,"status":3,"typeLabel":"УПД"}]}
 elif url.path.endswith("/edo-crpt-november-review"):data={"readOnly":True,"complete":True,"documents":[]}
 elif url.path.endswith("/edo-audit-review-feed"):data={"readOnly":True,"complete":True,"documents":[]}
 elif url.path.endswith("/chz-intro-queue"):data={"queued":0,"awaitingSignature":0,"documents":[],"writeEnabled":False,"submitEnabled":False}
 elif url.path.endswith("/ozon-order-sync"):
  action=json.loads(req.post_data or "{}").get("action")
  stamp=datetime.now(timezone.utc).isoformat()
  if action=="dashboard_fbs":data={"rows":[{"posting_number":"123-456-7","status":"awaiting_deliver","substatus":"posting_transferring_to_delivery","shipment_at":stamp,"products":[{"name":"Тест","offer_id":"led-haval","sku":1,"quantity":1}]}],"total":1,"fresh":True,"refreshedAt":stamp}
  else:data={"complete":True,"fresh":True,"refreshedAt":stamp,"groups":{"awaiting_packaging":{"shipments":0,"incomplete":0,"products":[]},"awaiting_deliver":{"shipments":1,"incomplete":0,"products":[{"article":"led-haval","name":"Тест","quantity":1}]}}}
 elif url.path.endswith("/ozon-fbs-marking-readonly"):
  action=json.loads(req.post_data or "{}").get("action")
  if action=="pilot_order_tasks":data={"readOnly":True,"tasks":[{"postingNumber":"123-456-7","stage":"ordinary_marked","signable":False}]}
  else:data={"tasks":[{"postingNumber":"123-456-7","state":"ordinary","requiresMark":False}]}
 else:data=[]
 return route.fulfill(status=200,headers=headers,content_type="application/json",body=json.dumps(data))

def open_erp(page,path):
 page.goto(base+path)
 page.wait_for_selector("button[aria-label='Открыть меню']",timeout=25000)
 page.wait_for_selector("#app-splash",state="hidden",timeout=25000)

with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ["ERP_TEST_CHROMIUM"],args=["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--use-angle=swiftshader"])
 for width in (320,390):
  requests.clear()
  context=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=True,has_touch=True,service_workers="block")
  context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");")
  context.route("**/*",mock);page=context.new_page();errors=[];page.on("pageerror",lambda err:errors.append(str(err)))
  open_erp(page,"/erp/?erp_screen=dashboard")
  def count(path,action):return sum(1 for m,u,b in requests if m=="POST" and u.endswith(path) and json.loads(b or "{}").get("action")==action)
  page.wait_for_timeout(1200)
  assert count("/edo-lite-archive","metadata")==1,requests
  assert count("/edo-lite-upd","list")==0
  assert count("/edo-crpt-november-review","triage")==1
  assert count("/edo-audit-review-feed","audit_feed")==1
  for _ in range(3):page.evaluate("window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'))")
  page.wait_for_timeout(500)
  assert count("/edo-lite-archive","metadata")==1
  assert count("/edo-lite-upd","list")==0
  queue=page.get_by_role("region",name="На подпись",exact=True);header=queue.locator(".signature-priority-header")
  if header.get_attribute("aria-expanded")=="false":header.click()
  else:queue.get_by_role("button",name="Проверить готовность документов",exact=True).click()
  page.wait_for_timeout(1200)
  assert count("/edo-lite-upd","list")==1,requests
  assert count("/edo-lite-archive","metadata")==2
  assert count("/edo-crpt-november-review","triage")==2
  assert count("/edo-audit-review-feed","audit_feed")==2
  queue.get_by_role("button",name="Проверить готовность документов",exact=True).click()
  page.wait_for_timeout(1000)
  assert count("/edo-lite-upd","list")==2
  assert count("/edo-lite-archive","metadata")==3
  assert count("/edo-crpt-november-review","triage")==3
  assert count("/edo-audit-review-feed","audit_feed")==3
  # Real document event while a legal modal is active is deferred; no mid-signing polling.
  page.evaluate("const d=document.createElement('dialog');d.id='fixture-signing';document.body.append(d);d.showModal();for(let i=0;i<3;i++)window.dispatchEvent(new Event('erp:edo-incoming-updated'))")
  page.wait_for_timeout(500)
  assert count("/edo-lite-archive","metadata")==3
  page.evaluate("const d=document.getElementById('fixture-signing');d.close();d.remove()")
  page.wait_for_timeout(800)
  assert count("/edo-lite-archive","metadata")==4
  assert count("/edo-crpt-november-review","triage")==3
  assert count("/edo-audit-review-feed","audit_feed")==3
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
  assert not [e for e in errors if e!="Плагин недоступен"],errors
  assert not [x for x in requests if x[0]=="POST" and "/functions/v1/edo-lite-upd" in x[1] and json.loads(x[2] or "{}").get("action") not in ("list","auth_status")]
  context.close();print(f"PASS {width}px one initial review for new cohort, no repeated focus reads, manual refresh immediate")

 browser.close()
 server.shutdown()
