import type {UpdStatus} from "./fboDocumentsStage.mjs";
export type SignaturePriority={codes:number|null;updCount:number;updExact:boolean;important:boolean;unknown:boolean;incomingCount?:number|null;incomingReconciled?:number|null;incomingReview?:number|null;incomingUnknown?:boolean;edoOutgoingAt?:number|null;edoIncomingAt?:number|null;edoReviewAt?:number|null;edoCheckFailed?:boolean};
export function summarizeSignaturePriority(chz:{awaitingSignature?:number}|null|undefined,edo:readonly (UpdStatus&{id:string})[]|null|undefined):SignaturePriority;
export function signatureUpdText(summary:SignaturePriority):string;
