export function personalInn(subject:unknown):string|null;
export function personalInnHash(subject:unknown):Promise<string|null>;
export function hashBytes(bytes:Uint8Array<ArrayBuffer>):Promise<string>;
export function decodeBytes(s:string,max:number):Uint8Array<ArrayBuffer>;
export function cryptoErrorMessage(cause:unknown,plugin?:unknown):string;
export function runCryptoStep<T>(label:string,task:()=>Promise<T>|T,timeoutMs?:number,plugin?:unknown):Promise<T>;
export function verifyExactPersonalSignature(a:{plugin:unknown;contentBase64:string;signatureBase64:string;expectedXmlHash:string;expectedSignatureHash?:string;expectedInnHash:string;expectedThumbprint:string;sourceFormat?:"pkcs7-seller"|"cades-bes";onStage?:(label:string)=>void}):Promise<{localOwnerReview:true;cryptographicBytesMatch:true;chainValidatedLocally:true;personalInnMatch:true;xmlHash:string;signatureHash:string;certThumbprint:string;serverTrustConfirmed:false}>;
