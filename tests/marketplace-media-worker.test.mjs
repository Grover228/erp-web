import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ozonGallery,yandexGallery,planGallery,payload,readback,photo} from '../supabase/functions/marketplace-media-worker/logic.mjs';
const origin='https://test.supabase.co';
const old=Array.from({length:8},(_,i)=>'https://ir.ozone.ru/s3/'+(i+1)+'.jpg');
const newUrls=['1','2','3'].map(i=>origin+'/storage/v1/object/public/product-images/ozon/'+i.repeat(8)+'-1111-1111-1111-111111111111.jpg');
const remote={id:123,offer_id:'led-haval',primary_image:[old[0]],images:[old[1]],color_image:[old[7]]};
const cur=ozonGallery(remote,'led-haval',123,origin),ref={pictures:old,color:''};
const plan=planGallery(cur,ref,[3,4,6,7,8],newUrls,origin,'ozon');
test('eight photos, three new, exact five common and retained color image',()=>{
 assert.deepEqual(plan.after,[...newUrls,old[2],old[3],old[5],old[6],old[7]]);
 assert.deepEqual(payload('ozon','led-haval',plan),{items:[{offer_id:'led-haval',primary_image:newUrls[0],images:plan.after.slice(1),color_image:old[7]}]});
 assert.deepEqual(plan.before,old.slice(0,2));
});
test('marketplace write contains photos and identity only',()=>assert.deepEqual(payload('yandex','led-haval',plan),{offerMappings:[{offer:{offerId:'led-haval',pictures:plan.after}}]}));
test('identity or incomplete gallery is rejected',()=>{
 assert.throws(()=>ozonGallery(remote,'led-chery',123,origin));assert.throws(()=>ozonGallery(remote,'led-haval',124,origin));
 assert.throws(()=>yandexGallery({offer:{offerId:'other'}},'led-haval',origin));
 assert.throws(()=>planGallery(cur,{pictures:old.slice(0,6)},[3,4,6,7,8],newUrls,origin,'ozon'));
});
test('reject unsafe URLs or duplicate slides',()=>{
 for(const url of ['http://ir.ozone.ru/x','https://ir.ozone.ru.evil.test/x','https://user@ir.ozone.ru/x','https://127.0.0.1/x'])assert.equal(photo(url,origin),false);
 assert.throws(()=>planGallery(cur,ref,[3,3],newUrls,origin,'ozon'));
 assert.throws(()=>planGallery(cur,ref,[3,4,6,7,8],['https://evil.test/x'],origin,'ozon'));
});
test('readback is not verified merely by count or rehosting',()=>{
 assert.equal(readback(plan,{pictures:plan.after,color:cur.color}).matches,true);
 assert.equal(readback(plan,{pictures:plan.after.map((x,i)=>i===0?old[0]:x),color:cur.color}).matches,false);
 assert.equal(readback(plan,{pictures:plan.after,color:''}).matches,false);
 assert.equal(readback(plan,cur).unchanged,true);
});
import {imageGrid,verifyRehostedGrid} from '../supabase/functions/marketplace-media-worker/logic.mjs';
const grid=(r,g,b)=>imageGrid({width:100,height:150,data:Uint8Array.from({length:100*150*4},(_,i)=>[r,g,b,255][i%4])});
test('CDN similarity permits small compression difference and rejects swaps',()=>{
 const src=[grid(20,90,140),grid(190,50,35),grid(45,200,85)];
 const cdn=[grid(21,89,142),grid(189,50,36),grid(44,199,86)];
 assert.equal(verifyRehostedGrid(src,cdn).matches,true);
 assert.equal(verifyRehostedGrid(src,[cdn[1],cdn[0],cdn[2]]).matches,false);
 assert.equal(verifyRehostedGrid([src[0],src[0]],[cdn[0],cdn[0]]).matches,false);
});
