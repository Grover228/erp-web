export type SigningProfile='fine_fit_november'|'fine_fit_october'|'shop_november'|'shop_october';
export type SigningCandidate={documentKey:string;profile:SigningProfile;number:string;amountMinor:number;date:string;name:string;endpoint:string};
export const SIGNING_PROFILES:Record<SigningProfile,Omit<SigningCandidate,'documentKey'|'profile'>>;
export function signableCandidates(groups:{reconciled:Array<{doc:any;signingProfile?:SigningProfile|null}>}):SigningCandidate[];
export function formatMoney(minor:number):string;
export function batchConsent(candidates:SigningCandidate[],date:string):string;
