import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const html=read('storefront/index.html');const section=html.slice(html.indexOf('id="next"'),html.indexOf('</section>',html.indexOf('id="next"')));
const campaign='https://planeta.ru/campaigns/streetstream-kids';
test('three CTA links use exact approved external canonical campaign and preserve catalog/ERP paths',()=>{
 const links=[...html.matchAll(/<a\b[^>]*>/g)].map(m=>m[0]).filter(x=>x.includes(campaign));
 assert.equal(links.length,3);
 for(const a of links){assert.match(a,/href="https:\/\/planeta\.ru\/campaigns\/streetstream-kids"/);assert.match(a,/target="_blank"/);assert.match(a,/rel="noopener noreferrer"/)}
 assert.match(links[0],/class="nav-support"/);assert.match(links[1],/class="hero-campaign"/);assert.match(links[2],/class="button future-cta campaign-cta"/);
 assert.match(html,/class="nav-next" href="#next"/);assert.match(html,/href="\/shop\/"/);assert.match(html,/href="\/erp\/"/);
 assert.doesNotMatch(html,/planeta\.ru\/campaigns\/256618|\/api\/website-checkout/);
});
test('launch facts only; original approved media and visualization label, no fake progress or prelaunch copy',()=>{
 assert.match(section,/Сбор открыт/);assert.match(section,/Цель сбора/);assert.match(section,/250 000 ₽/);
 assert.match(section,/Детская футболка/);assert.match(section,/Детские шорты/);assert.match(section,/Детский комплект/);
 assert.match(section,/\/kids\.jpg/);assert.match(section,/\/storefront-assets\/kids-set-concept\.webp/);assert.match(section,/Визуализация будущей модели/);
 assert.doesNotMatch(section,/предзаказ скоро|пока не принимаем|предзаказ готовится|уже собрали|собрано|осталось \d|progressbar|<progress/i);
 assert.match(section,/Оплата и оформление предзаказа проходят на Planeta\.ru/);
 assert.doesNotMatch(section,/type="(submit|email|tel|password)"|<form\b|<input\b/);
});
