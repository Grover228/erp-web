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
# All remotely returned data are synthetic fixtures. No real ERP/auth/EDO action.
key='a'*64
cap={"available":True,"contract":"synthetic-xsd-v1","route":"historical_1","documentKey":key,"titleWorkflowVersion":"current-title-v1","readinessReadOnly":True}
checks={k:True for k in ['schemaPinsVerified','sellerXsdValid','buyerXsdValid','negativeRejected','dtdRejected','exactFixtureHashes','sourceReferenceMatched','allVerified']}
def row(i,reason,available,**extra):return {"name":"Тест "+str(i),"article":"fixture-"+str(i),"available":available,"target":None,"reason":reason,**extra}
members=[row(i,'existing_automation' if i<27 else 'existing_reconcile',0 if i==27 else 1,existingMember=True,enrolled=True) for i in range(28)]
held=[row(28+i,'classification_unknown',1) for i in range(23)]+[row(51,'orphan_stock',1)]
idle=[row(52+i,'zero_not_enrolled' if i<57 else 'stock_absent_not_zero',0 if i<57 else None,existingMember=False,idleNotEnrolled=True) for i in range(65)]
v4={"readOnly":True,"publicationEnabled":False,"snapshotAt":"2026-12-27T09:00:00Z","rows":members+held,"idleRows":idle,"summary":{"positiveItems":51,"existing":28,"existingNeedsReview":1,"existingDisabled":0,"newCandidates":0,"blocked":24,"idleNotEnrolled":65,"zeroNotEnrolled":57,"stockUnknownNotEnrolled":8,"unmappedNotEnrolled":0,"completeMembership":True}}
v3={"readOnly":True,"publicationEnabled":False,"snapshotAt":v4["snapshotAt"],"rows":members[:22],"summary":{"positiveItems":22,"existing":22,"newCandidates":0,"blocked":0}}
def run(browser,width,mode):
 calls=[];state={"tests":0,"coverage":0}
 def mock(route):
  req=route.request;url=urlparse(req.url)
  if url.netloc==urlparse(base).netloc:return route.continue_()
  if "supabase.co" not in url.netloc:return route.abort()
  headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}
  if req.method=="OPTIONS":return route.fulfill(status=204,headers=headers,body="")
  body=json.loads(req.post_data or "{}");action=body.get("action");status=200;calls.append((url.path,action))
  if url.path.startswith("/auth/v1/user"):data=user
  elif url.path.startswith("/rest/v1/employees"):data=[{**emp,"app_role":"employee" if mode=="employee" else "admin","role":"employee" if mode=="employee" else "admin"}]
  elif url.path.startswith("/rest/v1/user_profiles"):data=[{"role_code":"employee" if mode=="employee" else "admin","role":"employee" if mode=="employee" else "admin","is_active":True}]
  elif url.path.endswith("/edo-verified-historical-1"):
   if action=="self_test_capability":
    assert body=={"action":"self_test_capability"}
    if mode=="denied":status=403;data={"error":"owner_only"}
    elif mode=="legacy":status=400;data={"error":"unsupported"}
    else:data=cap
   elif action=="self_test":
    assert body=={"action":"self_test","documentKey":key}
    state["tests"]+=1
    data=checks if state["tests"]==1 else {**checks,"buyerXsdValid":False,"allVerified":False} if state["tests"]==2 else {**checks,"buyerXsdValid":False}
   else:raise AssertionError(body)
  elif url.path.endswith("/shared-fbs-coverage-readonly"):
   assert body=={"action":"coverage"};state["coverage"]+=1
   data=v4 if state["coverage"]==1 else v3 if state["coverage"]==2 else {**v4,"summary":{**v4["summary"],"blocked":0}}
  elif url.path.endswith("/chestny-znak-auth"):data={"configured":True,"connected":True,"expiresAt":"2099-01-01T00:00:00Z","apiVersion":"v3","gisConnected":True,"gisExpiresAt":"2099-01-01T00:00:00Z"}
  elif url.path.endswith("/chz-working-connection"):data={"configured":True,"gis":{"active":True,"expiresAt":"2099-01-01T00:00:00Z"},"suz":{"active":True}}
  elif url.path.endswith("/edo-lite-upd"):
   assert action in ("list","auth_status")
   data={"documents":[],"authEnabled":True,"draftEnabled":False,"sendEnabled":False,"autoPrepareEnabled":False,"authorized":True,"expiresAt":"2099-01-01T00:00:00Z"}
  elif url.path.endswith("/ozon-stocks"):data={"stocks":[],"total":0,"fresh":True}
  else:data=[]
  return route.fulfill(status=status,headers=headers,content_type="application/json",body=json.dumps(data))
 ctx=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=width<500,has_touch=width<500,service_workers="block")
 screen="ozon" if mode=="coverage" else "chestny-znak"
 ctx.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token',"+json.dumps(json.dumps(session))+");localStorage.setItem('erp:last-screen',"+json.dumps(screen)+");")
 ctx.add_init_script("Object.defineProperty(window, 'cadesplugin', {configurable:false,get:()=>({CreateObjectAsync:async()=>{throw Error('CryptoPro not part of diagnostic fixture')}}),set:()=>{}});")
 ctx.route("**/*",mock);page=ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
 page.goto(base+"/erp/");page.wait_for_selector("button[aria-label='Профиль пользователя']",timeout=25000)
 if mode=="coverage":
  page.get_by_role("navigation",name="Разделы Ozon").get_by_role("button",name="Склад",exact=True).click(timeout=25000)
  region=page.get_by_role("region",name="Проверка обмена FBS");region.wait_for(timeout=25000)
  assert state["coverage"]==0
  btn=region.get_by_role("button",name="Проверить охват")
  btn.click();region.get_by_text("Подключено 28",exact=True).wait_for()
  region.get_by_text("Без замечаний: 27; требуют сверки: 1; отключены: 0.",exact=True).wait_for()
  region.get_by_text("Не подключены · ноль / нет данных · 65",exact=True).click()
  assert region.get_by_text("Нет складских данных · не подключён",exact=True).count()==8
  assert region.get_by_text("ERP —",exact=True).count()==8
  assert state["coverage"]==1
  btn.click();region.get_by_text("Проверено частично 22",exact=True).wait_for()
  btn.click();region.get_by_role("alert").wait_for();assert not region.get_by_text("Подключено 28",exact=True).count()
  assert state["coverage"]==3
 elif mode=="employee":
  page.wait_for_timeout(600);assert not page.get_by_role("button",name="Проверить формирование XML").count()
  assert not any(a=="self_test_capability" for _,a in calls)
 else:
  nav=page.get_by_role("navigation",name="Честный ЗНАК");nav.wait_for()
  assert not any(a=="self_test_capability" for _,a in calls)
  nav.get_by_role("button",name="Служебное").click()
  button=page.get_by_role("button",name="Проверить формирование XML")
  if mode in ("denied","legacy"):
   page.wait_for_timeout(800);assert not button.count() and state["tests"]==0
  else:
   button.wait_for(timeout=25000);assert state["tests"]==0
   region=page.get_by_role("region",name="Диагностика формирования XML ЭДО")
   button.click();region.get_by_text("Проверка XML пройдена · 8 из 8",exact=True).wait_for()
   button.click();region.get_by_text("Проверка XML не пройдена · 6 из 8",exact=True).wait_for()
   button.click();region.get_by_role("alert").wait_for()
   assert state["tests"]==3
   nav.get_by_role("button",name="Маркировка").click();assert not button.count()
   assert state["tests"]==3
 assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1"),"overflow"
 assert not errors,errors
 ctx.close();print(f"PASS {mode} {width}px no auto-action, correct protected result, no overflow")
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox"])
 for width in (320,390,1280):run(browser,width,"enabled");run(browser,width,"coverage")
 for mode in ("denied","legacy","employee"):run(browser,390,mode)
 browser.close()
server.shutdown()
