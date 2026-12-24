import test from 'node:test';
import assert from 'node:assert/strict';
import {products,normalize,total,change,mergeGuest,hasUnpriced} from '../storefront/shop/cart-core.mjs';
test('confirmed prices for selected variants, delivery excluded',()=>{assert.deepEqual(Object.fromEntries(products.map(p=>[p.id,p.price])),{"hat-58":186,"wipes-3":139,"wipes-5":226,"shorts":434,"dress":null});assert.equal(total({'hat-58':2,'wipes-3':1,'wipes-5':1,shorts:1}),1171)});
test('no fictitious price or new add for unavailable dress',()=>{assert.deepEqual(change({},'dress',1),{});assert.equal(hasUnpriced({dress:1}),true);assert.deepEqual(change({dress:1},'dress',-1),{});assert.equal(total({dress:1}),0)});
test('guest/account cart continues to merge and clamp',()=>{assert.deepEqual(mergeGuest({'hat-58':1},{'hat-58':2,'wipes-3':1}),{'hat-58':2,'wipes-3':1});assert.deepEqual(normalize({'hat-58':99,bogus:1}),{'hat-58':20});assert.deepEqual(change({'wipes-3':1},'wipes-3',-1),{})});
