export type BankStatementEntry={id:string;posted:string;doc:string;amount:number;kind:"ozon"|"own"|"otherIncome"|"expense";refs:string[]};
export type BankStatement={account:string;from:string;to:string;open:number;close:number;incoming:number;outgoing:number;entries:BankStatementEntry[]};
export type MergedStatement={account:string;from:string;to:string;close:number;duplicates:number;gap:boolean;entries:BankStatementEntry[]};
export function statementMoney(v:unknown):number;
export function parseOzonBankStatement(rows:unknown[][]):BankStatement;
export function mergeOzonBankStatements(statements:BankStatement[]):MergedStatement|null;
export function cashCalendar<T extends {day:string;amount:number}>(statement:MergedStatement|null,items:T[],today:string):{from:string;until:string;sourceDate:string;dates:{day:string;entries:T[];balance:number}[]}|null;
