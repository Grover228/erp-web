import type {IncomingReviewQueue,IncomingReviewRow} from './edoIncomingQueue.mjs';
export type CanonicalQueueRow={id:string;source:string;state:string;label:string;reason:string;action:string;signatureViaCanonical:boolean;selectionId?:string;codes?:number;number?:string|null;date?:string|null;party?:string|null;details?:string[]};
export type UnifiedQueue={version:'unified-signature-review-v1';readOnly:true;rows:(CanonicalQueueRow|IncomingReviewRow)[];sources:{incoming:number|null;outgoing:number|null;marking:number|null;withdrawal:number|null};knownDocumentCount:number;documentCountExact:boolean;readOnlyDraftGroups:number;queuedCodes:number|null;awaitingCodeCount:number|null;legalReady:false;sendEnabled:false};
export function normalizeOutgoingQueue(list:unknown):CanonicalQueueRow[]|null;
export function normalizeMarkingQueue(data:unknown):{rows:CanonicalQueueRow[];queuedCodes:number;awaitingCodeCount:number}|null;
export function consolidateSignatureQueue(args:{incoming:IncomingReviewQueue|null|undefined;outgoing:unknown;marking:unknown;withdrawal?:unknown}):UnifiedQueue|null;
