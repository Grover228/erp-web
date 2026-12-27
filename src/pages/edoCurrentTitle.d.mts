export const TITLE_WORKFLOW_VERSION:'current-title-v1';
export const TITLE_PROOF_MAX_AGE_MS:120000;
export type TitleProof={version:string;documentKey:string;sourceHash:string;sellerSignatureHash:string;buyerHash:string;expectedBuyerInnHash:string;buyerIssueDate:string;buyerExpiresAt:number;checkedAt:number;sourceBuyerNameMismatchRequired:boolean;sourceBuyerNameMismatchAcknowledged:boolean};
export type ExpectedTitleProof=Partial<Pick<TitleProof,'sourceHash'|'sellerSignatureHash'|'buyerHash'|'expectedBuyerInnHash'|'sourceBuyerNameMismatchRequired'>>;
export function moscowDay(now:number):string;
export function hasWorkflowCapability(s:unknown,key:unknown):boolean;
export function hasCurrentTitleWorkflow(s:unknown,key:unknown):boolean;
export function expiredPinnedStatus(s:unknown,now?:number):boolean;
export function canRenewIndividual(s:unknown,key:unknown,now?:number):boolean;
export function canPrepareIndividual(s:unknown,key:unknown):boolean;
export function validateTitleProof(p:unknown,key:string,expected?:ExpectedTitleProof,now?:number):TitleProof|null;
export function verifiedReadinessReply(s:unknown,key:string,expected?:ExpectedTitleProof,now?:number):TitleProof|null;
export function sameTitleIdentity(a:TitleProof|null,b:TitleProof|null):boolean;
export function sharedTitleReplies(feed:unknown):unknown[];
export function verifiedReadyTitleCandidates<T extends {documentKey:string;profile:string;returnGoods?:boolean;batchId?:string;garmentDocumentary?:boolean}>(routes:T[],replies:unknown[],now?:number):T[];

export function hasPreparationOnlyProfile(s:unknown,key:unknown):boolean;
export function hasPreparationOnlyStatus(s:unknown,key:unknown):boolean;

export function hasSignatureOnlyProfile(s:unknown,key:unknown):boolean;
export function hasSignatureOnlyStatus(s:unknown,key:unknown):boolean;
export function proofFresh(p:TitleProof|null,now?:number):boolean;

export function signatureScope(s:unknown,key:unknown):boolean;
