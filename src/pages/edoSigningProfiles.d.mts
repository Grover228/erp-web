export type StaticSigningProfile='fine_fit_november'|'fine_fit_october'|'shop_november'|'shop_october';
export type SigningProfile=StaticSigningProfile|'historical_1'|'historical_2';
export type SigningCandidate={documentKey:string;profile:SigningProfile;number:string;amountMinor:number;date:string;name:string;endpoint:string;historical?:boolean};
export const SIGNING_PROFILES:Record<StaticSigningProfile,Omit<SigningCandidate,'documentKey'|'profile'>>;
export function signableCandidates(groups:{reconciled:Array<{doc:any;signingProfile?:SigningProfile|null}>},docs?:any[],nightFeed?:unknown):SigningCandidate[];
export function formatMoney(minor:number):string;
export function batchConsent(candidates:SigningCandidate[],date:string):string;
