import test from 'node:test';
import assert from 'node:assert/strict';
import {quantityByArticle,qrAllocations} from './ozonFboQrBridge.mjs';
const selection={boxes:[["a","b"],["c"]],summary:{packs:[{id:"a",article:"A",quantity:21},{id:"b",article:"B",quantity:21},{id:"c",article:"A",quantity:21}]}};
const items=[{offer_id:"B",quantity:21},{offer_id:"A",quantity:42}];
test("transfer exact order and physical box composition to existing wizard",()=>{assert.deepEqual(quantityByArticle(selection.summary.packs),{A:42,B:21});assert.deepEqual(qrAllocations(selection,items),[{A:21,B:21},{A:21}]);});
test("reject changed Ozon quantities",()=>assert.throws(()=>qrAllocations(selection,[{offer_id:"A",quantity:21},{offer_id:"B",quantity:21}])));
