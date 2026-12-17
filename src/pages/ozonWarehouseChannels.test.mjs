import test from "node:test";
import assert from "node:assert/strict";
import {channelTotals,previewFbsQuantity} from "./ozonWarehouseChannels.mjs";
const warehouses=[{id:"p",code:"PRIMARY",is_active:true},{id:"f",code:"OZON_FBS",is_active:true},{id:"o",code:"OZON_FBO",is_active:true}];
const row=(warehouse_id,quantity_on_hand,quantity_reserved,quantity_available,item_type="product")=>({warehouse_id,quantity_on_hand,quantity_reserved,quantity_available,item_type});
test("FBS never reads primary or FBO stock",()=>{const rows=[row("p",100,0,100),row("o",60,0,60)];const totals=channelTotals(warehouses,rows);assert.equal(totals.PRIMARY.onHand,100);assert.equal(previewFbsQuantity(totals.OZON_FBS,rows,1,1),0)});
test("only FBS available after reservation",()=>{const rows=[row("f",20,3,17),row("p",100,0,100),row("f",10,0,10,"material")];const totals=channelTotals(warehouses,rows);assert.equal(totals.OZON_FBS.onHand,20);assert.equal(previewFbsQuantity(totals.OZON_FBS,rows.filter(r=>r.item_type==="product"),1,1),17)});
test("missing warehouse, ambiguous mapping or invalid quantity block preview",()=>{const rows=[row("f",2,0,2)];const f=channelTotals(warehouses,rows).OZON_FBS;assert.equal(previewFbsQuantity(channelTotals(warehouses.slice(0,1),rows).OZON_FBS,rows,1,1),null);for(const [l,r] of [[2,1],[1,2],[1,0]])assert.equal(previewFbsQuantity(f,rows,l,r),null);for(const n of [-1,1.5,null])assert.equal(previewFbsQuantity(f,[row("f",2,0,n)],1,1),null);assert.equal(previewFbsQuantity(f,[...rows,...rows],1,1),null)});
