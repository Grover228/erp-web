export type RegistrationCapability={fiasId:string;address:string;registrationEnabled:boolean;addressSource:'official_gar'|'dadata_fias_verified'};
export type RegistrationResult={state:'registered'|'not_registered'|'pending_verification';registry?:unknown;providerAddress?:string;checkedAt?:string;registryServerTime?:number|null};
export function registrationCapability(c:unknown):RegistrationCapability|null;
export function registrationRequest(cap:RegistrationCapability|null,fiasId:string,address:string,execute?:boolean,confirmed?:boolean):{action:string;fiasId:string;address:string;confirmed?:boolean}|null;
export function registrationResult(r:unknown,cap:RegistrationCapability|null,timing:{started:number;received:number}):RegistrationResult|null;

export function previewFresh(started:unknown,now:unknown):boolean;
export function registrationReadMessage(code?:string,status?:number):string;
