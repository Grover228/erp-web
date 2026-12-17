export const ACTIONS:Record<string,string>;
export function moscowDay(value:string|null):string|null;
export function nextDay(day:string|null):string;
export function classify(scheme:string,status:string):[string,string];
export type PreviewRow={key:string;posting:string;scheme:string;status:string;day:string|null;article:string;sku:string;name:string;qty:number|null;warehouse:string;action:string;why:string;issue:string;available:number|null;after:number|null};
export function simulate(input:any,from:string):{rows:PreviewRow[];totals:Record<string,number>};
