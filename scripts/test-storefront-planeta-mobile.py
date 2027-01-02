"""Local candidate screenshots and navigation checks. All third-party traffic intercepted."""
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright,expect
import os,threading,http.server,functools
DIST=Path(__file__).resolve().parent.parent/'dist'
OUT=Path(os.environ.get('PLANETA_SCREENSHOTS','/tmp/planeta-383-preview'));OUT.mkdir(parents=True,exist_ok=True)
URL='https://planeta.ru/campaigns/streetstream-kids'
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(DIST)));threading.Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('STOREFRONT_TEST_CHROME','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in (320,390,768,1024,1440):
  height=900 if width>=768 else 844
  ctx=browser.new_context(viewport={'width':width,'height':height},device_scale_factor=1,is_mobile=width<721,has_touch=width<721,reduced_motion='reduce')
  visits=[]
  def route(r):
   url=r.request.url
   if url==URL:
    visits.append(url);r.fulfill(status=200,content_type='text/html',body='<title>Planeta link fixture</title><p>External campaign destination test, not platform content.</p>');return
   if url.startswith(base):r.continue_()
   else:r.abort()
  ctx.route('**/*',route);page=ctx.new_page();errs=[];page.on('pageerror',lambda e:errs.append(str(e)))
  page.goto(base+'/?site=1',wait_until='networkidle');page.evaluate('document.fonts.ready')
  assert page.locator('h1').inner_text().startswith('В движении')
  expect(page.locator('header .nav-support')).to_be_visible()
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
  cta=page.locator('.hero-campaign')
  expect(cta).to_be_visible();assert cta.get_attribute('href')==URL
  assert page.locator('header .nav-support').evaluate('(e)=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1}')
  if width==1440:page.screenshot(path=str(OUT/'desktop-hero.png'),animations='disabled')
  if width==390:page.screenshot(path=str(OUT/'mobile-hero.png'),animations='disabled')
  if width>=721:
   page.locator('header .nav-next').click();assert page.evaluate('location.hash')=='#next'
  campaign=page.locator('#next');campaign.scroll_into_view_if_needed()
  expect(campaign.get_by_role('heading',name='Первая детская коллекция.')).to_be_visible()
  expect(campaign.get_by_text('250 000 ₽')).to_be_visible();expect(campaign.get_by_text('Сбор открыт')).to_be_visible()
  campaign.locator('img').evaluate('(e)=>e.decode()')
  img=campaign.locator('img').evaluate('(e)=>e.currentSrc')
  assert img.endswith('/storefront-assets/kids-set-concept.webp' if width<=720 else '/kids.jpg'),img
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
  assert not errs,errs
  if width==1440:campaign.screenshot(path=str(OUT/'desktop-campaign.png'),animations='disabled')
  if width==390:campaign.screenshot(path=str(OUT/'mobile-campaign.png'),animations='disabled')
  for selector in ['header .nav-support','.hero-campaign','#next .campaign-cta']:
   link=page.locator(selector)
   assert link.get_attribute('href')==URL
   link.scroll_into_view_if_needed()
   with ctx.expect_page() as event:link.click()
   popup=event.value;popup.wait_for_load_state();assert popup.url==URL;expect(popup.locator('p')).to_have_text('External campaign destination test, not platform content.');popup.close()
  assert visits==[URL,URL,URL]
  assert page.locator('a[href="/shop/"]').count()>=2 and page.locator('a[href="/erp/"]').count()==1
  print(f'PASS {width}px: exact three external CTA popups, original image, no overflow, ERP/catalog links preserved; Planeta response mocked.')
  ctx.close()
 browser.close()
server.shutdown()
