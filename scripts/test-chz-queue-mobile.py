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
paths=[]
queue_count=0
queue_error=False
def mock(route):
    req=route.request; url=urlparse(req.url)
    if url.netloc==urlparse(base).netloc: return route.continue_()
    if "supabase.co" not in url.netloc: return route.abort()
    paths.append((req.method,url.path))
    headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}
    if req.method=="OPTIONS": return route.fulfill(status=204,headers=headers,body="")
    if url.path.startswith("/auth/v1/user"): data=user
    elif url.path.startswith("/rest/v1/employees"): data=[emp]
    elif url.path.startswith("/rest/v1/user_profiles"): data=[{"role_code":"admin","role":"admin"}]
    elif url.path.startswith("/rest/v1/colors"): data=[{"id":"example-color","name":"Белый (тест)","hex":"#ffffff","is_active":True}]
    elif url.path.endswith("/chz-intro-queue"):
        request=json.loads(req.post_data or "{}")
        assert request.get("action")=="list",request
        if queue_error: return route.fulfill(status=503,headers=headers,body='{"error":"fixture unavailable"}')
        data={"queued":queue_count,"awaitingSignature":queue_count,"documents":[],"writeEnabled":False,"submitEnabled":False}
    elif url.path.endswith("/ozon-order-sync"): data={"rows":[],"total":0,"fresh":True,"refreshedAt":"2026-12-24T11:00:00Z"}
    elif url.path.endswith("/chz-working-connection"): data={"configured":False,"omsIdHint":None,"connectionHint":None,"gis":{"active":False,"expiresAt":None},"suz":{"active":False,"expiresAt":None,"lastPingOk":None}}
    elif url.path.endswith("/chestny-znak-auth"): data={"configured":False,"connected":False,"gisConnected":False,"expiresAt":None}
    else: data=[]
    return route.fulfill(status=200,content_type="application/json",headers=headers,body=json.dumps(data))

def luminance(rgb):
    vals=[float(x)/255 for x in rgb.removeprefix("rgb(").removesuffix(")").split(",")]
    return sum(p*(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for p,v in zip((.2126,.7152,.0722),vals))
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM"),args=["--no-sandbox"])
    context=browser.new_context(viewport={"width":390,"height":844},device_scale_factor=1,is_mobile=True,has_touch=True,service_workers="block")
    context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");localStorage.setItem('erp:theme','dark');")
    context.route("**/*",mock)
    page=context.new_page(); errors=[];page.on("pageerror",lambda err:errors.append(str(err)))
    page.goto(base+"/erp/?erp_screen=dashboard")
    page.wait_for_selector("button[aria-label='Открыть меню']",timeout=25000)
    page.wait_for_selector("#app-splash",state="hidden",timeout=25000)
    queue=page.locator("[data-dashboard-block='signature']"); header=queue.locator("button").first
    header.wait_for();page.get_by_text("На подпись: 0 кодов",exact=True).wait_for()
    assert header.get_attribute("aria-expanded")=="false"
    assert page.locator("[data-dashboard-block]").evaluate_all("(els)=>els.slice(0,3).map(e=>e.dataset.dashboardBlock)")==["signature","fbs","fbs-returns"]
    assert queue.bounding_box()["height"]<75,queue.bounding_box()
    assert page.locator("html").get_attribute("data-erp-theme")=="dark"
    for width in (320,390):
        page.set_viewport_size({"width":width,"height":844})
        assert page.locator(".erp-topbar").first.bounding_box()["height"]<=58
        assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
        assert luminance(header.evaluate("(el)=>getComputedStyle(el).backgroundColor"))<.2
        assert luminance(header.evaluate("(el)=>getComputedStyle(el).color"))>.5
    header.click();assert header.get_attribute("aria-expanded")=="true"
    assert queue.get_by_text("Пилот очереди ещё не включён.",exact=False).is_visible()
    header.click();assert header.get_attribute("aria-expanded")=="false"
    queue_count=3
    page.reload();page.get_by_text("На подпись: 3 кодов",exact=True).wait_for()
    page.wait_for_function("document.querySelector('[data-dashboard-block=signature] button').getAttribute('aria-expanded')==='true'")
    assert luminance(header.evaluate("(el)=>getComputedStyle(el).backgroundColor"))<.3
    assert luminance(header.evaluate("(el)=>getComputedStyle(el).color"))>.4
    assert queue.get_by_text("Сформировать документ · 3 шт.",exact=True).is_disabled()
    header.click();assert header.get_attribute("aria-expanded")=="false"
    page.get_by_role("button",name="Настроить порядок").click()
    page.get_by_role("button",name="Ниже: На подпись").click()
    page.get_by_role("button",name="Готово",exact=True).click()
    assert page.locator("[data-dashboard-block]").evaluate_all("(els)=>els.slice(0,2).map(e=>e.dataset.dashboardBlock)")==["fbs","signature"]
    page.reload();page.get_by_text("На подпись: 3 кодов",exact=True).wait_for()
    assert page.locator("[data-dashboard-block]").evaluate_all("(els)=>els.slice(0,2).map(e=>e.dataset.dashboardBlock)")==["fbs","signature"]
    page.get_by_role("button",name="Настроить порядок").click()
    page.get_by_role("button",name="Сбросить порядок").click()
    page.get_by_role("button",name="Готово",exact=True).click()
    assert page.locator("[data-dashboard-block]").evaluate_all("(els)=>els.slice(0,2).map(e=>e.dataset.dashboardBlock)")==["signature","fbs"]
    queue_error=True; page.reload()
    page.get_by_text("На подпись: —",exact=True).wait_for()
    assert page.get_by_text("На подпись: 0 кодов",exact=True).count()==0
    assert not errors,errors
    assert not any(method not in ("GET","POST","OPTIONS","HEAD") for method,url in paths),paths
    print("PASS: exact 249 compact dark header and signature queue zero/positive/error, verified first order, user reorder, persistence, reset; all network intercepted, no mutations.")
    browser.close()
server.shutdown()
