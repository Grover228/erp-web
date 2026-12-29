"""Offline focused dashboard mobile smoke test. Run after npm run build with Python playwright + Chromium.
All external HTTP is mocked; no actual ERP/Ozon reads or writes occur.
"""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from urllib.parse import urlparse, parse_qs
import time, json, base64, os, hashlib, copy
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
# Owner-authorized metadata only (108 hashes/IDs/date/count); no CIS or payload.
fixture=json.loads(Path(os.environ['ERP_WITHDRAWAL_METADATA_FIXTURE']).read_text())
assert 'base64' not in json.dumps(fixture) and '"cis"' not in json.dumps(fixture)
sign_status={"prepared":True,"signEnabled":True,"sendEnabled":True,"ownerInnHash":hashlib.sha256(b'123456789012').hexdigest(),"batch":copy.deepcopy(fixture["batch"])}
def historical_done():
 for i,d in enumerate(sign_status["batch"]["documents"]):
  d.update(state="confirmed",externalId=f"33333333-3333-4333-8333-{i+1:012}",upstreamStatus="CHECKED_OK")
historical_done()
# Synthetic grey draft-only package; exact hash binding without any real identifiers or CIS.
grey_docs=[{"id":f"55555555-5555-4555-8555-{i+1:012}","date":"2026-09-20","reference":str(i+1),"count":196 if i==0 else 1,"totalMinor":6498650-42 if i==0 else 1,"payloadHash":hashlib.sha256(f"synthetic-{i}".encode()).hexdigest(),"state":"prepared"} for i in range(43)]
grey_id="44444444-4444-4444-8444-444444444444";grey_proof="a"*64;grey_alloc="b"*64
grey_hash=hashlib.sha256(json.dumps([grey_id,grey_proof,[[d["id"],d["payloadHash"],d["count"],d["totalMinor"],d["date"],d["reference"]] for d in grey_docs]],separators=(",",":")).encode()).hexdigest()
grey_batch={"id":grey_id,"manifestHash":grey_hash,"allocationDigest":grey_alloc,"proofHash":grey_proof,"documents":grey_docs}
grey_draft={"prepared":True,"signEnabled":False,"sendEnabled":False,"batch":{**grey_batch,"sourceHash":"d"*64,"sealedAt":"2026-12-29T12:00:00Z"}}
grey_status={"prepared":True,"signEnabled":False,"sendEnabled":False,"ownerInnHash":"e"*64,"batch":grey_batch}
pending_fixture=False
incoming_docs=[{"direction":"incoming","documentKey":format(i+1,"064x"),"needsOurSignature":True,"status":3,"typeLabel":"Акт" if i<7 else "УПД","type":None if i<7 else 524,"date":"2026-12-01"} for i in range(9)]

sign_calls=[]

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
 elif url.path.endswith("/chz-working-connection"):data={"configured":True,"gis":{"active":True,"expiresAt":None},"suz":{"active":True,"expiresAt":None,"lastPingOk":True}}
 elif url.path.endswith("/chz-fbo-introduction"):data={"documents":[]}
 elif url.path.endswith("/ozon-fbo-supply"):data={"ok":True,"data":[]}
 elif url.path.endswith("/edo-lite-upd"):
  action=json.loads(req.post_data or "{}").get("action")
  assert action in ("list","auth_status")
  if action=="auth_status":data={"authorized":True}
  else:
   rows=[{"id":"sent","selection_id":"s-sent","status":"sent","edo_id":"e-sent","upstream_status":1,"order_number":"FBO-SENT","quantity":42}]
   if pending_fixture:rows.append({"id":"ready","selection_id":"s-ready","status":"ready_to_sign","edo_id":"e-ready","upstream_status":0,"order_number":"FBO-READY","quantity":2})
   data={"documents":rows,"draftEnabled":True,"sendEnabled":True}
 elif url.path.endswith("/edo-lite-archive"):
  assert json.loads(req.post_data or "{}").get("action")=="metadata"
  data={"readOnly":True,"complete":True,"total":len(incoming_docs),"needsOurSignature":len(incoming_docs),"results":{"incoming":{"complete":True,"startOffset":0}},"documents":incoming_docs}
 elif url.path.endswith("/edo-crpt-november-review"):data={"readOnly":True,"complete":True,"documents":[]}
 elif url.path.endswith("/edo-audit-review-feed"):data={"readOnly":True,"complete":True,"legalReady":False,"sendEnabled":False,"asOf":"2026-12-29","rows":[]}
 elif url.path.endswith("/chz-bini-black58-cohort"):
  body=json.loads(req.post_data or "{}");action=body.get("action")
  if action=="capability":data={"readOnly":True,"withdrawalReviewReadOnly":True,"adultEconomicReview":False}
  elif action=="withdrawal_grouped_draft_readback":data=fixture
  elif action=="withdrawal_sign_status":data=sign_status;sign_calls.append(action)
  elif action=="withdrawal_grey_draft_readback":data=grey_draft
  elif action=="withdrawal_grey_sign_status":data=grey_status
  elif action=="withdrawal_sign_refresh":
   sign_calls.append(action);d=next(d for d in sign_status["batch"]["documents"] if d["id"]==body["documentId"])
   d["state"]="confirmed";d["upstreamStatus"]="CHECKED_OK";data={"documentId":d["id"],"externalId":d["externalId"],"state":"confirmed","upstreamStatus":"CHECKED_OK"}
  elif action in ("withdrawal_sign_begin","withdrawal_sign_payload","withdrawal_sign_submit"):
   sign_calls.append(action);raise AssertionError("No signing in browser test")
  else:data={}
 elif url.path.endswith("/chz-intro-queue"):
  assert json.loads(req.post_data or "{}").get("action")=="list"
  rows=[{"id":"chz-sent","status":"submitted","code_count":4,"created_at":"2026-12-29"}]
  if pending_fixture:rows.append({"id":"chz-ready","status":"prepared","code_count":3,"created_at":"2026-12-29"})
  data={"queued":2,"awaitingSignature":5 if pending_fixture else 2,"documents":rows,"writeEnabled":True,"submitEnabled":True}
 elif url.path.endswith("/ozon-order-sync"):
  date=datetime.now(timezone.utc).isoformat()
  rows=[{"posting_number":"777-1-1","status":"awaiting_deliver","shipment_at":date,"products":[{"name":"Кепка","offer_id":"bini-black-54","sku":2686526088,"quantity":1}]}] if pending_fixture else []
  data={"rows":rows,"total":len(rows),"fresh":True,"refreshedAt":date}
 elif url.path.endswith("/ozon-fbs-marking-readonly"):
  action=json.loads(req.post_data or "{}").get("action")
  assert action in ("pilot_order_tasks","pilot_order_status","marking_tasks"),action
  if action=="pilot_order_tasks":data={"readOnly":True,"tasks":[{"postingNumber":"777-1-1","article":"bini-black-54","stage":"signature","signable":False}] if pending_fixture else []}
  elif action=="pilot_order_status":data={"postingNumber":"777-1-1","article":"bini-black-54","stage":"signature","enabled":True,"signable":True,"documentId":"FBS-DOC","noLabelConfirmed":False}
  else:data={"tasks":[]}
 else:data=[]
 return route.fulfill(status=200,headers=headers,content_type="application/json",body=json.dumps(data))

