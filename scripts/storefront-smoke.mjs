import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
const root=resolve('dist');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.webmanifest':'application/manifest+json'};
const config=JSON.parse(await readFile('vercel.json','utf8'));
const routes=new Map(config.rewrites.map(r=>[r.source,r.destination]));
const server=createServer(async(req,res)=>{
 try {
  let pathname=new URL(req.url,'http://localhost').pathname;
  pathname=routes.get(pathname)||pathname;
  if(pathname==='/')pathname='/index.html';
  const path=resolve(root,'.'+pathname);
  if(!path.startsWith(root+'/')||!(await stat(path)).isFile())throw Error('not found');
  res.writeHead(200,{'content-type':mime[extname(path)]||'application/octet-stream'});
  res.end(await readFile(path));
 } catch {res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
try {
 const get=async p=>{const r=await fetch(new URL(p,origin));assert.equal(r.status,200,p);return r};
 const site=await(await get('/')).text();
 const erp=await(await get('/erp/')).text();
 assert.equal(await(await get('/erp')).text(),erp);
 assert.match(site,/href="\/erp\/"/);
 assert.doesNotMatch(site,/id="root"/);
 assert.match(erp,/id="root"/);
 assert.match(erp,/<meta name="robots" content="noindex, nofollow">/);
 assert.match(site,/<link rel="canonical" href="https:\/\/streetstream.ru\/"/);
 assert.doesNotMatch(site,/name="robots" content="noindex/);
 assert.match(await(await get('/robots.txt')).text(),/Sitemap: https:\/\/streetstream.ru\/sitemap.xml/);
 const sitemap=await(await get('/sitemap.xml')).text();
 assert.equal((sitemap.match(/<loc>/g)||[]).length,1);
 assert.match(sitemap,/<loc>https:\/\/streetstream.ru\/<\/loc>/);
 assert.doesNotMatch(sitemap,/erp/);
 assert.equal(config.headers.filter(h=>h.source.startsWith('/erp')&&h.headers.some(v=>v.key==='X-Robots-Tag'&&v.value.includes('noindex'))).length,2);
 assert.match(site,/Визуализации подготовлены/);
 assert.doesNotMatch(site,/Иллюстрация цеха/);
 assert.doesNotMatch(site,/class="shop-preview" data-reveal/);
 assert.match(site,/От идеи к производству/);
 assert.match(site,/Завтра/);
 assert.equal((site.match(/https:\/\/www\.ozon\.ru\/highlight\/podborka-tovarov-5301619\//g)||[]).length,7);
 assert.equal((site.match(/https:\/\/www\.ozon\.ru\/seller\/shop-joy-2755428\//g)||[]).length,1);
 assert.equal((site.match(/https:\/\/www\.ozon\.ru\/product\//g)||[]).length,8);
 const css=await(await get('/assets/storefront-v9.css')).text();
 assert.match(css,/section#products\{padding-bottom:22px/);
 assert.match(css,/future\{display:grid;grid-template-columns:1.18fr 1fr;align-items:stretch/);
 assert.match(css,/future-main\{display:flex;flex-direction:column/);
 const references=[...site.matchAll(/(?:href|src)="(\/[^"]+)"/g),...erp.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map(m=>m[1]);
 for(const p of references)await get(p);
 const manifest=await(await get('/manifest.webmanifest')).json();
 assert.equal(manifest.start_url,'/');assert.equal(manifest.scope,'/');assert.equal(manifest.id,undefined);
 assert.equal(await(await get('/erp-push-sw.js')).text(),await readFile('public/erp-push-sw.js','utf8'));
 assert.match(await(await get('/sw.js')).text(),/erp-push-sw\.js/);
 console.log('PASS public /, ERP /erp and /erp/, '+references.length+' local HTML resources, PWA start_url/scope/id, push SW');
}finally{server.close()}
