import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateDemand,isOpenProduction,hasPendingSubmission} from './demand.mjs';
test("existing 378 codes are needed by previous 1050-piece order",()=>assert.deepEqual(calculateDemand({quantity:420,free:378,otherDemand:378}),{quantity:420,allocated:0,free:378,otherDemand:378,covered:0,toOrder:420}));
test("use only surplus of same GTIN",()=>assert.equal(calculateDemand({quantity:420,free:500,otherDemand:378}).toOrder,298));
test("all covered, no paid order",()=>assert.equal(calculateDemand({quantity:420,free:500}).toOrder,0));
test("existing allocated codes also count",()=>assert.equal(calculateDemand({quantity:420,allocated:21,free:0}).toOrder,399));
test("invalid units and uncertain submission fail closed",()=>{assert.throws(()=>calculateDemand({quantity:1.5}));assert.ok(hasPendingSubmission("submitting"));assert.ok(!isOpenProduction("done"));});
