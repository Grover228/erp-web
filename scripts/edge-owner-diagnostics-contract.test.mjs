import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const previous=JSON.parse(fs.readFileSync(process.env.EDGE_DIAG_ROLLBACK || 'live-rollback.json'));
const next=JSON.parse(fs.readFileSync(process.env.EDGE_DIAG_CANDIDATE || 'owner-candidate.json'));
const triplets=[['ozon-promos-probe','ozon-promotions','ozon-promo-probe'],['chz-auth-test','chz-readonly-auth-test','legacy-auth-test'],['yandex-key-scope-readonly','yandex-badge-fbs-preview','key-scope']];
const uuid='12345678-1234-1234-1234-123456789abc';
function loader(p,{auth=true,role='admin',active=true,scope=['INVENTORY_AND_ORDER_PROCESSING'],envMissing=false,upstreamFailure=false}={}){
 const calls=[],env={SUPABASE_URL:'https://erp.test',SUPABASE_ANON_KEY:'fake-anon',SUPABASE_SERVICE_ROLE_KEY:'fake-service',SUPABASE_SECRET_KEYS:JSON.stringify({one:'fake-secret'}),YANDEX_MARKET_API_KEY:envMissing?'':'fake-market',OZON_CLIENT_ID:'2755428',OZON_API_KEY:'fake-ozon'};
 const db={auth:{getUser:async()=>auth?{data:{user:{id:'owner'}},error:null}:{data:{user:null},error:'invalid'}},from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:{app_role:role,role,is_active:active}})}),rpc:async()=>({data:null,error:null})};
 const fakeFetch=async(input,opts={})=>{const u=new URL(String(input)),payload=opts.body?JSON.parse(opts.body):null;calls.push({host:u.hostname,path:u.pathname,method:opts.method||'GET',payload});if(u.hostname==='erp.test'){
 if(u.pathname==='/auth/v1/user')return auth?Response.json({id:'owner'}):Response.json({},{status:401});
 if(u.pathname==='/rest/v1/employees')return Response.json([{app_role:role,is_active:active}]);
 if(u.pathname==='/rest/v1/chz_integration_state')return Response.json([{oms_id:'testing1234',oms_connection:'testing5678'}]); }
 if(u.hostname==='api-seller.ozon.ru'){
 if(u.pathname==='/v1/actions')return upstreamFailure?Response.json({message:'unavailable'},{status:502}):Response.json({result:[{id:21,title:'A',auto_add_dates:['2027-01-01']}]});
 if(u.pathname==='/v2/actions/auto-add/products/list')return Response.json({result:{products:[{product_id:17,offer_id:'test',sku:22,price:{amount:100}}],last_id:''}});
 if(u.pathname.includes('/delete'))throw Error('forbidden mutation test');}
 if(u.hostname==='api.partner.market.yandex.ru'&&u.pathname==='/v2/auth/token')return upstreamFailure?Response.json({},{status:403}):Response.json({result:{apiKey:{authScopes:scope}}});
 if(['markirovka.sandbox.crptech.ru','markirovka.crpt.ru'].includes(u.hostname)){
 if(u.pathname.endsWith('/auth/key'))return Response.json({uuid,data:'challenge'});
 if(u.pathname.endsWith('/auth/simpleSignIn'))return Response.json({uuidToken:uuid,expireDate:'2099-12-31T00:00:00Z'});
 if(u.pathname.endsWith('/balance/all'))return Response.json([{productGroupId:7,balance:1234}]); }
 throw Error('unapproved mock path '+u.href); };
 let handler;
 const files=new Map(p.files.map(f=>[f.name,f.content])),cache=new Map(),context=vm.createContext({URL,URLSearchParams,Request,Response,Headers,AbortSignal,TextDecoder,TextEncoder,Date,console,fetch:fakeFetch,Deno:{serve:h=>handler=h,env:{get:n=>env[n]}}});
 function local(name){if(cache.has(name))return cache.get(name).exports;const mod={exports:{}};cache.set(name,mod);const src=files.get(name);assert.ok(src,'file not found '+name);const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,allowJs:true}}).outputText;const f=vm.runInContext('(function(require,exports,module){'+js+'\n})',context);f(id=>id.startsWith('https://esm.sh/')?{createClient:()=>db}:id.startsWith('jsr:')?{}:local(path.posix.normalize(path.posix.join(path.posix.dirname(name),id))),mod.exports,mod);return mod.exports}
 local(p.entrypoint_path);assert.equal(typeof handler,'function');
 return {handler,calls};}
