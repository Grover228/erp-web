import type {IncomingReviewMatrix} from './incomingSignature.mjs';
type Group=IncomingReviewMatrix['groups'][number];
export type IncidentProof={checkedAt:number;providerStatus:number;attemptedCount:number;pendingCount:number};
export function incidentRequest(g:Group):{endpoint:string;body:Record<string,unknown>}|null;
export function verifyIncidentPacket(r:unknown,g:Group):boolean;
export function verifyIncidentProof(r:unknown,g:Group,now?:number):IncidentProof|null;
export function inspectReturnIncident(g:Group,invoke:(endpoint:string,body:Record<string,unknown>)=>Promise<{data?:unknown;error?:unknown}>,now?:()=>number):Promise<IncidentProof>;
