import type {SigningCandidate} from './edoSigningProfiles.mjs';
import type {SignaturePriority} from './signaturePriority.mjs';
export type IncomingSignatureDoc={documentKey:string;direction:string;needsOurSignature:boolean;status:number;businessName?:string|null;date?:string|null;typeLabel:string};
export type IncomingSignatureSummary={count:number;reconciled:number;review:number;docs:IncomingSignatureDoc[];signable:SigningCandidate[];titleRefreshCount:number;triageKnown:boolean};
export function incomingSignatureSummary(report:unknown,triage:unknown,nightFeed?:unknown):IncomingSignatureSummary|null;
export function includeIncomingSignature(base:SignaturePriority,incoming:IncomingSignatureSummary|null):SignaturePriority;
