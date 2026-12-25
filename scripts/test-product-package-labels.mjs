import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { supportedPrintJobTypes } from '../supabase/functions/printer-queue/capabilities.mjs';
const require=createRequire(import.meta.url);
const {productLabelHtml,renderProductLabels,ean13}=require('../print-server/product-labels.cjs');
const profile=(n)=>({layoutVersion:1,quantity:n,label:{
 brand:'СТРИТСТРИМ',title:'САЛФЕТКИ МАРЛЕВЫЕ',subtitle:'для кухни и уборки  •  3 шт.',details:'20×20 см  •  4 слоя  •  100% хлопок',
 manufacturer:'Изготовитель: ИП Плодухин Алексей Алексеевич',address:'Россия, 430003, г. Саранск, ул. Рабочая, 111',article:'SAL-001',usage:'Не для медицинского применения',barcode:'2042288000653'
}});
test('capability allow-list protects all legacy agents and unknown job types',()=>{
 assert.deepEqual(supportedPrintJobTypes({}),['qr','test']);
 assert.deepEqual(supportedPrintJobTypes({agentProtocol:1,supportsChzLabels:true,supportsProductLabels:true}),['qr','test']);
 assert.deepEqual(supportedPrintJobTypes({agentProtocol:2,supportsChzLabels:true,supportsProductLabels:true}),['qr','test','chz_labels']);
 assert.deepEqual(supportedPrintJobTypes({agentProtocol:3,supportsChzLabels:true}),['qr','test','chz_labels']);
 assert.deepEqual(supportedPrintJobTypes({agentProtocol:3,supportsChzLabels:true,supportsProductLabels:true}),['qr','test','chz_labels','product_labels']);
 assert.deepEqual(supportedPrintJobTypes({agentProtocol:3,supportsProductLabels:true}),['qr','test','product_labels']);
});
test('4 finished kits render one template and request exactly four copies, not 12 wipes',async()=>{
 let result=await renderProductLabels(profile(4),async(markup,options)=>{
   assert.match(markup,/size:58mm 40mm/);assert.match(markup,/3 шт\./);assert.match(markup,/SAL-001/);
   assert.equal((markup.match(/class="label package-label"/g)||[]).length,1);
   assert.deepEqual(options,{copies:4});return 'mock-spool';
 });
 assert.equal(result,'mock-spool');
});
test('EAN raster from actual SVG rects independently decodes both products',()=>{
 const A=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
 const B=['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
 const C=['1110010','1100110','1101100','1000010','1011100','1001110','1010000','1000100','1001000','1110100'];
 const parity=['AAAAAA','AABABB','AABBAB','AABBBA','ABAABB','ABBAAB','ABBBAA','ABABAB','ABABBA','ABBABA'];
 for (const [barcode,article,num] of [['2042288000653','SAL-001',3],['2042288000660','SAL-005',5]]) {
   const p=profile(4);Object.assign(p.label,{barcode,article,subtitle:'для кухни и уборки  •  '+num+' шт.'});
   const markup=productLabelHtml(p),raster=Array(464).fill('0');
   assert.match(markup,/left:11\.125mm;top:24\.625mm;width:35\.625mm;height:11\.375mm/);
   for(const m of markup.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/g)){
    const [x,y,w,h]=m.slice(1).map(Number);assert.equal(y,0);assert.equal(w,3);assert.ok(h<=91);
    for(let j=x+89;j<x+89+w;j++)raster[j]='1';
   }
   const left=raster.indexOf('1'),right=raster.lastIndexOf('1');
   assert.ok(left>=33&&464-right-1>=21);assert.equal(right-left+1,285);
   const bits=Array.from({length:95},(_,i)=>raster[left+i*3+1]).join('');
   assert.equal(bits.slice(0,3),'101');assert.equal(bits.slice(45,50),'01010');assert.equal(bits.slice(-3),'101');
   let code='',patt='';
   for(let i=0;i<6;i++){const v=bits.slice(3+i*7,10+i*7);if(A.includes(v)){code+=A.indexOf(v);patt+='A';}else{assert.ok(B.includes(v));code+=B.indexOf(v);patt+='B';}}
   code=parity.indexOf(patt)+code;
   for(let i=0;i<6;i++){const v=bits.slice(50+i*7,57+i*7);assert.ok(C.includes(v));code+=C.indexOf(v);}
   assert.equal(code,barcode);assert.equal(bits,ean13(barcode));assert.match(markup,new RegExp(article)); 
   assert.match(markup,new RegExp(num+' шт\\.'));
 }
});
test('missing, unsafe, overlong data and wrong quantity fail before spooling',()=>{
 for(const q of [0,-1,1.5,5001,'4'])assert.throws(()=>productLabelHtml(profile(q)));
 for(const barcode of ['2042288000654','bad','123']){ const p=profile(4);p.label.barcode=barcode;assert.throws(()=>productLabelHtml(p)); }
 for(const brand of ['','A'.repeat(40),'A\nPRINT 99','A"','A~','A\\B']){const p=profile(4);p.label.brand=brand;assert.throws(()=>productLabelHtml(p));}
});
test('candidate wires gated enqueue only after zero allocated CHZ; queue protects product jobs from automatic retries',()=>{
 const production=readFileSync(new URL('../src/Production.tsx',import.meta.url),'utf8');
 const queue=readFileSync(new URL('../supabase/functions/printer-queue/index.ts',import.meta.url),'utf8');
 const sql=readFileSync(new URL('../supabase/migrations/20261225_product_package_label_queue.sql',import.meta.url),'utf8');
 assert.match(production,/setGeneratedBatchChz\(null\);[\s\S]{0,550}rpc\("enqueue_batch_product_labels"/);
 assert.match(queue,/\.in\("job_type", allowedJobTypes\)/);assert.match(queue,/job\.job_type !== "product_labels" && Number\(job\.attempts/);
 assert.match(sql,/create unique index print_jobs_one_product_label_batch/);
 assert.match(sql,/where id=p_batch_id for update/);assert.match(sql,/v_norm is distinct from 1::numeric/);
 assert.match(sql,/chz_product_mappings/);assert.match(sql,/and enabled/);assert.match(sql,/false,'САЛФЕТКИ МАРЛЕВЫЕ'/);
});
