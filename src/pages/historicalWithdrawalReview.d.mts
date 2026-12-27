export type ModProof={count:number;mods:{fiasId:string;address:string}[];checkedAt:string;shipmentModVerified:false};
export type CohortProof={complete:boolean;expected:number;confirmed:number;checkedAt:string;cohortDigest:string|null;eligibilityByDay:{date:string;count:number}[]|null;legalReady:false};
export function validateWithdrawalMods(r:unknown,now?:number):ModProof|null;
export function validateWithdrawalCohort(r:unknown,now?:number):CohortProof|null;
export function validateEconomicSchedule(m:unknown):{groups:any[];quantity:number;totalMinor:number;pendingQuantity:number;expectedWhole:number;ownerAttested:true;individualMapping:false;legalReady:false}|null;
export function prefixFeasibility(schedule:unknown,cohort:unknown,provisional?:unknown[]):{feasible:boolean;issues:{date:string;documented:number;provisional:number;eligible:number;shortfall:number}[];documented:number;provisional:number;total:number;eligible:number;legalReady:false}|null;
export function normalizeHistoricalWithdrawalDraft(args:{manifest:unknown;cohort:unknown;mods:unknown;provisional?:unknown[];now?:number}):unknown;

export type EconomicsProof={quantity:number;groups:number;totalMinor:number;pendingQuantity:number;provisionalTotalMinor:number;wholeQuantity:number;wholeTotalMinor:number;documentedByDate:{date:string;count:number}[];provisionalByDate:{date:string;count:number;provisional:true}[];manifestSha256:string;oneReturnInTransit:boolean;legalReady:false};
export function validateWithdrawalEconomics(s:unknown):EconomicsProof|null;
