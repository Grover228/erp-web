export const HAT_PILOT_ARTICLE:string;
export const HAT_PILOT_SKU:string;
export type HatTask={postingNumber:string;article:string;shipmentAt:string|null;status:string;needsSignature:boolean;signable:false;noLabelConfirmed:false};
export function fbsHatPilotTasks(reply:unknown):HatTask[]|null;
export function deferredHatPublication(input:Record<string,unknown>):number;
export function pilotTaskLabel(state:{stage?:string}|null|undefined):string;
