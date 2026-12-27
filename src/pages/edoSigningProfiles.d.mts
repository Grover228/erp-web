export type StaticSigningProfile='fine_fit_november'|'fine_fit_october'|'shop_november'|'shop_october';
export type SigningProfile=StaticSigningProfile|'historical_1'|'historical_2'|'ozon_unmarked_return_batch'|'ozon_garment_documentary_batch';
export type SigningCandidate={documentKey:string;profile:SigningProfile;number:string;amountMinor:number;date:string;name:string;endpoint:string;historical?:boolean;returnGoods?:boolean;garmentDocumentary?:boolean;caveatVersion?:string;receiptDate?:string;batchId?:string;pilotNumber?:string};
export const SIGNING_PROFILES:Record<StaticSigningProfile,Omit<SigningCandidate,'documentKey'|'profile'>>;
export function signableCandidates(groups:{reconciled:Array<{doc:any;signingProfile?:SigningProfile|null}>},docs?:any[],nightFeed?:unknown):SigningCandidate[];
export function formatMoney(minor:number):string;
export function batchConsent(candidates:SigningCandidate[],date:string):string;

export function formatBatchTotals(candidates:SigningCandidate[]):string;
export function normalizeBatchSelection(rows:SigningCandidate[],selected:string[],toggleKey?:string):string[];

export const CURRENT_INCOMING_TITLE_VERIFICATION_AVAILABLE:false;
export const CURRENT_INCOMING_TITLE_RENEWAL_AVAILABLE:false;
export const CURRENT_INCOMING_TITLE_SIGNATURE_AVAILABLE:false;
export function readyTitleCandidates(routeCandidates:SigningCandidate[],authoritativeReplies?:unknown[],now?:number):SigningCandidate[];

export const CURRENT_HISTORICAL_1_PREPARATION_AVAILABLE:false;
export function preparationOnlyKeys(docs:unknown[],feed:unknown):string[];

export const CURRENT_HISTORICAL_1_SIGNATURE_AVAILABLE:true;
export function signatureOnlyKeys(docs:unknown[],feed:unknown):string[];
