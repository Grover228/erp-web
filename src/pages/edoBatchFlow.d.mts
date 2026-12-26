export function preflightSelected<T,B>(items:T[],f:{prepareOne:(item:T)=>Promise<boolean>;payloadOne:(item:T)=>Promise<B>}):Promise<Array<{item:T;b:B}>>;
export function dispatchSelected<T,B>(titles:Array<{item:T;b:B}>,f:{dispatchOne:(title:{item:T;b:B})=>Promise<{status:string}>;onConfirmed:(title:{item:T;b:B})=>void|Promise<void>}):Promise<void>;
