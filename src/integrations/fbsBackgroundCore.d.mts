export const FBS_BACKGROUND_INTERVAL_MS:number;
export function requestKey(p:Record<string,unknown>):string;
export function createFbsReadCache(opts?:{now?:()=>number;ttl?:number}):{useScope(next:string|null):void;clear(prefix?:string):void;expire():void;read<T>(key:string,run:()=>Promise<T>,opts?:{force?:boolean}):Promise<T>};
export function createFbsRefreshClock(opts?:{visible?:()=>boolean;setTimer?:(fn:()=>void,ms:number)=>unknown;clearTimer?:(timer:unknown)=>void;addListeners?:(fn:()=>void)=>void;removeListeners?:(fn:()=>void)=>void;onInterval?:()=>void}):{subscribe(fn:()=>void):()=>void;tick():void};

export function withMirrorFreshness<T>(value:T,now?:number):T;
