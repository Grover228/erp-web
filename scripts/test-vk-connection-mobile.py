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
calls=[]
fake_key='vk1.a.'+'X'*64
saved=None
fail=False
def metadata():
 return {'id':'11111111-1111-1111-1111-111111111111','communityId':123,'screenName':'streetstream','name':'Стритстрим','permissionsMask':4,'verifiedAt':'2026-12-30T15:00:00Z'}

def mock(route):
 global saved,fail
 req=route.request;url=urlparse(req.url)
 if url.netloc==urlparse(base).netloc:return route.continue_()
 if "supabase.co" not in url.netloc:return route.abort()
 headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}
 if req.method=="OPTIONS":return route.fulfill(status=204,headers=headers,body="")
 body=json.loads(req.post_data or "{}");action=body.get("action");calls.append((url.path,action))
 if url.path.startswith("/auth/v1/user"):data=user
 elif url.path.startswith("/rest/v1/employees"):data=[{**emp,"app_role":role,"role":role}]
 elif url.path.startswith("/rest/v1/user_profiles"):data=[{"role_code":role,"role":role}]
 elif url.path.endswith("/ozon-api-connections") and parse_qs(url.query).get("route")==["vk-connection"]:
  assert role=="admin"
  if action=="status":assert set(body)=={"action"}
  elif action=="inspect":assert set(body)=={"action"}
  elif action=="check":
   assert set(body)=={"action"}
   if fail:return route.fulfill(status=422,headers=headers,content_type="application/json",body=json.dumps({"ok":False,"code":"vk_rejected"}))
  elif action=="save":
   assert body=={"action":"save","community":"https://vk.ru/streetstream","token":fake_key,"expectedId":None}
   saved=metadata()
  else:raise AssertionError("No VK mutations")
  data={"ok":True,"readOnly":True,"configured":saved is not None,"connection":saved}
  if action=="inspect":data["snapshot"]={"fullAdminSettingsAvailable":False,"counters":{k:(33 if k=="market" else 0 if k in ["docs","topics"] else None) for k in ["addresses","albums","audios","audio_playlists","docs","market","photos","topics","videos","video_playlists","market_services","podcasts","articles","clips"]},"wallMode":1,"mainSection":2,"secondarySection":None,"linkCount":1,"ozonLinkCount":1,"marketEnabled":True,"marketApp":None,"hasGroupChannel":False,"messagesEnabled":None,"canCreateTopic":None,"canUploadDoc":None,"canMessage":None}
  assert fake_key not in json.dumps(data)
 elif url.path.endswith("/ozon-api-connections"):
  assert action=="status",body
  data={"connections":{"versions":[],"legacySellerConfigured":True,"legacySellerExpiry":"2027-01-31"}}
 elif url.path.endswith("/yandex-badge-control"):
  assert action=="status",body
  data={"ok":True,"state":{"enabled":False,"publishEnabled":False,"effectiveSync":False,"effectivePublish":False,"canEnableSync":False,"canEnablePublish":False,"canDisableSync":True,"exposure":0,"unresolved":False,"reasons":[]}}
 elif url.path.endswith("/chz-working-connection"):
  assert action=="status",body
  data={"configured":True,"omsIdHint":"…test","connectionHint":"…test","gis":{"active":True,"expiresAt":"2027-01-01T00:00:00Z"},"suz":{"active":False,"expiresAt":None,"lastPingOk":None}}
 elif url.path.endswith("/edo-lite-upd"):
  assert action in ("list","auth_status"),body
  data={"authorized":False,"expiresAt":None} if action=="auth_status" else {"documents":[],"draftEnabled":False,"sendEnabled":False,"authEnabled":False}
 elif url.path.endswith("/chz-intro-queue"):data={"queued":0,"awaitingSignature":0,"documents":[],"writeEnabled":False,"submitEnabled":False}
 elif url.path.endswith("/ozon-order-sync"):data={"rows":[],"total":0,"fresh":True}
 elif url.path.endswith("/website-orders-readonly"):data={"ok":True,"orders":[]}
 else:data=[]
 return route.fulfill(status=200,headers=headers,content_type="application/json",body=json.dumps(data))

def open_erp(page,path):
 page.goto(base+path)
 page.wait_for_selector("button[aria-label='Профиль пользователя']",timeout=25000)
 page.wait_for_selector("#app-splash",state="hidden",timeout=25000)
with sync_playwright() as p:
 for width in (320,390):
  browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM"),args=["--no-sandbox","--disable-dev-shm-usage","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--single-process"])
  role="admin"
  context=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=True,has_touch=True,service_workers="block")
  context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");")
  context.route("**/*",mock);page=context.new_page();errors=[];page.on("pageerror",lambda err:errors.append(str(err)))
  open_erp(page,"/erp/?erp_screen=dashboard")
  page.get_by_role("button",name="Профиль пользователя").first.click()
  page.get_by_role("button",name="Подключения",exact=True).click()
  center=page.get_by_role("region",name="Подключения");center.wait_for(timeout=25000)
  saved=None;fail=False
  assert center.get_by_role("button",name="ВКонтакте",exact=False).count()==1
  center.get_by_role("button",name="ВКонтакте",exact=False).click()
  panel=center.get_by_label("Подключение ВКонтакте")
  panel.get_by_text("Не настроен",exact=True).wait_for(timeout=25000)
  assert panel.locator("input[type=password]").count()==1
  assert panel.locator("input[type=password]").input_value()==""
  panel.get_by_label("Адрес или ID сообщества VK").fill("https://vk.ru/streetstream")
  panel.get_by_label("Ключ доступа сообщества VK").fill(fake_key)
  panel.get_by_role("button",name="Проверить и сохранить ключ").click()
  panel.get_by_text("Ключ проверен и сохранён.").wait_for(timeout=25000)
  assert panel.locator("input[type=password]").input_value()==""
  assert fake_key not in page.locator("body").inner_text()
  panel.get_by_role("button",name="Проверить подключение").click()
  panel.get_by_text("VK подтвердил доступ к сообществу.").wait_for(timeout=25000)
  panel.get_by_role("button",name="Снимок разделов сообщества").click()
  panel.get_by_text("Товары: 33",exact=False).wait_for(timeout=25000)
  panel.get_by_text("Обсуждения: 0",exact=False).first.wait_for(timeout=25000)
  assert panel.get_by_label("Снимок сообщества VK").get_by_text("неизвестно",exact=False).count()>0
  fail=True
  panel.get_by_role("button",name="Проверить подключение").click()
  panel.get_by_role("alert").get_by_text("VK не принял ключ сообщества.").wait_for(timeout=25000)
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
  assert not errors or all("Плагин недоступен" in e for e in errors),errors
  context.close();browser.close()
  print(f"PASS {width}: VK profile connection, key masked and cleared, mock save/check/refusal, no overflow")
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM"),args=["--no-sandbox","--disable-dev-shm-usage","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--single-process"])
 role="manager"
 context=browser.new_context(viewport={"width":390,"height":844},service_workers="block")
 context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");")
 context.route("**/*",mock);page=context.new_page();open_erp(page,"/erp/?erp_screen=connections")
 assert page.get_by_role("region",name="Подключения").count()==0
 page.get_by_role("button",name="Профиль пользователя").first.click()
 assert page.get_by_role("button",name="Подключения",exact=True).count()==0
 context.close();browser.close()
server.shutdown()
