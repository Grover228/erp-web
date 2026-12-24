import { mkdir, cp, rename, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const root = resolve('dist');
await mkdir(resolve(root,'erp'), {recursive:true});
// The Workbox build has already generated the intact ERP service worker.
await rename(resolve(root,'index.html'),resolve(root,'erp/index.html'));
await cp('storefront/index.html',resolve(root,'index.html'));
await cp('storefront/robots.txt',resolve(root,'robots.txt'));
await cp('storefront/sitemap.xml',resolve(root,'sitemap.xml'));
await cp('storefront/kids.jpg',resolve(root,'kids.jpg'));
const erpPath=resolve(root,'erp/index.html');
const erpHtml=await readFile(erpPath,'utf8');
await writeFile(erpPath,erpHtml.replace('<head>','<head><meta name="robots" content="noindex, nofollow">'));
await cp('storefront/assets',resolve(root,'assets'),{recursive:true});
await cp('storefront/storefront-assets',resolve(root,'storefront-assets'),{recursive:true});
const authSource=await readFile('src/supabase.ts','utf8');
const url = authSource.match(/const supabaseUrl\s*=\s*"(https:\/\/[^"]+)"/)?.[1];
if (!url) throw Error('Cannot determine ERP auth storage key');
const key = 'sb-' + new URL(url).hostname.split('.')[0] + '-auth-token';
const route = await readFile('storefront/route.js','utf8');
await writeFile(resolve(root,'storefront-route.js'),route.replace('__ERP_AUTH_STORAGE_KEY__',key));
const erp=await readFile(resolve(root,'erp/index.html'),'utf8');
const site=await readFile(resolve(root,'index.html'),'utf8');
if (!erp.includes('id="root"') || !site.includes('href="/erp/"') || site.includes('id="root"') || !site.includes('Визуализации подготовлены')) throw Error('Invalid split entrypoints');
console.log('Verified public / and existing ERP /erp/');
import { build } from 'esbuild';
await mkdir(resolve(root,'shop'),{recursive:true});
await cp('storefront/shop/index.html',resolve(root,'shop/index.html'));
await cp('storefront/shop/shop.css',resolve(root,'shop/shop.css'));
await cp('storefront/shop/legal.css',resolve(root,'shop/legal.css'));
await cp('storefront/shop/legal.html',resolve(root,'shop/legal.html'));
const legal=await readFile(resolve(root,'shop/legal.html'),'utf8');for(const id of ['seller','payment','returns','offer','terms','privacy']){if(!legal.includes('id="'+id+'"'))throw Error('Missing legal section '+id);for(const page of [site,await readFile(resolve(root,'shop/index.html'),'utf8')])if(!page.includes('/shop/legal.html#'+id))throw Error('Missing legal footer link '+id);}
console.log('Verified legal page and footer links');
await build({entryPoints:['storefront/shop/shop.mjs'],bundle:true,platform:'browser',format:'esm',outfile:resolve(root,'shop/shop.js'),minify:true});
console.log('Verified isolated customer shop preview');

await cp('storefront/support-chat.css',resolve(root,'support-chat.css'));
await build({entryPoints:['storefront/support-chat.mjs'],bundle:true,platform:'browser',format:'esm',outfile:resolve(root,'support-chat.js'),minify:true});
