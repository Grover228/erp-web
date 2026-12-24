"""Synthetic catalog UI regression, no live requests/stock changes."""
import json, os, subprocess,time
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]; PORT=8778; BASE=f'http://127.0.0.1:{PORT}'
master=json.loads(subprocess.check_output(['node','--input-type=module','-e',"import{master}from './supabase/functions/website-catalog-readonly/catalog-master.mjs';console.log(JSON.stringify(master.filter(x=>!x.excluded).map(x=>({id:x.id,price:x.price,available:x.checkoutAllowed}))));"],cwd=ROOT))
server=subprocess.Popen(['python','-m','http.server',str(PORT),'--bind','127.0.0.1','--directory',str(ROOT/'dist')],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
 time.sleep(.5)
 with sync_playwright() as p:
  browser=p.chromium.launch(executable_path=os.environ.get('DELIVERY_TEST_CHROME',str(ROOT.parent/'playwright-browser/chromium')),headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--use-angle=swiftshader'])
  for width in [320,390]:
   page=browser.new_page(viewport={'width':width,'height':844},device_scale_factor=1,is_mobile=True,has_touch=True)
   page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(BASE) else r.abort())
   page.route('**/api/website-catalog',lambda r:r.fulfill(json={'ok':True,'variants':master}))
   page.route('**/api/ozon-delivery',lambda r:r.fulfill(json={'ok':True,'pointsEnabled':False,'quoteEnabled':False}))
   errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   page.goto(BASE+'/shop/');page.locator('#catalog .catalog-variant-card').first.wait_for(timeout=10000)
   page.locator('#catalog-status').wait_for(state='hidden',timeout=10000)
   assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
   cyan50=page.locator('[data-variant-id="bini-cyan-50"]');cyan50.click();card=cyan50.locator('xpath=ancestor::article');assert '201' in card.locator('.variant-price').inner_text();assert card.get_by_text('Нет в наличии').is_visible();assert card.get_by_role('button',name='В корзину').is_disabled()
   page.locator('[data-variant-id="bini-cyan-52"]').click();assert '208' in page.locator('[data-variant-id="bini-cyan-52"]').locator('xpath=ancestor::article').locator('.variant-price').inner_text()
   assert page.locator('[data-variant-id="bini-pink-36-40"]').count()==0
   wipes=page.locator('[data-variant-id="wipes-3"]');wipes.click();wcard=wipes.locator('xpath=ancestor::article');assert wcard.get_by_role('button',name='В корзину').is_enabled();wcard.get_by_role('button',name='В корзину').click();assert '139' in page.locator('#total').inner_text();assert page.locator('#count').inner_text()=='1'
   assert not errors,errors
   print(width,'px PASS: color sizes 201/208, unavailable, no excluded variant, available wipes and cart')
   if width==390:page.screenshot(path=str(ROOT.parent/'website-catalog-mobile-preview.png'),full_page=True)
   page.close()
  browser.close()
finally:server.terminate();server.wait()
