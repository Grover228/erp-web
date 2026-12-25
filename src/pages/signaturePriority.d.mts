import type {UpdStatus} from "./fboDocumentsStage.mjs";
export type SignaturePriority={codes:number|null;updCount:number;updExact:boolean;important:boolean;unknown:boolean};
export function summarizeSignaturePriority(chz:{awaitingSignature?:number}|null|undefined,edo:readonly (UpdStatus&{id:string})[]|null|undefined):SignaturePriority;
export function signatureUpdText(summary:SignaturePriority):string;
