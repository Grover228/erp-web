export function preflightSelected<T,B>(items:T[],f:{prepareOne:(item:T)=>Promise<boolean>;payloadOne:(item:T)=>Promise<B>}):Promise<Array<{item:T;b:B}>>;
export function dispatchSelected<T,B>(titles:Array<{item:T;b:B}>,f:{dispatchOne:(title:{item:T;b:B})=>Promise<{status:string}>;onConfirmed:(title:{item:T;b:B})=>void|Promise<void>}):Promise<void>;
export type EdoSourceDiagnosticResult={documentKey:string;ok:boolean;message:string};
export function diagnoseSources<T extends {documentKey:string},S>(items:T[],f:{readSource:(item:T)=>Promise<S>;validate:(item:T,source:S)=>void|Promise<void>;onProgress?:(row:EdoSourceDiagnosticResult,done:number,total:number)=>void|Promise<void>}):Promise<EdoSourceDiagnosticResult[]>;

export function retryBuyerPayload<B>(read:()=>Promise<B>,options?:{wait?:(ms:number)=>Promise<void>;onRetry?:()=>void|Promise<void>}):Promise<B>;
