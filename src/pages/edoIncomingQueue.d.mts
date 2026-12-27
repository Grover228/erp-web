export const queueReasonLabels:Record<string,string>;
export type IncomingReviewRow={id:string;documentKey:string;kind:'service_upd'|'goods_upd'|'pdf_document'|'unknown';state:'review_required'|'blocked'|'separate_route'|'uncertain'|'awaiting_provider'|'prepared_unverified';reason:string;details:string[];number:string|null;date:string|null;party:string|null;typeLabel:string|null;operatorStatus:number;observation:string;source:'edo-lite-archive';legalReady:false;sendEnabled:false};
export type IncomingReviewQueue={version:'incoming-review-v1';readOnly:true;count:number;counts:Record<IncomingReviewRow['state'],number>;rows:IncomingReviewRow[];legalReady:false;sendEnabled:false};
export type PreflightObservation=Map<string,{observation:string;checkedAt?:number;result:{state:string;reason:string;sourceIdentityVerified:boolean;legalReady:false;sendEnabled:false;kind?:string;markingReason?:string;businessReason?:string}}>;
export function validateCompleteIncomingArchive(report:unknown):{docs:any[];pending:any[]}|null;
export function sourceObservationKey(doc:unknown):string;
export function inspectGenericDetail(doc:unknown,reply:unknown):PreflightObservation extends Map<string,infer V>?V extends {result:infer R}?R:never:never;
export function normalizeIncomingQueue(report:unknown,triage?:unknown,nightFeed?:unknown,preflights?:PreflightObservation,now?:number):IncomingReviewQueue|null;
export function readNextIncomingPreflights(report:unknown,queue:IncomingReviewQueue,previous:PreflightObservation,invoke:(endpoint:string,body:Record<string,unknown>)=>Promise<{data?:unknown;error?:unknown}>,options?:{limit?:number;signal?:AbortSignal;automatic?:boolean;canContinue?:()=>boolean;now?:()=>number}):Promise<PreflightObservation|null>;
