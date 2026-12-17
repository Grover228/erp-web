import test from "node:test";
import assert from "node:assert/strict";
import {commissionMoneyField} from "./commission.mjs";
const rub=amount=>({amount:String(amount),currency:"RUB"});
test("new Ozon commission field is not silently replaced by zero",()=>{
 assert.deepEqual(commissionMoneyField({commission:rub(-85.15)}),rub(-85.15));
 assert.deepEqual(commissionMoneyField({sale_commission:null,commission:rub(5.2)}),rub(5.2));
});
test("legacy field including zero is authoritative, never double count",()=>{
 assert.deepEqual(commissionMoneyField({sale_commission:rub(-4),commission:rub(-4)}),rub(-4));
 assert.deepEqual(commissionMoneyField({sale_commission:rub(0),commission:rub(-4)}),rub(0));
 assert.equal(commissionMoneyField({}),undefined);
});
