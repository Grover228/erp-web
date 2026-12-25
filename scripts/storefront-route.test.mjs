import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
const script=readFileSync(new URL('../storefront/route.js',import.meta.url),'utf8');
const cases=[
 ['anonymous','/','','',false,false,false,null],
 ['signed in old root','/','','',false,true,false,'/erp/'],
 ['signed in public explicit','/','?site=1','#products',false,true,false,null],
 ['signature push','/','?erp_screen=dashboard&erp_sign_queue=1','',false,false,false,'/erp/?erp_screen=dashboard&erp_sign_queue=1'],
 ['shift push','/','?erp_screen=employee-home','',false,false,false,'/erp/?erp_screen=employee-home'],
 ['pickup returns push','/','?erp_screen=ozon&ozon_tab=return-acceptance','',false,false,false,'/erp/?erp_screen=ozon&ozon_tab=return-acceptance'],
 ['FBS push','/','?erp_screen=ozon&ozon_tab=fbs','',false,false,false,'/erp/?erp_screen=ozon&ozon_tab=fbs'],
 ['Android valera','/','?valera=1&source=android&profile=work','',false,false,false,'/erp/?valera=1&source=android&profile=work'],
 ['valera hash','/','','#valera',false,false,false,'/erp/#valera'],
 ['installed PWA','/','','',true,false,false,'/erp/'],
 ['iOS PWA','/','','',false,false,true,'/erp/'],
 ['auth code','/','?code=example','',false,false,false,'/erp/?code=example'],
 ['auth grant','/','','#access_token=test&refresh_token=test',false,false,false,'/erp/#access_token=test&refresh_token=test'],
 ['auth error','/','?error=denied&error_description=example','',false,false,false,'/erp/?error=denied&error_description=example'],
 ['old index.html','/index.html','','',false,false,false,'/erp/'],
 ['public anchor','/','','#products',false,false,false,null],
 ['legacy outranks explicit public','/','?site=1&erp_screen=ozon','#abc',false,true,false,'/erp/?site=1&erp_screen=ozon#abc'],
];
for (const [name,pathname,search,hash,standalone,session,ios,expected] of cases) test(name,()=>{
 let actual=null;
 vm.runInNewContext(script,{URLSearchParams,location:{pathname,search,hash,replace:v=>{actual=v}},window:{matchMedia:()=>({matches:standalone})},navigator:{standalone:ios},localStorage:{getItem:()=>session?'present':null}});
 assert.equal(actual,expected);
});
test('blocked storage fails safe for anonymous',()=>{
 let actual=null;
 vm.runInNewContext(script,{URLSearchParams,location:{pathname:'/',search:'',hash:'',replace:v=>{actual=v}},window:{matchMedia:()=>({matches:false})},navigator:{standalone:false},localStorage:{getItem:()=>{throw Error('denied')}}});
 assert.equal(actual,null);
});
