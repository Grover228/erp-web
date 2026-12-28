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
raw=subprocess.check_output(["node","--input-type=module","-e","import {reportSummary} from './supabase/functions/print-consumption-shadow/summary.mjs';console.log(JSON.stringify(reportSummary({queueRows:[],confirmationRows:[],qrLogsCount:0,from:'2026-12-19T00:00:00Z',to:'2026-12-26T00:00:00Z',days:7})))"],cwd=DIST.parent,text=True)
fixture=json.loads(raw)
def run(browser,width,business,authorized,capability=True):
 state={"calls":[]}
 def mock(route):
  req=route.request;url=urlparse(req.url)
  if url.netloc==urlparse(base).netloc:return route.continue_()
  if "supabase.co" not in url.netloc:return route.abort()
  headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}
  if req.method=="OPTIONS":return route.fulfill(status=204,headers=headers,body="")
  body=json.loads(req.post_data or "{}");status=200
  if url.path.startswith("/auth/v1/user"):data=user
  elif url.path.startswith("/rest/v1/employees"):data=[{**emp,"app_role":"admin" if business else "manager","role":"admin" if business else "manager","business_app_role":"admin" if business else "manager"}]
  elif url.path.startswith("/rest/v1/user_profiles"):data=[{"role_code":"admin" if business else "manager","role":"admin" if business else "manager","is_active":True}]
  elif url.path.endswith("/print-consumption-shadow"):
   state["calls"].append(body)
   if body=={"action":"capability"}:
    if capability:data={"readOnly":True,"enabled":True}
    else:status=403;data={"error":"owner_only"}
   else:
    assert body=={"days":7}
    if authorized:data=fixture
    else:status=403;data={"error":"owner_only"}
  else:data=[]
  return route.fulfill(status=status,headers=headers,content_type="application/json",body=json.dumps(data))
 context=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=width<500,has_touch=width<500,service_workers="block")
 context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token',"+json.dumps(json.dumps(session))+");localStorage.setItem('erp:last-screen','dashboard');")
 context.route("**/*",mock);page=context.new_page();page.goto(base+"/erp/?erp_screen=dashboard")
 page.wait_for_selector("button[aria-label='Профиль пользователя']",timeout=25000)
 if business:page.get_by_role('region',name='Печать этикеток').get_by_role('button',name='Печать этикеток',exact=True).click()
 region=page.get_by_role('region',name='Очередь печати')
 if business and capability:
  region.wait_for(timeout=25000);assert state['calls']==[{"action":"capability"}]
  region.get_by_role('button',name='Очередь печати').click()
  if authorized:
   region.get_by_text('Ожидают / приняты агентом',exact=True).wait_for(timeout=25000)
   assert region.get_by_text('Это не подтверждение физической печати.',exact=False).count()>0
  else:
   region.get_by_text('Состояние очереди не подтверждено.',exact=True).wait_for(timeout=25000)
  assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth+1'),"overflow"
  assert state['calls']==[{"action":"capability"},{"days":7}]
 else:
  page.wait_for_timeout(1000);assert not region.count() and state['calls']==([{'action':'capability'}] if business else [])
 context.close();print(f'PASS print-shadow {width}px business={business} authorized={authorized} capability={capability}: no auto-read, physical unknown and authorization, no overflow')
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox"])
 for width in (320,390,1280):run(browser,width,True,True)
 run(browser,390,True,False);run(browser,390,True,False,False);run(browser,390,False,False);browser.close()
server.shutdown()
