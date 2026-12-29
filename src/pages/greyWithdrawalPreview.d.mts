export const greyPreviewAction:string;
export function validateGreyPreview(v:unknown):null|{docs:{date:string;reference:string;quantity:number;totalMinor:number;payloadHash:string}[];count:number;documentCount:number;totalMinor:number;allocationDigest:string;proofs:{article:string;count:number;checkedAt:string;byEligibleDate:Record<string,number>}[];remaining:number[]};
export function greyFailure(v:unknown):string;
export const greyDraftPrepareAction:string;
export const greyDraftReadbackAction:string;
export function validateGreyDraft(v:unknown):Promise<null|{prepared:false}|{prepared:true;id:string;manifestHash:string;allocationDigest:string;totalMinor:number;docs:{id:string;date:string;reference:string;count:number;totalMinor:number;payloadHash:string;state:string}[]}>;
