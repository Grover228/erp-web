export type PickingLabelRow={postingNumber:string;status:string;products:{offerId:string;quantity:number}[]};
export type PickingLabelResponse={postingNumber:string;status:string;labelCode:string|null;products:{article:string;sku:string;quantity:number}[]};
export type PickingLabelMatch={status:'current'|'changed';labelCode:string|null;collision:boolean;products?:PickingLabelResponse['products']};
export function verifiedFbsLabelLookup(rows:PickingLabelRow[],labels:PickingLabelResponse[]):Record<string,PickingLabelMatch>;
export function fbsPackDescription(offerId:string,name:string,quantity:number):string;
