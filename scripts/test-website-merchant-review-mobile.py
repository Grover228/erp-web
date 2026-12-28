import os,threading,http.server,functools
from playwright.sync_api import sync_playwright
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory='dist'));threading.Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('STOREFRONT_TEST_CHROME','/workspace/scratch/5971b69ab284/historical-front-326/.test-browsers/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in (320,390,1200):
  page=browser.new_page(viewport={'width':width,'height':850},is_mobile=width<500);calls=[]
  def route(r):
   if r.request.url.startswith(base+'/api/ozon-delivery'):
    data=r.request.post_data_json;assert data['action']=='points';calls.append(data);r.fulfill(json={'ok':True,'points':[{'id':'123','address':'ПВЗ макет'}]});return
   if r.request.url.startswith(base):r.continue_()
   else:r.abort()
  page.route('**/*',route)
  page.goto(base+'/shop/direct/');page.locator('#direct-products .card').first.wait_for()
  assert page.locator('#direct-products .card').count()==2
  assert '149' in page.locator('#direct-products .card').nth(0).inner_text() and '229' in page.locator('#direct-products .card').nth(1).inner_text()
  page.locator('#direct-item').select_option('wipes-5');page.locator('#direct-qty').fill('2');assert '458' in page.locator('#direct-goods').inner_text()
  assert page.get_by_role('link',name='Купить на Ozon').count()==2
  assert not page.get_by_role('button',name='Перейти к оплате').is_enabled()
  assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
  page.wait_for_function("document.querySelector('#direct-cities option[value=Саранск]')")
  page.locator('#direct-city').fill('Саранск');page.locator('#direct-find-point').click();page.locator('#direct-point').select_option('123')
  assert 'Точный расчёт после подтверждения контакта' in page.locator('#direct-rate').inner_text()
  assert len(calls)==1 and set(calls[0])=={'action','lat','long','zoom'}
  assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
  page.close();print('PASS',width,'px: direct pilot, Ozon links, read-only point picker, no payment')
 browser.close()
server.shutdown()
