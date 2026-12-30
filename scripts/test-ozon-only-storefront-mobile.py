import os, threading, http.server, functools
from playwright.sync_api import sync_playwright
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory='dist'))
threading.Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
chrome=os.environ['STOREFRONT_TEST_CHROME']
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=chrome,args=['--no-sandbox','--disable-dev-shm-usage'])
    for width in [320,390,1200]:
        page=browser.new_page(viewport={'width':width,'height':850},is_mobile=width<500)
        vk='https://vk.ru/streetstream13'
        vk_requests=[]
        def vk_route(route):
            vk_requests.append(route.request.url)
            route.fulfill(status=200,content_type='text/plain',body='VK navigation fixture')
        page.context.route(vk, vk_route)
        page.route('**/*',lambda route: route.continue_() if route.request.url.startswith(base) or route.request.url == vk else route.abort())
        def verify_vk_link():
            link=page.get_by_role('link',name='Стритстрим ВКонтакте',exact=True)
            assert link.count()==1
            assert link.get_attribute('href')==vk
            assert link.get_attribute('target')=='_blank'
            assert 'noopener' in link.get_attribute('rel').split()
            link.scroll_into_view_if_needed()
            assert link.is_visible()
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            before=len(vk_requests)
            with page.expect_popup() as opened:
                link.click()
            popup=opened.value
            popup.wait_for_load_state()
            assert popup.url==vk
            assert len(vk_requests)==before+1
            popup.close()
        page.goto(base+'/shop/')
        page.locator('.catalog-variant-card').first.wait_for()
        assert page.locator('.catalog-variant-card').count()==9
        assert page.locator('.catalog-variant-card a.ozon-catalog-buy').count()==9
        assert page.locator('#cart,#account,#auth,#delivery-pickup').count()==0
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        wipes=page.locator('.catalog-variant-card').filter(has_text='Салфетки').first
        assert wipes.locator('a.ozon-catalog-buy').get_attribute('href').endswith('/6693390039/')
        wipes.locator('[data-variant-id="wipes-5"]').click()
        assert wipes.locator('a.ozon-catalog-buy').get_attribute('href').endswith('/6735909597/')
        page.locator('[data-variant-id="bini-black-56"]').click()
        black=page.locator('.catalog-variant-card').filter(has_text='Шапка бини · Чёрный').first
        assert black.locator('a.ozon-catalog-buy').get_attribute('href')=='https://www.ozon.ru/highlight/podborka-tovarov-5301619/'
        assert 'Коллекция' in black.locator('a.ozon-catalog-buy').inner_text()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert not vk_requests, 'VK must not load before link activation'
        verify_vk_link()
        page.goto(base+'/')
        assert len(vk_requests)==1, 'VK must not load on home page'
        verify_vk_link()
        assert page.get_by_role('link',name='Сотрудникам').get_attribute('href')=='/erp/'
        assert not page.get_by_role('link',name='Личный кабинет').count()
        page.close()
        print(f'PASS {width}px: catalog, exact SKU selection, fallback, no embedded checkout, ERP and VK links')
    browser.close()
server.shutdown()
