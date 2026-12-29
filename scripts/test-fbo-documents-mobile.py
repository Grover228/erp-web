"""Offline mobile smoke test. Run after npm run build with Python playwright + Chromium.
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
# Synthetic identifiers only; nothing connects to a real ERP or document provider.
sid="abcdefab-1111-2222-3333-abcdefabcdef"
selection={"id":sid,"route":"warehouse","status":"confirmed","created_at":"2026-01-01T00:00:00Z","boxes":[["pack"]],"summary":{"total":42,"toIntroduce":42,"alreadyIntroduced":0,"packs":[{"id":"pack","number":"TEST-PACK","quantity":42,"article":"TEST-001","name":"Тестовая партия","gtin":"","documents":[]}],"shipment":{"destination":"Тестовый склад"},"externalPvz":{"orderId":"test-id","orderNumber":"TEST-42","supplyId":"test-supply","verifiedItems":True,"apiState":"COMPLETED"}}}
state="needs_review"
upstream=0
unavailable=False
send_enabled=False
requests=[]
def mock(route):
    req=route.request; url=urlparse(req.url)
    if url.netloc==urlparse(base).netloc: return route.continue_()
    if "supabase.co" not in url.netloc: return route.abort()
    requests.append((req.method,url.path))
    headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}
    if req.method=="OPTIONS": return route.fulfill(status=204,headers=headers,body="")
    if req.method not in ("GET","POST","HEAD"): raise AssertionError("unexpected request "+req.method)
    if url.path.startswith("/auth/v1/user"): data=user
    elif url.path.startswith("/rest/v1/employees"): data=[emp]
    elif url.path.startswith("/rest/v1/user_profiles"): data=[{"role_code":"admin","role":"admin"}]
    elif url.path.endswith("/chz-fbo-introduction"):
        body=json.loads(req.post_data or "{}")
        assert body.get("action") in ("list","sync_linked_statuses"),body
        data={"documents":[selection]}
    elif url.path.endswith("/ozon-fbo-supply"):
        assert json.loads(req.post_data or "{}").get("action")=="sync_supply_states"
        data={}
    elif url.path.endswith("/edo-lite-upd"):
        body=json.loads(req.post_data or "{}")
        assert body.get("action") in ("list","auth_status"),body
        if body.get("action")=="auth_status": return route.fulfill(status=200,headers=headers,content_type="application/json",body='{"authorized":false}')
        if unavailable: return route.fulfill(status=503,headers=headers,body='{"error":"fixture unavailable"}')
        data={"documents":[{"id":"test-document","selection_id":sid,"filename":"TEST.xml","original_filename":"TEST.xml","order_number":"TEST-42","document_number":"TEST-UPD","document_date":"2026-01-01","quantity":42,"status":state,"edo_id":"test-edo","upstream_status":upstream,"last_error":"Fixture mismatch" if state=="needs_review" else None}],"draftEnabled":True,"sendEnabled":send_enabled}
    elif url.path.endswith("/chz-intro-queue"):
        assert json.loads(req.post_data or "{}").get("action")=="list"
        data={"queued":0,"awaitingSignature":0,"documents":[],"writeEnabled":False,"submitEnabled":False}
    elif url.path.endswith("/ozon-order-sync"): data={"rows":[],"total":0,"fresh":True}
    else: data=[]
    return route.fulfill(status=200,content_type="application/json",headers=headers,body=json.dumps(data))
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM"),args=["--no-sandbox"])
    for width in (320,390):
        context=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=True,has_touch=True,service_workers="block")
        context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+json.dumps(json.dumps(session))+");")
        context.route("**/*",mock)
        page=context.new_page(); errors=[];page.on("pageerror",lambda err:errors.append(str(err)))
        state="needs_review";upstream=0;unavailable=False;send_enabled=False
        page.goto(base+"/erp/?erp_screen=ozon&ozon_tab=fbo")
        card=page.locator(".fbo-docs-card").first
        card.wait_for(timeout=25000)
        card.get_by_text(re.compile(r"УПД: (Нужна сверка|Черновик создан · требуется сверка)")).wait_for()
        assert page.locator(".fbo-docs-card").count()==1
        assert card.get_by_role("button",name="Проверить УПД →").is_visible()
        assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
        assert card.bounding_box()["height"]<205,card.bounding_box() # ERP344 baseline at 320 px is 202.875, unchanged
        card.get_by_role("button",name="Проверить УПД →").click()
        panel=page.locator("#fbo-documents");panel.wait_for()
        assert panel.get_by_text(re.compile(r"Нужна сверка|требуется сверка")).count()
        assert page.get_by_role("button",name="Подписать и отправить").count()==0
        page.get_by_role("button",name="← К поставкам").click()
        state="ready_to_sign"; upstream=0; send_enabled=True
        page.get_by_role("button",name="Обновить УПД").click()
        card.get_by_role("button",name="К подписи →").wait_for()
        page.get_by_text("На подпись: 1",exact=True).wait_for()
        page.goto(base+"/erp/?erp_screen=dashboard")
        queue=page.get_by_role("region",name="На подпись",exact=True);header=queue.locator(".signature-priority-header")
        header.wait_for(timeout=25000)
        if header.get_attribute("aria-expanded")=="false":header.click()
        else:queue.get_by_role("button",name="Проверить готовность документов",exact=True).click()
        dash=page.get_by_label("УПД на подпись",exact=True)
        dash.get_by_text("УПД на подпись: 1",exact=True).wait_for(timeout=25000)
        toggle=dash.get_by_role("button",name=re.compile("Поставка TEST-42.*подписи",re.I))
        toggle.click()
        same_panel=dash.get_by_label("УПД ЭДО Лайт",exact=True)
        same_panel.wait_for()
        assert same_panel.get_by_role("button",name="Подписать и отправить").is_disabled()
        assert dash.get_by_label("УПД ЭДО Лайт",exact=True).count()==1
        link=dash.get_by_role("link",name="Открыть поставку TEST-42 →")
        link.click()
        panel.wait_for(timeout=25000)
        assert panel.get_by_text("На подпись",exact=False).count()
        page.get_by_role("button",name="← К поставкам").click()
        state="recipient_signed";upstream=4
        page.get_by_role("button",name="Обновить УПД").click()
        card.wait_for(state="hidden")
        page.get_by_label("Этап поставок").select_option("history")
        page.get_by_text("Подписан получателем",exact=False).first.wait_for()
        unavailable=True
        page.get_by_role("button",name="Обновить УПД").click()
        page.get_by_label("Этап поставок").select_option("active")
        card.get_by_text("УПД: Статус не подтверждён",exact=True).wait_for()
        assert not [e for e in errors if e!="Плагин недоступен"],errors
        context.close()
        print(f"PASS {width}: compact single card, review, shared signature link, final archive, unknown active")
    browser.close()
server.shutdown()
