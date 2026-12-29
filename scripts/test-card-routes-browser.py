"""Integrated actual UI components; all external traffic mocked or blocked."""
import os,json
from urllib.parse import urlparse,parse_qs
from playwright.sync_api import sync_playwright
base="http://127.0.0.1:5187"
calls=[]
allowed={
('ozon-gallery-editor','description-pilot','preview'):{'before':'old fixture','after':'new fixture','locked':True},
('ozon-gallery-editor','edit-pilot','load'):{'base':{'fields':[{'id':4191,'name':'Описание','type':'String','value':'fixture text'}],'gallery':None},'prior':None},
('ozon-gallery-editor','photo-reconcile','preview'):{'results':[{'offer':'sal-001','state':'same'}]},
('ozon-api-connections','api-probe',None):{'outcome':'success','httpStatus':200,'elapsedMs':1},
('yandex-market-readonly',None,'badge_preview'):{'ok':True,'rows':[],'count':0,'matched':0,'primaryFree':0,'primaryReserved':0},
('yandex-market-readonly',None,'badge_orders_preview'):{'ok':True,'orders':[]},
('yandex-badge-control',None,'status'):{'ok':True,'enabled':False,'publishEnabled':False,'effectiveSync':False,'effectivePublish':False,'exchangeMode':'exclusive_pool'},
}
headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'}
def mock(r):
 req=r.request;u=urlparse(req.url)
 if u.netloc==urlparse(base).netloc:return r.continue_()
 if 'supabase.co' not in u.netloc:return r.abort()
 if req.method=='OPTIONS':return r.fulfill(status=204,headers=headers,body='')
 if u.path.startswith('/functions/v1/'):
  fn=u.path.split('/')[-1];route=parse_qs(u.query).get('route',[None])[0];body=json.loads(req.post_data or '{}');action=body.get('action')
  key=(fn,route,action);assert key in allowed,(key,body);calls.append((fn,route,action,body.get('method')))
  data=dict(allowed[key])
  if fn=='ozon-api-connections':data['method']=body['method']
 elif u.path.startswith('/rest/v1/'):
  table=u.path.split('/')[-1]
  assert req.method=='GET',req.method
  data=[{'offer_id':'sal-001','product_id':None,'ozon_product_id':7376136612,'sync_status':'ok','remote_snapshot':{},'draft_payload':{},'imported_at':'2026-12-28'}] if table=='ozon_product_cards' else []
 else:data={}
 return r.fulfill(status=200,headers=headers,content_type='application/json',body=json.dumps(data))
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ["ERP_TEST_CHROMIUM"],args=["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--use-angle=swiftshader"])
 for width in (320,390):
  calls.clear();ctx=b.new_context(viewport={"width":width,"height":900},service_workers="block");ctx.route("**/*",mock);pg=ctx.new_page()
  pg.goto(base+"/scripts/fixtures/card-routes-browser.html")
  pg.locator("#desc summary").click();pg.get_by_role("button",name="Сверить описание с Ozon").click();pg.get_by_text("old fixture",exact=False).wait_for()
  pg.get_by_role("button",name="Открыть карточку Ozon").click();pg.locator("#edit textarea").wait_for()
  pg.get_by_role("button",name="Сверить фото с Ozon").click();pg.get_by_text("Сверено: 1 · Совпало: 1",exact=False).wait_for()
  pg.get_by_role("button",name="Диагностика API",exact=True).click();pg.locator("#probe").get_by_role("button",name="Проверить",exact=True).first.click();pg.get_by_text("Ozon HTTP 200 · Доступен",exact=False).wait_for()
  pg.get_by_role("button",name="Сверить LED-остатки").click();pg.get_by_text("Все артикула · 0").wait_for();pg.get_by_role("button",name="Посмотреть заказы LED").click();pg.get_by_text("Заказы LED · 0").wait_for()
  got={(fn,route,action) for fn,route,action,_ in calls};assert got==set(allowed),(got,allowed)
  print(f'PASS {width}px actual Supabase FunctionsClient URL query route exact four Ozon calls + two Yandex read-only actions, no mutation')
  ctx.close()
 b.close()
