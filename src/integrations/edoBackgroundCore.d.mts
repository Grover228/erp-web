export const EDO_INCOMING_INTERVAL_MS:number;
export function dueIncomingRead(lastAttempt:number,now?:number,visible?:boolean):boolean;
export type EdoSnapshot<T>={result:T|null,error:string,checkedAt:number|null};
export function createEdoSnapshot<T>(opts?:{now?:()=>number}):{scope(owner:string|null):void;get():EdoSnapshot<T>;subscribe(fn:(state:EdoSnapshot<T>)=>void):()=>void;read(run:()=>Promise<T>,opts?:{force?:boolean}):Promise<T|null>};

export function deferUntilNoDialog(run:()=>void,opts:{isOpen:()=>boolean;observe:(check:()=>void)=>()=>void}):{request():void;cancel():void};
