import type {LaborEstimate} from './jacketCost.mjs';
export type DraftOperation={sort_order:number;operation_name:string;planned_time_min:number;price:number;engineering_time_min:number|null;comment:string};
export const SHIRT_DRAFT_SOURCES:Record<string,{id:string;article:string}>;
export const JACKET_SERIES_TIMES:readonly number[];
export function jacketOperations(labor:readonly LaborEstimate[],hourly:number):DraftOperation[];
export function validateShirtOperations(height:string,source:unknown,rows:unknown):DraftOperation[]|null;
export function draftTotals(ops:DraftOperation[]):{minutes:number;price:number;engineering:number|null};

export const PERSISTED_DRAFTS:Record<string,{id:string;productId:string;article:string}>;
export function validatePersistedDraft(key:string,card:unknown,ops:unknown,materials:unknown,consumables:unknown):{card:any;operations:DraftOperation[];resources:{name:string;quantity:string;note:string}[]}|null;
