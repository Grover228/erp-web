export const PICKUP_STATE:"ArrivedAtReturnPlace";
export type PickupReturn={key:string;seller_client_id:string;return_id:string;scheme:string;article:string|null;product_name:string|null;quantity:number;visual_status_code:string;status_changed_at:string|null;observed_at:string;estimatedHoldUntil:string|null};
export type PickupSummary={rows:PickupReturn[];count:number|null;units:number|null;knownCount:number;unknown:boolean;staleCount:number;lastSeen:string|null};
export function summarizeFbsPickupReturns(data:unknown,now?:number):PickupSummary;
export function pickupCountText(s:PickupSummary):string;
