import test from "node:test";
import assert from "node:assert/strict";
import {isTochkaRequest} from "./tochka-dispatch.mjs";
test("Tochka action or explicit provider always takes dedicated branch; Ozon request is unchanged",async()=>{
 for(const action of ["status","stage","activate_performance","activate_seller","rollback_seller","read_seller_candidate"]){const b={action,provider:"seller",secret:"synthetic"};const r=new Request("https://test.invalid",{method:"POST",body:JSON.stringify(b)});assert.equal(await isTochkaRequest(r),false);assert.deepEqual(await r.json(),b)}
 for(const action of ["tochka_status","tochka_verify_and_save","tochka_unknown"]){const b={action,token:"synthetic"};const r=new Request("https://test.invalid",{method:"POST",body:JSON.stringify(b)});assert.equal(await isTochkaRequest(r),true);assert.deepEqual(await r.json(),b)}
 const r=new Request("https://test.invalid",{method:"POST",headers:{"x-erp-connection-provider":"tochka"},body:"invalid"});assert.equal(await isTochkaRequest(r),true);assert.equal(await r.text(),"invalid");
});
