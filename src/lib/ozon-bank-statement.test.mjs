import assert from "node:assert/strict";
import test from "node:test";
import {parseOzonBankStatement,mergeOzonBankStatements,cashCalendar} from "./ozon-bank-statement.mjs";

const mk=(start,end,opening,close,credit,debit,entries,account="40000000000000000001")=>[
 ['ООО "ОЗОН БАНК"'],['Выписка по счету с '+start+' по '+end],
 ["Счет:",account],["Валюта:","RUR"],["Входящий остаток:",opening],["Исходящий остаток:",close],
 ["Поступления:",credit],["Расходы:",debit],["Дата","Номер документа","Дебет","Кредит","Контрагент","Назначение платежа"],...entries,
];
const oz=["01.12.2026","123456","","30.05","Интернет Решения, ООО\nИНН:7704217370","Оплата согл.сч.№№:49550547 от 09.11.26."];
const move=["02.12.2026","128","10",null,"Владелец","Перевод собственных средств"];
test("real export shapes, ledger sources and overlaps are separated",()=>{
 const a=parseOzonBankStatement(mk("01.12.2026","02.12.2026","100","120.05","30.05","10",[oz,move]));
 const b=parseOzonBankStatement(mk("02.12.2026","02.12.2026","130.05","120.05","0","10",[move]));
 const c=mergeOzonBankStatements([a,b,a]);
 assert.equal(c.entries.length,2);assert.equal(c.duplicates,3);assert.equal(c.close,12005);
 assert.deepEqual(c.entries.map(x=>[x.kind,x.refs]),[["ozon",["49550547"]],["own",[]]]);
});
test("a missing or conflicting row does not silently pass",()=>{
 assert.throws(()=>parseOzonBankStatement(mk("01.12.2026","02.12.2026","100","120.05","30.05","10",[oz])),/Обороты/);
 const a=parseOzonBankStatement(mk("01.12.2026","02.12.2026","100","120.05","30.05","10",[oz,move]));
 const b=parseOzonBankStatement(mk("02.12.2026","02.12.2026","130.05","120.05","0","10",[["02.12.2026","129","10",null,"Владелец","Перевод собственных средств"]]));
 assert.throws(()=>mergeOzonBankStatements([a,b]),/пересекающихся/);
 assert.throws(()=>parseOzonBankStatement(mk("01.12.2026","02.12.2026","100","160.10","60.10","0",[oz,oz])),/повтор/);
});
test("calendar never treats planned money as actual bank cash",()=>{
 const a=parseOzonBankStatement(mk("01.12.2026","02.12.2026","100","120.05","30.05","10",[oz,move]));
 const s=mergeOzonBankStatements([a]);
 const forecast=cashCalendar(s,[{day:"2026-12-05",amount:3000},{day:"2026-12-07",amount:-1000}],"2026-12-03");
 assert.equal(forecast.dates.length,14);assert.equal(forecast.dates[0].balance,12005);
 assert.equal(forecast.dates.at(-1).balance,14005);assert.equal(s.close,12005);
});
