import { mkdir, cp, rename, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const root = resolve('dist');
await mkdir(resolve(root,'erp'), {recursive:true});
// The Workbox build has already generated the intact ERP service worker.
await rename(resolve(root,'index.html'),resolve(root,'erp/index.html'));
await cp('storefront/index.html',resolve(root,'index.html'));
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
