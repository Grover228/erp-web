export function recordPreparedFbs(ownerId:string,counts:{productCount:unknown;shipmentCount:unknown;annotatedCount:unknown},at?:number):boolean;
export function localPreparedFbs(ownerId:string,from?:number,to?:number):{scope:string;documents:number|null;merchandise:number|null;transport:number|null;annotated:number|null;printedSheets:null;limited:true};
