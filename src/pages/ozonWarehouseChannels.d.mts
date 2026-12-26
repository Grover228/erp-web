export const CHANNEL_CODES: readonly ["PRIMARY","OZON_FBS","OZON_FBO"];
export type ChannelCode = typeof CHANNEL_CODES[number];
export type Warehouse = { id:string; code:string; name:string; is_active:boolean };
export type ChannelStock = { warehouse_id:string|null; item_type:string; product_id:string|null; item_id:string|null; quantity_on_hand:number|string|null; quantity_reserved:number|string|null; quantity_available:number|string|null };
export type ChannelTotal = { configured:boolean; warehouseId:string|null; onHand:number|null; reserved:number|null };
export function channelTotals(warehouses:Warehouse[],rows:ChannelStock[]):Record<ChannelCode,ChannelTotal>;
export function previewFbsQuantity(fbs:ChannelTotal,localRows:ChannelStock[],articleCount:number,remoteCount:number):number|null;

export function sharedFbsDiscrepancy(target:number|null,remote:{fbsReserved:number;fbsPresent:number}|null,fetchedAt:string,now?:number):{erp:number;ozon:number;delta:number}|null;
