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
    elif url.path.endswith("/chz-working-connection"): data={"configured":False,"omsIdHint":None,"connectionHint":None,"gis":{"active":False,"expiresAt":None},"suz":{"active":False,"expiresAt":None,"lastPingOk":None}}
    elif url.path.endswith("/chestny-znak-auth"): data={"configured":False,"connected":False,"gisConnected":False,"expiresAt":None}
    else: data=[]
    return route.fulfill(status=200,content_type="application/json",headers=headers,body=json.dumps(data))
def luminance(rgb):
    vals=[float(x)/255 for x in rgb.removeprefix("rgb(").removesuffix(")").split(",")]
    return sum(p*(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for p,v in zip((.2126,.7152,.0722),vals))
def get_color(locator, property):
    return locator.evaluate("(el,p)=>getComputedStyle(el)[p]",property)
def report(page,label):
    # Count visible plain/light surfaces, and inspect actual contrast of direct text.
    results=page.evaluate(r"""() => {
      const els=[...document.querySelectorAll('#root *')].filter(e=>e.getBoundingClientRect().width>0 && e.getBoundingClientRect().height>0);
      const rgb=s=>s.match(/rgba?\((\d+), (\d+), (\d+)/)?.slice(1,4).map(Number);
      const lum=a=>a&&a.reduce((s,v,i)=>s+[.2126,.7152,.0722][i]*(v/255<=.04045?v/255/12.92:((v/255+.055)/1.055)**2.4),0);
      const light=els.filter(e=>{const st=getComputedStyle(e);return e.getBoundingClientRect().width>=32&&e.getBoundingClientRect().height>=24&&st.backgroundColor!=='rgba(0, 0, 0, 0)'&&lum(rgb(st.backgroundColor))>.55&&!e.hasAttribute('data-erp-color-swatch')});
      const lows=[];
      for(const el of els) {
        const t=[...el.childNodes].filter(c=>c.nodeType===3).map(c=>c.textContent.trim()).join(' ').trim();
        if(!t||el.tagName==='SCRIPT')continue;
        const fg=lum(rgb(getComputedStyle(el).color));
        let p=el, b;
        while(p){const st=getComputedStyle(p);if(st.backgroundImage.includes('gradient')){break};if(st.backgroundColor!=='rgba(0, 0, 0, 0)'){b=lum(rgb(st.backgroundColor));break;}p=p.parentElement}
        if(fg!==undefined&&b!==undefined && (Math.max(fg,b)+.05)/(Math.min(fg,b)+.05)<4.5){lows.push({text:t.slice(0,70),color:getComputedStyle(el).color,background:p&&getComputedStyle(p).backgroundColor,tag:el.tagName})}
      }
      return {visible:els.length,light:light.map(e=>[e.tagName,e.textContent?.slice(0,70),getComputedStyle(e).backgroundColor]).slice(0,10),low:lows.slice(0,15)};
    }""")
    print(label,json.dumps(results,ensure_ascii=False))
    return results

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM"),args=["--no-sandbox","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"])
    context=browser.new_context(viewport={"width":390,"height":844},device_scale_factor=1,is_mobile=True,has_touch=True,service_workers="block")
    context.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token', "+ json.dumps(json.dumps(session))+");")
    context.route("**/*",mock)
    page=context.new_page(); page.on("pageerror",lambda err:print("PAGE ERROR",err))
    page.goto(base+"/erp/")
    page.wait_for_selector("button[aria-label='Открыть меню']",timeout=25000)
    page.wait_for_selector("#app-splash",state="hidden",timeout=25000)
    page.wait_for_timeout(1000)
    assert page.locator("html").get_attribute("data-erp-theme")=="light"
    root=page.locator("#root > div").first
    light_bg=get_color(root,"backgroundImage")
    assert "238, 244, 255" in light_bg,light_bg
    page.get_by_role("button",name="Открыть меню").click()
    page.locator('label:has(input[value="dark"])').click()
    assert page.locator("html").get_attribute("data-erp-theme")=="dark"
    assert page.evaluate("localStorage.getItem('erp:theme')")=="dark"
    dark_bg=get_color(root,"backgroundImage")
    assert light_bg!=dark_bg,(light_bg,dark_bg)
    page.locator("aside button").first.click()
    page.wait_for_timeout(300)
    dashboard=report(page,"dashboard-dark")
    assert not dashboard["light"],dashboard["light"]
    # Header dropdown inherits themed surfaces, text and focus.
    page.locator("button[title='example@erp.test']").click()
    dropdown=page.get_by_text("Выйти",exact=True)
    assert luminance(get_color(dropdown,"backgroundColor"))<.1
    assert luminance(get_color(dropdown,"color"))>.35
    page.locator("button[title='example@erp.test']").click()
    page.reload();page.wait_for_selector("button[aria-label='Открыть меню']")
    assert page.locator("html").get_attribute("data-erp-theme")=="dark"
    def compact_header(page, width, theme):
        page.set_viewport_size({"width":width,"height":844})
        toolbar=page.locator(".erp-topbar").first
        toolbar.wait_for()
        box=toolbar.bounding_box()
        assert box["height"]<=58,(width,theme,box)
        title=toolbar.locator(".erp-topbar-title").first
        assert title.is_visible()
        assert get_color(title,"whiteSpace")=="nowrap"
        elements=toolbar.locator(".erp-topbar-icon,.erp-topbar-profile").all()
        rects=[el.bounding_box() for el in elements]
        assert len(rects)>=2 and all(r["height"]>=39 and r["width"]>=39 for r in rects),rects
        assert max(r["y"] for r in rects)-min(r["y"] for r in rects)<3,(width,theme,rects)
        assert all(r["x"]>=0 and r["x"]+r["width"]<=width for r in rects),rects
        assert not toolbar.locator(".erp-topbar-subtitle").is_visible()
        print("compact-header",width,theme,round(box["height"],1),"px")
    for menu in ["Моя смена","Производство","Склад","Финансы","Ozon","Честный ЗНАК","Справочники"]:
        page.get_by_role("button",name="Открыть меню").click()
        page.locator("aside button").filter(has_text=menu).first.click()
        page.wait_for_timeout(900)
        info=report(page,menu+" dark")
        assert info["visible"]>15
        # All ordinary visible backgrounds should be below daylight luminance.
        assert not info["light"],(menu,info["light"])
        if menu in ("Честный ЗНАК","Справочники"):
            # Disabled controls are intentionally lower contrast, but all active labels must remain readable.
            assert not [v for v in info["low"] if v["tag"]!="BUTTON"],(menu,info["low"])
        if menu=="Моя смена":
            for width in (320,390): compact_header(page,width,"dark")
            assert page.locator(".erp-topbar-title").inner_text()=="Моя смена"
            page.get_by_role("button",name="Назад",exact=True).click()
            page.wait_for_timeout(250)
            assert page.locator(".erp-topbar-title").inner_text()=="Дашборд"
            page.get_by_role("button",name="Открыть меню").click()
            page.locator("aside button").filter(has_text="Моя смена").first.click()
            page.wait_for_timeout(200)
    page.get_by_role("button", name="Цвета и размеры").click()
    page.wait_for_selector("[data-erp-color-swatch]")
    swatch=page.locator("[data-erp-color-swatch]").first
    assert get_color(swatch,"backgroundColor")=="rgb(255, 255, 255)"
    page.get_by_role("button",name="+ Добавить").click()
    page.get_by_text("Новый цвет",exact=True).wait_for()
    modal=report(page,"variant-modal-dark")
    assert not modal["light"],modal["light"]
    select=page.locator("select").last
    assert luminance(get_color(select,"backgroundColor"))<.1
    assert luminance(get_color(select,"color"))>.65
    page.get_by_role("button",name="×",exact=True).click()
    # Scanner entrypoint; a fake camera is already provided by Chromium.
    page.evaluate("localStorage.setItem('erp:last-screen','scanner')")
    page.reload();page.wait_for_selector("button[aria-label='Открыть меню']")
    page.wait_for_timeout(1200)
    scanner=report(page,"scanner-dark")
    assert not scanner["light"],scanner["light"]
    assert page.get_by_text("Проверка вибрации",exact=True).count()==0
    assert page.get_by_text("Проверить вибрацию (1 сек)",exact=True).count()==0
    # System preference follows browser live, and light restores base colors.
    page.get_by_role("button",name="Открыть меню").click()
    page.locator('label:has(input[value="system"])').click()
    page.emulate_media(color_scheme="dark")
    page.wait_for_function("document.documentElement.dataset.erpTheme==='dark'")
    page.emulate_media(color_scheme="light")
    page.wait_for_function("document.documentElement.dataset.erpTheme==='light'")
    page.locator('label:has(input[value="light"])').click()
    assert page.evaluate("localStorage.getItem('erp:theme')")=="light"
    page.locator("aside button").first.click()
    assert get_color(root,"backgroundImage")==light_bg
    for width in (320,390): compact_header(page,width,"light")
    page.set_viewport_size({"width":1024,"height":844})
    page.get_by_role("button",name="Открыть меню").click()
    assert page.locator(".erp-menu-build").is_visible()
    page.locator("aside button").filter(has_text="Моя смена").first.click()
    page.wait_for_timeout(250)
    assert page.locator(".erp-topbar-subtitle").is_visible()
    page.set_viewport_size({"width":390,"height":844})
    page.get_by_role("button",name="Открыть меню").click()
    page.locator("aside button").filter(has_text="Справочники").first.click()
    page.get_by_role("button",name="Цвета и размеры").click()
    page.get_by_role("button",name="+ Добавить").click()
    page.get_by_text("Новый цвет",exact=True).wait_for()
    select=page.locator("select").last
    assert luminance(get_color(select,"backgroundColor"))>.85
    assert luminance(get_color(select,"color"))<.1
    # Printing is deliberately light: the dark CSS is scoped to screen media.
    page.get_by_role("button",name="×",exact=True).click()
    page.get_by_role("button",name="Открыть меню").click()
    page.locator('label:has(input[value="dark"])').click()
    page.locator("aside button").first.click()
    page.emulate_media(media="print")
    assert get_color(root,"backgroundImage")==light_bg
    page.emulate_media(media="screen")
    assert get_color(root,"backgroundImage")!=light_bg
    # The public storefront never has a dark ERP attribute or ERP radio selector.
    page.goto(base+"/?site=1")
    assert page.locator("html").get_attribute("data-erp-theme") is None
    assert page.locator(".erp-theme-picker").count()==0
    page.goto(base+"/shop/")
    assert page.locator("html").get_attribute("data-erp-theme") is None
    assert page.locator(".erp-theme-picker").count()==0
    # Guest ERP login still respects persisted device choice.
    guest=browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    guest.route("**/*",mock)
    guest.add_init_script("localStorage.setItem('erp:theme','dark');")
    gp=guest.new_page(); gp.goto(base+"/erp/")
    gp.wait_for_selector("input[type='password']")
    gp.wait_for_selector("#app-splash",state="hidden",timeout=25000)
    login=report(gp,"login-dark")
    assert not login["light"],login["light"]
    field=gp.locator("input[type=password]")
    assert luminance(get_color(field,"backgroundColor"))<.1
    assert luminance(get_color(field,"color"))>.65
    print("PASS: mobile ERP night/light, persistence, system change, eight modules, scanner, modal, true color swatches, profile dropdown, login and public-site isolation; all network mocked.")
    browser.close()
server.shutdown()
