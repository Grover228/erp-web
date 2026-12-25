export type PackageLabelProduct={category?:string|null;gtin?:string|null;name?:string|null;label_name?:string|null;brand?:string|null;article?:string|null;size_name?:string|null;composition?:string|null;barcode?:string|null};
export type PackageLabelData={quantity:number;batchNumber:string;label:{brand:string;title:string;subtitle:string;details:string;manufacturer:string;address:string;article:string;usage:string;barcode:string}};
export function ean13(value:string): string;
export function isPackageLabelCandidate(product:PackageLabelProduct|null|undefined):boolean;
export function buildPackageLabelData(args:{product:PackageLabelProduct|null|undefined;consumables:Array<{quantity:number|string;consumable?:{article?:string|null}|null}>;operations:Array<{operation_name:string}>;quantity:number;allocatedCount:number;allocationConfirmed:boolean;batchNumber:string}):PackageLabelData|null;
export function buildPackageLabelHtml(data:PackageLabelData,autoPrint?:boolean):string;
