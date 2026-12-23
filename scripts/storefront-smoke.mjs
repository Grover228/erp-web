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
 assert.match(site,/Визуализации подготовлены/);
 assert.doesNotMatch(site,/Иллюстрация цеха/);
 const references=[...site.matchAll(/(?:href|src)="(\/[^"]+)"/g),...erp.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map(m=>m[1]);
 for(const p of references)await get(p);
 const manifest=await(await get('/manifest.webmanifest')).json();
 assert.equal(manifest.start_url,'/');assert.equal(manifest.scope,'/');assert.equal(manifest.id,undefined);
 assert.equal(await(await get('/erp-push-sw.js')).text(),await readFile('public/erp-push-sw.js','utf8'));
 assert.match(await(await get('/sw.js')).text(),/erp-push-sw\.js/);
 console.log('PASS public /, ERP /erp and /erp/, '+references.length+' local HTML resources, PWA start_url/scope/id, push SW');
}finally{server.close()}
