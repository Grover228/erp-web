import type {IncomingReviewMatrix} from './incomingSignature.mjs';
type Group=IncomingReviewMatrix['groups'][number];
export function recoveryRequest(g:Group):{endpoint:string;body:Record<string,unknown>}|null;
export function verifyRecoveryParent(r:unknown,g:Group):boolean;
export function verifyRecoveryChild(r:unknown,g:Group,childId:string,parentId:string,now?:number):{packetId:string;count:8;expiresAt:number}|null;
export function recoverReturnIncident(g:Group,confirmed:boolean,invoke:(endpoint:string,body:Record<string,unknown>)=>Promise<{data?:unknown;error?:unknown}>,onStage?:(stage:string)=>void,now?:()=>number):Promise<{packetId:string;count:8;expiresAt:number}>;