def open_erp(page,path):
 page.goto(base+path)
 page.wait_for_selector("button[aria-label='Открыть меню']",timeout=25000)
 page.wait_for_selector("#app-splash",state="hidden",timeout=25000)


with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ["ERP_TEST_CHROMIUM"],args=["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--use-angle=swiftshader"])
 for width in (320,390):
  pending_fixture=False;historical_done();requests.clear();sign_calls.clear()
  context=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=True,has_touch=True,service_workers="block")
  context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");")
  context.route("**/*",mock);page=context.new_page();errors=[];page.on("pageerror",lambda err:errors.append(str(err)))
  open_erp(page,"/erp/?erp_screen=dashboard")
  queue=page.get_by_role("region",name="На подпись",exact=True);header=queue.locator(".signature-priority-header")
  header.wait_for(timeout=25000)
  if header.get_attribute("aria-expanded")=="false":header.click()
  else:queue.get_by_role("button",name="Проверить готовность документов").click()
  queue.get_by_text("Сейчас подписывать в ERP ничего не нужно.",exact=True).wait_for(timeout=25000)
  assert queue.get_by_text("Исторический вывод из оборота",exact=False).count()==0
  assert queue.get_by_text("Акты PDF",exact=False).count()==0
  assert queue.get_by_text("FBO-SENT",exact=False).count()==0
  assert queue.get_by_text("9 требуют проверки",exact=False).count()==0
  assert queue.get_by_role("button",name="Подписать и отправить пакет").count()==0
  assert page.get_by_role("button",name="Уведомления · есть на подпись").count()==0
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
  # Mixed actual readiness: one prepared marking doc, one outgoing UPD, one FBS
  # exact prepared status and one of the 108 historical docs, while review remains excluded.
  pending_fixture=True;d=sign_status["batch"]["documents"][0];d.update(state="prepared",externalId=None,upstreamStatus=None)
  queue.get_by_role("button",name="Проверить готовность документов").click()
  header.get_by_text("Готово: 4 документа",exact=True).wait_for(timeout=25000)
  queue.get_by_text("Ввод маркировки · готовые документы",exact=True).wait_for()
  queue.get_by_text("FBO-READY",exact=False).wait_for()
  queue.get_by_role("button",name="Документ готов к подписи").wait_for()
  queue.get_by_role("region",name="Пакетная подпись исторического вывода").get_by_role("button",name="Выбрать сертификат Рутокена").wait_for()
  assert queue.get_by_text("FBO-SENT",exact=False).count()==0
  assert queue.get_by_text("Результаты 108 документов",exact=False).count()==0
  assert queue.get_by_role("region",name="Пакетная подпись серого исторического вывода").count()==0
  assert queue.get_by_text("Акты PDF",exact=False).count()==0
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
  assert not [e for e in errors if e!="Плагин недоступен"],errors
  assert not any(x in sign_calls for x in ("withdrawal_sign_begin","withdrawal_sign_payload","withdrawal_sign_submit"))
  # Finished black and locked grey are accessible in the correct ChZ workspace, not active queue.
  historical_done();page.get_by_role("button",name="Открыть меню").click();page.get_by_role("button",name="Честный ЗНАК 🟨",exact=True).click()
  page.get_by_role("button",name="Исторический вывод",exact=True).click()
  page.get_by_text("Завершено: чёрные бини · 2143 шт. · 108 документов",exact=True).wait_for(timeout=25000)
  grey=page.get_by_role("region",name="Исторический вывод серых шапок",exact=True)
  grey.get_by_text("Серый пакет сохранён: 43 документа",exact=False).wait_for(timeout=25000)
  assert grey.get_by_role("button",name="Подписать и отправить пакет").count()==0
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
  context.close();print(f"PASS {width}px 0 active on 9 review/black108 confirmed/sent; 4 exact ready only, no legal calls")
 browser.close();server.shutdown()
