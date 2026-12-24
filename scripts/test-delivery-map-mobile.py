"""Local synthetic storefront regression; no real Ozon/customer auth/transactions."""
import json, os, subprocess, time
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
CHROME=os.environ.get('DELIVERY_TEST_CHROME',str(ROOT.parent/'playwright-browser/chromium'))
PORT=8767
BASE=f'http://127.0.0.1:{PORT}'
server=subprocess.Popen(['python','-m','http.server',str(PORT),'--bind','127.0.0.1','--directory',str(ROOT/'dist')],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
def setup(page,verified=False,owner=False):
    # No live customer account, phone, or payment. Ozon response fixtures only.
    fake={'access_token':'synthetic.token.for.preview.only','refresh_token':'synthetic-refresh','expires_at':4102444800,'expires_in':3600,'token_type':'bearer','user':{'id':'00000000-0000-0000-0000-000000000001','phone':'70000000000','phone_confirmed_at':'2026-12-24T00:00:00Z','aud':'authenticated','role':'authenticated','app_metadata':{},'user_metadata':{},'created_at':'2026-12-24T00:00:00Z'}}
    if owner: fake['user']['phone']=None;fake['user']['phone_confirmed_at']=None;fake['user']['email_confirmed_at']='2026-12-24T00:00:00Z'
    page.add_init_script("localStorage.setItem('streetstream.shop.guest.v1', JSON.stringify({'wipes-3':1}));"+("localStorage.setItem('streetstream-customer-auth-v1',"+json.dumps(json.dumps(fake))+");" if verified else ""))
    state={'pointsFail':False,'quoteFail':False,'calls':0,'tileOK':0,'draftCalls':0}
    def route_customer(route):
        url=route.request.url
        if 'save_customer_order_draft' in url:
            b=route.request.post_data_json;assert b['p_proof']=='test-proof-only' and b['p_recipient_name']=='Тестовый покупатель';assert b.get('p_contact_phone')==('79990000000' if owner else None);state['draftCalls']+=1;route.fulfill(status=200,json={'ok':True,'draft':{'id':'00000000-0000-0000-0000-000000000022','status':'test_awaiting_payment','total_kopecks':23400}})
        elif 'customer_carts' in url: route.fulfill(status=200,json={'items':{'wipes-3':1}} if route.request.method=='GET' else {})
        elif 'customer_profiles' in url:route.fulfill(status=200,json={'display_name':'Тест'})
        elif 'customer_order_drafts' in url:route.fulfill(status=200,json=([{'id':'00000000-0000-0000-0000-000000000022','status':'test_awaiting_payment','total_kopecks':23400,'created_at':'2026-12-24T00:00:00Z','pickup_address':'Тестовый ПВЗ'}] if state['draftCalls'] else []))
        elif 'customer_orders' in url:route.fulfill(status=200,json=[])
        else:route.fulfill(status=200,json=fake['user'])
    page.route('https://b90c67a9264dea448e7e4d1d937a657f.supa.tatnet.cloud/**',route_customer)
    def delivery(route):
        b=route.request.post_data_json;action=b.get('action')
        if action=='status':route.fulfill(json={'ok':True,'pointsEnabled':True,'quoteEnabled':not owner,'phoneVerificationEnabled':False,'draftEnabled':not owner})
        elif action=='owner-status':route.fulfill(json={'ok':True,'ownerPilot':owner})
        elif action=='points':
            state['calls']+=1
            if state['pointsFail']:route.fulfill(status=503,json={'ok':False,'code':'delivery_unavailable'});return
            lat,long=b['lat'],b['long']
            route.fulfill(json={'ok':True,'clusters':[],'points':[{'id':'123','address':'Тестовый ПВЗ — Пролетарская улица, 25','name':'Пункт Ozon','lat':lat+.003,'long':long+.004,'distanceKm':0.4},{'id':'124','address':'Тестовый ПВЗ — Советская улица, 75','name':'Пункт Ozon','lat':lat-.003,'long':long-.006,'distanceKm':0.5}]})
        elif action in ('quote','owner-quote'):
            assert action==('owner-quote' if owner else 'quote');assert b.get('pilotPhone')==('79990000000' if owner else None)
            assert 'testPhone' not in b and 'phone' not in b and b.get('phoneConsent') is True
            if state['quoteFail']:route.fulfill(status=409,json={'ok':False,'code':'quote_unavailable'});return
            assert route.request.headers.get('authorization','').startswith('Bearer synthetic')
            route.fulfill(json={'ok':True,'draftProof':'test-proof-only','quote':{'goodsKopecks':13900,'deliveryKopecks':9500,'totalKopecks':23400,'currency':'RUB','estimated':True,'deliveries':[{'from':'2026-12-25T17:00:00Z','to':'2026-12-26T18:00:00Z','schema':'FBS'}]}})
        else:raise AssertionError('unexpected action '+action)
    page.route('**/api/ozon-delivery',delivery)
    page.on('response',lambda r:state.__setitem__('tileOK',state['tileOK']+1) if 'tile.openstreetmap.org' in r.url and r.ok else None)
    return state
try:
 with sync_playwright() as p:
  browser=p.chromium.launch(executable_path=CHROME,headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--use-angle=swiftshader'])
  for width in [320,390]:
   page=browser.new_page(viewport={'width':width,'height':844},device_scale_factor=1,is_mobile=True,has_touch=True,timezone_id='Europe/Moscow')
   errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
   owner=width==390
   state=setup(page,verified=True,owner=owner)
   page.goto(BASE+'/shop/',wait_until='domcontentloaded')
   page.locator('#total').get_by_text('139 ₽').wait_for(timeout=10000) if False else page.wait_for_function("document.getElementById('total').textContent.includes('139')")
   page.locator('#delivery-open').click()
   page.locator('#delivery-dialog').wait_for()
   page.locator('.delivery-point').first.wait_for(timeout=15000)
   assert page.locator('.leaflet-container').count()==1, 'Leaflet map did not initialize'
   assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),f'overflow outer {width}'
   assert page.locator('#delivery-dialog').bounding_box()['width']<=width+1
   page.locator('#delivery-city').fill('Москва')
   page.get_by_role('button',name='Москва',exact=True).first.click()
   page.locator('.delivery-point').first.wait_for(timeout=15000)
   page.locator('#delivery-address').fill('Советская')
   assert page.locator('.delivery-point').count()==1
   page.locator('.delivery-point').click()
   assert page.locator('#delivery-choose').is_enabled()
   if width==390:
    page.screenshot(path=str(ROOT.parent/'delivery-mobile-390-synthetic.png'))
   page.locator('#delivery-choose').click()
   assert not page.locator('#delivery-dialog').is_visible()
   assert 'Советская' in page.locator('#delivery-selected').inner_text()
   assert '139' in page.locator('#total').inner_text()
   if owner:
    page.locator('#delivery-owner-phone').wait_for(timeout=10000);page.locator('#delivery-owner-phone').fill('+7 999 000 00 00')
   page.locator('#delivery-consent').check()
   page.locator('#delivery-calc').wait_for()
   # Session fixture may be blocked if GoTrue validates fake JWT; report actual result.
   if page.locator('#delivery-calc').is_enabled():
    page.locator('#delivery-calc').click()
    page.get_by_text('Предварительный итог:').wait_for(timeout=10000)
    assert '234' in page.locator('#delivery-quote').inner_text()
    page.locator('#delivery-recipient-name').fill('Тестовый покупатель');page.locator('#delivery-save-draft').click();page.get_by_text('Тестовый заказ сохранён:',exact=False).wait_for(timeout=10000);assert state['draftCalls']==1;assert '234' in page.locator('#draft-orders').inner_text()
    state['quoteFail']=True
    page.locator('#delivery-calc').click()
    page.get_by_text('Не удалось подтвердить доставку всех товаров.',exact=False).wait_for(timeout=10000)
    quote='verified synthetic quote / draft / failure PASS'
   else:
    assert 'Проверка номера' in page.locator('#delivery-verification-status').inner_text()
    quote='verified phone refused by auth fixture (safe gate)'
   assert '139' in page.locator('#total').inner_text()
   page.locator('#delivery-open').click();page.locator('#delivery-back').click()
   assert not page.locator('#delivery-dialog').is_visible()
   print(width,'px: real Leaflet, city, address, point select, back, preserved cart:',quote,'OSM tiles loaded:',state['tileOK'],'JS errors:',errors)
   assert not errors,errors
   page.close()
  browser.close()
finally:
 server.terminate()
