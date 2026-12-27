import type {SigningCandidate} from './edoSigningProfiles.mjs';
import type {SignaturePriority} from './signaturePriority.mjs';
export type IncomingSignatureDoc={documentKey:string;direction:string;needsOurSignature:boolean;status:number;businessName?:string|null;date?:string|null;typeLabel:string};
export type IncomingReviewMatrix={pending:number;exact:number;uncertain:string[];serviceUncertain:number;groups:{kind:string;count:number;keys:string[];batchId:string;incidentKey:string|null;members:{documentKey:string;number:string;receiptDate:string;name:string;amountMinor:number}[];preparationAvailable:boolean;signatureAvailable:boolean;authorizedTitles:{documentKey:string;buyerHash:string}[];expiredUnsent:boolean;projectionKnown:boolean}[];returns:number;ungroupedReturns:number;acts:number;services:number;unmapped:number};
export type IncomingSignatureSummary={count:number;reconciled:number;review:number;docs:IncomingSignatureDoc[];signable:SigningCandidate[];titleRefreshCount:number;matrix:IncomingReviewMatrix|null;triageKnown:boolean};
export function incomingSignatureSummary(report:unknown,triage:unknown,nightFeed?:unknown):IncomingSignatureSummary|null;
export function includeIncomingSignature(base:SignaturePriority,incoming:IncomingSignatureSummary|null):SignaturePriority;
