"""Offline UI fixture, everything except local dev server blocked; no real ads calls."""
import json,os
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
base="http://127.0.0.1:5187"
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ["ERP_TEST_CHROMIUM"],args=["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--use-angle=swiftshader"])
 for width in (320,390,1200):
  for mode in ("running","uncertain","inactive"):
   ctx=b.new_context(viewport={"width":width,"height":844},service_workers="block")
   actual=[]
   def route(r):
    if urlparse(r.request.url).netloc==urlparse(base).netloc:return r.continue_()
    actual.append(r.request.url);return r.abort()
   ctx.route("**/*",route)
   pg=ctx.new_page();pg.goto(base+"/scripts/fixtures/ozon-pause-browser.html?mode="+mode);region=pg.get_by_role("region",name="Управление тестовой кампанией SAL-001")
   check=region.get_by_role("button",name="Проверить состояние кампании");check.wait_for();assert pg.locator("#calls").inner_text()=="[]"
   assert region.get_by_role("button",name="Подтверждаю отключение SAL-001").count()==0
   check.click()
   if mode=="inactive":
    region.get_by_text("Ozon подтвердил: кампания неактивна.").wait_for();assert json.loads(pg.locator("#calls").inner_text())==["sal001_pause_preview"]
   else:
    confirm=region.get_by_role("button",name="Подтверждаю отключение SAL-001");confirm.wait_for();confirm.click()
    if mode=="uncertain":
     region.get_by_text("Результат не подтверждён.",exact=False).wait_for();assert confirm.count()==0;check.click()
    region.get_by_text("Ozon подтвердил: кампания неактивна.").wait_for()
    assert json.loads(pg.locator("#calls").inner_text())==(["sal001_pause_preview","sal001_pause_confirm","sal001_pause_preview"] if mode=="uncertain" else ["sal001_pause_preview","sal001_pause_confirm"])
   assert pg.locator("#verified").inner_text()=="CAMPAIGN_STATE_INACTIVE";assert not actual,actual
   assert region.evaluate("e=>e.scrollWidth<=e.clientWidth+1"),width
   ctx.close()
 print("PASS 320/390/1200: preview then confirm, uncertain readback only, existing inactive no write; all external network blocked.")
 b.close()