function request({method='POST',body={},query='',token='fake-service',origin='https://streetstream.ru',apiKey}={}){return new Request('https://fixture.test/function'+query,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(apiKey?{apikey:apiKey}:{}),...(origin?{Origin:origin}:{})},...(method==='POST'?{body:JSON.stringify(body)}:{})})}
async function response(x,args){const r=await x.handler(request(args));const raw=await r.text();let json;try{json=JSON.parse(raw)}catch{json=raw}if(json&&typeof json==='object')delete json.checked_at;return {status:r.status,json,cache:r.headers.get('cache-control'),cors:r.headers.get('access-control-allow-origin')}}
const cases={
 'ozon-promos-probe':[{},{method:'GET'},{method:'OPTIONS'},{body:{action:'delete_all_auto_add'}}],
 'chz-auth-test':[{body:{action:'challenge'}},{body:{action:'signin',uuid,signature:'YWJjZA=='}},{body:{action:'sign'}},{method:'GET'},{method:'OPTIONS'},{origin:'https://wrong.invalid',body:{action:'challenge'}}],
 'yandex-key-scope-readonly':[{},{method:'GET'},{token:null},{token:null,apiKey:'fake-secret'}]
};
for(const [old,target,selector] of triplets){
 test(old+' exact old contract in selector',async()=>{for(const args of cases[old]){const a=loader(previous[old]),b=loader(next[target]);assert.deepEqual(await response(a,args),await response(b,{...args,query:'?diagnostic='+selector}));assert.deepEqual(a.calls,b.calls);assert.ok(!b.calls.some(x=>x.path.includes('/delete')));}});
 test(old+' auth and upstream failures preserved',async()=>{for(const opts of [{auth:false},{role:'staff'},{envMissing:true},{upstreamFailure:true},{scope:['INVALID_SCOPE!']}]){const a=loader(previous[old],opts),b=loader(next[target],opts);const args=old==='chz-auth-test'?{body:{action:'challenge'}}:old==='yandex-key-scope-readonly'?{token:null}:{body:{action:'anything'}};assert.deepEqual(await response(a,args),await response(b,{...args,query:'?diagnostic='+selector}));assert.deepEqual(a.calls,b.calls);}});
 test(target+' primary unchanged, unknown route closed',async()=>{const a=loader(previous[target]),b=loader(next[target]);const req=target==='ozon-promotions'?{body:{action:'list_auto_add'}}:target==='chz-readonly-auth-test'?{body:{action:'config_status'}}:{body:{action:'invalid'}};assert.deepEqual(await response(a,req),await response(b,req));assert.deepEqual(a.calls,b.calls);
 for(const query of ['?diagnostic=other','?diagnostic='+selector+'&diagnostic='+selector]){const c=loader(next[target]);assert.equal((await response(c,{body:{action:'delete_all_auto_add'},query})).status,400);assert.deepEqual(c.calls,[]);}
 });
 test(target+' exact original primary & diagnostic bodies and JWT unchanged',()=>{const a=previous[target],o=previous[old],n=next[target];assert.equal(n.verify_jwt,a.verify_jwt);assert.equal(n.verify_jwt,o.verify_jwt);const dir=path.posix.dirname(n.entrypoint_path),get=(name)=>n.files.find(f=>f.name===path.posix.join(dir,name)).content;const normalize=s=>s.replace('Deno.serve(async','export default async').replace(/\}\);\s*$/,'}\n');assert.equal(get('primary-route.ts').replace('./preview-logic.mjs','../yandex-badge-fbs/logic.mjs'),normalize(a.files.find(f=>f.name===a.entrypoint_path).content));const oldSrc=o.files.find(f=>f.name===o.entrypoint_path).content;assert.equal(get('diagnostic-route.ts').replace('./diagnostic-logic.mjs','./logic.mjs'),normalize(old === 'ozon-promos-probe' ? oldSrc.replace('.select("app_role,role")','.select("app_role,role,is_active")').replace('if ((employee?.app_role || employee?.role) !== "admin")','if ((employee?.app_role || employee?.role) !== "admin" || employee?.is_active !== true)') : old === 'chz-auth-test' ? oldSrc.replace('rows[0].is_active===false','rows[0].is_active!==true') : oldSrc));});
}
for(const [old,target,selector] of triplets.slice(0,2))test(target+' inactive admin denied before upstream diagnostic call',async()=>{const b=loader(next[target],{active:false});const res=await response(b,{query:'?diagnostic='+selector,body:{action:'challenge'}});assert.equal(res.status,403);assert.ok(b.calls.every(x=>x.host==='erp.test'));});
