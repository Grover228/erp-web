import test from "node:test";
import assert from "node:assert/strict";
import {summarizeFbsBell,shiftBellCount,ordinaryBellCount} from "../src/components/bellActionSummary.mjs";
test("only fresh server count, classify new awaiting packaging separately",()=>{
 const rows=[{posting_number:"a",status:"awaiting_packaging"},{posting_number:"b",status:"awaiting_deliver"}];
 assert.deepEqual(summarizeFbsBell({fresh:true,total:2,rows}),{total:2,newCount:1});
 assert.deepEqual(summarizeFbsBell({fresh:false,total:2,rows}),{total:null,newCount:null});
 assert.deepEqual(summarizeFbsBell({fresh:true,total:3,rows}),{total:3,newCount:null});
});
test("shift only important after 19 Moscow or if prior day open; failure unknown, no guard",()=>{
 const row={opened_at:"2026-12-25T08:00:00Z"};
 assert.equal(shiftBellCount([row],new Date("2026-12-25T15:59:00Z")),0);
 assert.equal(shiftBellCount([row],new Date("2026-12-25T16:00:00Z")),1);
 assert.equal(shiftBellCount([row],new Date("2026-12-26T05:00:00Z")),1);
 assert.equal(shiftBellCount(null),null);assert.equal(shiftBellCount([row,row]),null);
});
test("non-signature count stays separate and unknown is not zero",()=>{
 assert.deepEqual(ordinaryBellCount([2,4,1]),{count:7,exact:true});
 assert.deepEqual(ordinaryBellCount([2,null,0]),{count:2,exact:false});
});
