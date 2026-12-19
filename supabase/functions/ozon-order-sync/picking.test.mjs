import assert from "node:assert/strict";
import test from "node:test";
import {buildFbsPicking} from "./picking.mjs";
const item=(offer_id, quantity, name="")=>({offer_id,quantity,name});
const row=(status, ...products)=>({status,products});
test("group by exact article across posts, not title; keep statuses separate",()=>{
  const result=buildFbsPicking([
    row("awaiting_packaging",item("led-lada",1,"Лада"),item("led-mitsubishi",2)),
    row("awaiting_packaging",item("led-lada",1),item("led-mitsubishi",3),item("led-lada-2",8,"Лада")),
    row("awaiting_deliver",item("led-lada",1)),
    row("cancelled",item("led-lada",100)),row("delivered",item("led-mitsubishi",200)),
  ]);
  assert.deepEqual(result.awaiting_packaging.products.map(({article,quantity})=>[article,quantity]),[["led-lada",2],["led-lada-2",8],["led-mitsubishi",5]]);
  assert.equal(result.awaiting_packaging.shipments,2);
  assert.equal(result.awaiting_deliver.products[0].quantity,1);
});
test("flag incomplete posts; never join items without an article",()=>{
  const result=buildFbsPicking([
    row("awaiting_packaging"),row("awaiting_packaging",item("",1),item("x",0),item("x",-1),item("x",1.5),item("y",2)),
  ]);
  assert.equal(result.awaiting_packaging.incomplete,2);
  assert.deepEqual(result.awaiting_packaging.products,[{article:"y",quantity:2,name:""}]);
});
test("includes all 20 open shipments, not the first 6",()=>{
  const result=buildFbsPicking(Array.from({length:20},()=>row("awaiting_packaging",item("led-lada",1))));
  assert.equal(result.awaiting_packaging.products[0].quantity,20);
});
