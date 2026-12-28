import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSkuIdentityRegistry,financeLookupArticles} from '../supabase/functions/_shared/ozonSkuIdentity.mjs';
const DETAIL={offer_id:'Led-gti',sku:2107421495,sources:[{sku:2107421495},{sku:'2107421495'}]};
const OTHER={offer_id:'sal-001',sku:6693390039};
const finish=(...details)=>{const r=createSkuIdentityRegistry();for(const d of details)r.addDetail(d);return r.finish('2026-12-28T13:26:39.173Z')};
test('GTI database mapping retains official exact case; finance grouping remains normalized',()=>{
 const {rows,finance,articles}=finish(DETAIL,OTHER);
 assert.deepEqual(rows,[{sku:'2107421495',article:'Led-gti',updated_at:'2026-12-28T13:26:39.173Z'},{sku:'6693390039',article:'sal-001',updated_at:'2026-12-28T13:26:39.173Z'}]);
 assert.equal(finance.get('2107421495'),'led-gti');assert.equal(finance.get('6693390039'),'sal-001');
 assert.deepEqual(articles,['Led-gti','led-gti','sal-001']);
});
test('duplicate identical official rows are deduplicated; multiple SKUs for one exact article allowed',()=>{
 assert.equal(finish(DETAIL,DETAIL).rows.length,1);
 assert.equal(finish({...DETAIL,sources:[{sku:'2107421496'}]}).rows.length,2);
});
test('conflicting same SKU or casefold collision is never silently overwritten',()=>{
 assert.throws(()=>finish(DETAIL,{offer_id:'led-gti',sku:2107421495}),/ambiguous_official_sku_mapping/);
 assert.throws(()=>finish(DETAIL,{offer_id:'other',sku:2107421495}),/ambiguous_official_sku_mapping/);
 assert.throws(()=>finish(DETAIL,{offer_id:'led-gti',sku:2107421496}),/ambiguous_official_finance_article/);
});
test('ERP lookup includes both exact and finance keys without changing other articles',()=>{
 assert.deepEqual(financeLookupArticles(['Led-gti','sal-001','Led-gti',null,'']),['Led-gti','led-gti','sal-001']);
});
test('both deployed mapping writers pass all official details to exact registry before upsert; no inventory mutation in helper',()=>{
 for(const name of ['ozon-analytics','ozon-sync']){
  const src=readFileSync(new URL('../supabase/functions/'+name+'/index.ts',import.meta.url),'utf8');
  assert.match(src,/for \(const detail of detailItems\) identities\.addDetail\(detail\)/);
  assert.match(src,/rows: skuMappingRows, finance:/);
  assert.match(src,/\.from\("ozon_sku_mappings"\)\s*\.upsert\(skuMappingRows, \{ onConflict: "sku" \}\)/);
  assert.doesNotMatch(src,/String\(detail\?\.offer_id \|\| ""\)\.toLowerCase\(\)/);
  assert.ok(src.indexOf('identities.finish()')<src.indexOf('.from("ozon_sku_mappings")'));
 }
 const helper=readFileSync(new URL('../supabase/functions/_shared/ozonSkuIdentity.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(helper,/\.from\(|\.rpc\(|fetch\(|stock_available|reservation|inventory/);
});
