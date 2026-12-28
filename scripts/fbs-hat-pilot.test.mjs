import test from "node:test";
import assert from "node:assert/strict";
import {fbsHatPilotTasks,deferredHatPublication,HAT_PILOT_ARTICLE,HAT_PILOT_SKU,pilotTaskLabel} from "../src/pages/fbsHatPilot.mjs";
const one={posting_number:"1-2-3",status:"awaiting_packaging",products:[{offer_id:HAT_PILOT_ARTICLE,sku:HAT_PILOT_SKU,quantity:1}]};
const list=rows=>({fresh:true,total:rows.length,rows});
test("one incoming order immediately requires preparation but is not signable",()=>{const [t]=fbsHatPilotTasks(list([one]));assert.equal(t.needsSignature,true);assert.equal(t.signable,false);assert.equal(t.noLabelConfirmed,false)});
test("cancellation removes task; unrelated and invalid SKU ignored",()=>{assert.deepEqual(fbsHatPilotTasks(list([{...one,status:"cancelled"},{...one,posting_number:"3-2-1",products:[{...one.products[0],sku:"1"}]}])),[])});
test("multiple units keep ordinary route",()=>{const [t]=fbsHatPilotTasks(list([{...one,products:[{...one.products[0],quantity:2}]}]));assert.equal(t.needsSignature,false);assert.equal(t.noLabelConfirmed,false)});
test("stale, partial, duplicate lists are unknown",()=>{assert.equal(fbsHatPilotTasks({...list([one]),fresh:false}),null);assert.equal(fbsHatPilotTasks({...list([one]),total:2}),null);assert.equal(fbsHatPilotTasks(list([one,one])),null)});
const exact={article:HAT_PILOT_ARTICLE,sku:HAT_PILOT_SKU,available:21,physicalReady:true,ownershipConfirmed:true,exactWarehouseZero:true,cardEligible:true,blocked:false,activePilot:false};
test("availability candidate cap one without introduction flag",()=>assert.equal(deferredHatPublication(exact),1));
test("all readiness evidence required",()=>{for(const key of ["physicalReady","ownershipConfirmed","exactWarehouseZero","cardEligible"])assert.equal(deferredHatPublication({...exact,[key]:false}),0);assert.equal(deferredHatPublication({...exact,blocked:true}),0);assert.equal(deferredHatPublication({...exact,activePilot:true}),0);assert.equal(deferredHatPublication({...exact,article:"other"}),0)});

test("dashboard row never calls a pre-scan task signable, stage labels reflect progress",()=>{
 assert.equal(pilotTaskLabel(null),"Требуется подпись · сканировать шапку");
 assert.match(pilotTaskLabel({stage:"signature"}),/документ готов/);
 assert.match(pilotTaskLabel({stage:"verify"}),/проверяет/);
 assert.match(pilotTaskLabel({stage:"bind"}),/привязка/);
 assert.match(pilotTaskLabel({stage:"bound"}),/подтверждены/);
});
