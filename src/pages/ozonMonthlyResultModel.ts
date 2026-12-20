type Cents = number;
export type Range = { from: string; to: string };
type Json = Record<string, unknown>;
function record(value: unknown): Json {
 if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("ERP вернула неполные данные");
 return value as Json;
}
function amount(row: Json, field: string, nonnegative = false, integer = false): Cents {
 const raw = row[field];
 if ((typeof raw !== "number" && typeof raw !== "string") || (typeof raw === "string" && !/^-?\d+(?:\.\d+)?$/.test(raw))) throw Error("ERP вернула неполные денежные данные");
 const value = Number(raw);
 if (!Number.isSafeInteger(Math.round(value)) || (integer && !Number.isInteger(value)) || (nonnegative && value < 0)) throw Error("ERP вернула некорректную сумму или количество");
 return value;
}
export function closedMonth(month: string, todayMoscow: string): Range | null {
 if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return null;
 const [year, m] = month.split("-").map(Number);
 const from = month + "-01";
 const yesterday = new Date(Date.parse(todayMoscow + "T00:00:00Z") - 86400000);
 if (!Number.isFinite(yesterday.getTime())) return null;
 const to = [new Date(Date.UTC(year, m, 0)).toISOString().slice(0,10), yesterday.toISOString().slice(0,10)].sort()[0];
 return from <= to ? { from, to } : null;
}
export function monthlyResult(range: Range, ozon: unknown, overhead: unknown) {
 const c = record(ozon), o = record(overhead);
 if (c.source !== "ozon_cost_coverage" || o.source !== "erp_cost_controls" ||
     c.from !== range.from || c.to !== range.to || o.from !== range.from || o.to !== range.to) throw Error("Источники использовали разные периоды");
 const expected = Math.round((Date.parse(range.to)-Date.parse(range.from))/86400000)+1;
 const loadedDays = amount(c,"loaded_days",true,true), expectedDays=amount(c,"expected_days",true,true);
 if (expectedDays !== expected || loadedDays > expectedDays) throw Error("Некорректное число загруженных дней");
 const missingCosts = amount(c,"missing_operations",true,true);
 const cost = Math.round(amount(c,"recorded_cents")+amount(c,"receipt_cents"));
 const rent = Math.round(amount(o,"rent_attributed_cents",true));
 const salary = Math.round(amount(o,"fixed_paid_cents",true));
 const paidTaxes = Math.round(amount(o,"taxes_paid_cents",true));
 const unknownRent = Math.round(amount(o,"rent_period_unclear_cents",true));
 const unknownPayroll = Math.round(amount(o,"payroll_unclassified_cents",true));
 const reconciled = c.reconciles===true && loadedDays===expectedDays;
 const net = c.net_cents===null && loadedDays===0 ? null : Math.round(amount(c,"net_cents"));
 const knownSubtotal = net===null ? null : net - cost - rent - salary;
 const beforeTaxes = reconciled && missingCosts===0 && unknownPayroll===0 && unknownRent===0 ? knownSubtotal : null;
 const afterPaidTaxes = beforeTaxes===null ? null : beforeTaxes-paidTaxes;
 return { ...range,loadedDays,expectedDays,reconciled,net,cost,rent,salary,paidTaxes,unknownRent,unknownPayroll,missingCosts,knownSubtotal,beforeTaxes,afterPaidTaxes };
}
