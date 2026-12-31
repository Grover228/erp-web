import type {IncomingSignatureSummary,IncomingReviewMatrix} from './incomingSignature.mjs';
import type {FbsHatTask} from './useFbsHatPilot';
import type {ChzSignatureQueue,ChzSignatureDocument} from './useSignaturePriority';
import type {SigningCandidate} from './edoSigningProfiles.mjs';
export type ActiveSignature={count:number;unknown:boolean;important:boolean;sourceKnown:Record<string,boolean>;sourceCounts:Record<string,number>;chzDocs:ChzSignatureDocument[];outgoing:any[];individual:SigningCandidate[];returnGroups:IncomingReviewMatrix['groups'];fbsReady:FbsHatTask[];historicReady:any[];historicGreyReady:any[];historicUtilReady:any[];historicBuyoutReady:any[];historicBlack53Ready:any[];historicBlack136Ready:any[];markingCodes:number;incomingReady:number;incomingPending:number|null;reviewCount:number|null};
export function deriveActiveSignature(input?:{chz?:ChzSignatureQueue|null;edo?:any;incoming?:IncomingSignatureSummary|null;incomingConfirmed?:boolean;edoKnown?:boolean;fbs?:FbsHatTask[]|null;historical?:any;historicalGrey?:any;historicalGreyKnown?:boolean;historicalUtil?:any;historicalUtilKnown?:boolean;historicalBuyout?:any;historicalBuyoutKnown?:boolean;historicalBlack53?:any;historicalBlack53Known?:boolean;historicalBlack136?:any;historicalBlack136Known?:boolean;chzKnown?:boolean;historicalKnown?:boolean}):ActiveSignature;

export function retainLastKnownReady(previous:Record<string,number>,active:ActiveSignature):{last:Record<string,number>;unconfirmedReadyCount:number};
