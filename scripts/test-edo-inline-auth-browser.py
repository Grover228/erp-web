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
cert_script="""(()=>{const cert={Thumbprint:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',SubjectName:'CN=Фиктивный сертификат',IssuerName:'CN=Fixture',ValidFromDate:'2020-01-01T00:00:00Z',ValidToDate:'2099-01-01T00:00:00Z',HasPrivateKey:async()=>true};
const certs={Count:1,Item:async()=>cert,Find:async()=>certs};
const sdk={CreateObjectAsync:async name=>name==='CAdESCOM.Store'?{Open:async()=>{},Close:async()=>{},Certificates:certs}:name==='CAdESCOM.CPSigner'?{propset_Certificate:async()=>{},propset_CheckCertificate:async()=>{},propset_Options:async()=>{}}:{propset_ContentEncoding:async()=>{},propset_Content:async()=>{},SignCades:async(signer,type,detached)=>{if(detached!==false)throw Error('Only attached login signature expected');return 'fixture-signature'}}};
Object.defineProperty(window,'cadesplugin',{configurable:false,get:()=>sdk,set:()=>{}});})();"""
def run(browser,width,auth_enabled,from_dashboard=False):
 state={"authorized":False,"calls":[]}
 def mock(route):
  req=route.request;url=urlparse(req.url)
  if url.netloc==urlparse(base).netloc:return route.continue_()
  if "supabase.co" not in url.netloc:return route.abort()
  headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}
  if req.method=="OPTIONS":return route.fulfill(status=204,headers=headers,body="")
  body=json.loads(req.post_data or "{}");action=body.get("action");state["calls"].append((url.path,action));status=200
  if url.path.startswith("/auth/v1/user"):data=user
  elif url.path.startswith("/rest/v1/employees"):data=[emp]
  elif url.path.startswith("/rest/v1/user_profiles"):data=[{"role_code":"admin","role":"admin","is_active":True}]
  elif url.path.endswith("/chestny-znak-auth"):
   assert action=="status",body
   data={"configured":True,"connected":True,"expiresAt":"2099-01-01T00:00:00Z","apiVersion":"v3","gisConnected":True,"gisExpiresAt":"2099-01-01T00:00:00Z"}
  elif url.path.endswith("/chz-working-connection"):
   assert action=="status",body
   data={"configured":True,"omsIdHint":"…fixture","connectionHint":"…fixture","gis":{"active":True,"expiresAt":"2099-01-01T00:00:00Z"},"suz":{"active":True,"expiresAt":"2099-01-01T00:00:00Z","lastPingOk":True}}
  elif url.path.endswith("/edo-lite-upd"):
   assert action in ("list","auth_status","auth_challenge","auth_signin"),body
   if action=="list":data={"documents":[],"authEnabled":auth_enabled,"draftEnabled":False,"sendEnabled":False,"autoPrepareEnabled":False}
   elif action=="auth_status":data={"authorized":state["authorized"],"expiresAt":"2099-01-01T00:00:00Z" if state["authorized"] else "2020-01-01T00:00:00Z"}
   elif action=="auth_challenge":
    assert auth_enabled and not state["authorized"];data={"authorized":False,"challenge":"fixture-login-only","uuid":"11111111-1111-4111-8111-111111111111"}
   else:
    assert auth_enabled and body=={"action":"auth_signin","uuid":"11111111-1111-4111-8111-111111111111","signature":"fixture-signature","confirmed":True},body
    state["authorized"]=True;data={"authorized":True}
  elif url.path.endswith("/edo-lite-archive"):
   assert action=="metadata",body
   if not state["authorized"]:status=409;data={"error":"Авторизация ЭДО истекла (fixture)"}
   else:data={"readOnly":True,"complete":True,"wholeHistory":False,"total":0,"ozon":0,"needsOurSignature":0,"results":{},"documents":[],"groups":[]}
  elif url.path.endswith("/chz-intro-queue"):data={"queued":0,"awaitingSignature":0,"documents":[],"writeEnabled":False,"submitEnabled":False}
  elif url.path.endswith("/website-orders-readonly"):data={"ok":True,"orders":[]}
  elif url.path.endswith("/ozon-order-sync"):data={"rows":[],"total":0,"fresh":True}
  else:data=[]
  return route.fulfill(status=status,headers=headers,content_type="application/json",body=json.dumps(data))
 context=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=width<500,has_touch=width<500,service_workers="block")
 context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token',"+json.dumps(json.dumps(session))+");localStorage.setItem('erp:last-screen',"+json.dumps("dashboard" if from_dashboard else "chestny-znak")+");")
 context.add_init_script(cert_script)
 context.route("**/*",mock);page=context.new_page();errors=[];page.on("pageerror",lambda err:errors.append(str(err)))
 page.goto(base+"/erp/")
 page.wait_for_selector("button[aria-label='Профиль пользователя']",timeout=25000)
 if from_dashboard:
  page.get_by_role("button",name="Все документы",exact=False).click(timeout=25000)
 else:
  tabs=page.get_by_role("navigation",name="Честный ЗНАК");tabs.wait_for(timeout=25000)
  page.get_by_text("Статус показывает срок сохранённой сессии. Вход и обновление выполняются через УКЭП.",exact=True).wait_for(timeout=25000)
  for label in ("Загрузить Национальный каталог","К заказу кодов — предварительный расчёт","Ручная печать этикеток (резерв)","Диагностика подключения Честного знака"):
   assert not page.get_by_text(label,exact=False).count(),label
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1"),"main overflow"
  tabs.get_by_role("button",name="Служебное").click()
  page.get_by_role("button",name="Загрузить Национальный каталог").wait_for(timeout=25000)
  page.get_by_text("К заказу кодов — предварительный расчёт",exact=False).wait_for()
  page.get_by_text("Ручная печать этикеток (резерв)",exact=True).wait_for()
  page.get_by_text("Диагностика подключения Честного знака",exact=True).wait_for()
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1"),"service overflow"
  tabs.get_by_role("button",name="ЭДО Лайт").click()
 archive=page.get_by_role("region",name="Архив ЭДО Лайт");archive.wait_for(timeout=25000)
 archive.get_by_text("Сессия ЭДО Лайт истекла",exact=True).wait_for(timeout=25000)
 archive.get_by_role("heading",name="Вход в ЭДО Лайт через УКЭП").wait_for()
 assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1"),"archive overflow"
 assert not archive.get_by_role("button",name="Перейти к документам на подпись").count()
 if auth_enabled:
  find=archive.get_by_role("button",name="Войти через УКЭП");find.wait_for(timeout=25000);find.click()
  confirm=archive.get_by_role("button",name="Подтвердить вход через УКЭП");confirm.wait_for()
  before=sum(a=="auth_challenge" for _,a in state["calls"]);page.once("dialog",lambda d:d.dismiss());confirm.click()
  assert sum(a=="auth_challenge" for _,a in state["calls"])==before,"cancel unexpectedly called challenge"
  page.once("dialog",lambda d:d.accept());confirm.click()
  archive.get_by_text("Вход в ЭДО подтверждён. Документы не подписаны.",exact=True).wait_for(timeout=25000)
  archive.get_by_role("heading",name="Вход в ЭДО Лайт через УКЭП").wait_for()
  archive.get_by_text("Сессия действует. Повторный вход потребуется после истечения срока.",exact=True).wait_for()
  archive.get_by_text("По выбранным фильтрам документов нет.",exact=True).wait_for(timeout=25000)
  assert sum(a=="auth_challenge" for _,a in state["calls"])==1
  assert sum(a=="auth_signin" for _,a in state["calls"])==1
  assert sum(a=="metadata" for _,a in state["calls"])>=2
  # Simulate expiry while archive remains open; history error requests a new auth status.
  state["authorized"]=False;archive.get_by_role("button",name="Обновить историю").click()
  archive.get_by_text("Сессия ЭДО Лайт истекла",exact=True).wait_for(timeout=25000)
 else:
  archive.get_by_text("Вход через ERP пока не разрешён сервером.",exact=True).wait_for(timeout=25000)
  assert not archive.get_by_role("button",name="Войти через УКЭП").count()
  assert not archive.get_by_role("button",name="Подтвердить вход через УКЭП").count()
  assert not any(a in ("auth_challenge","auth_signin") for _,a in state["calls"])
 assert not errors,errors
 context.close()
 print(f"PASS {width}px authEnabled={auth_enabled}: real screen/tabs, service isolation, inline auth, fail closed, no overflow, mocked-only network")
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox"])
 for width in (320,390,1280):run(browser,width,True)
 run(browser,390,False)
 run(browser,390,True,from_dashboard=True)
 browser.close()
server.shutdown()
