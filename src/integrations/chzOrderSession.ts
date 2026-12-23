import {supabase} from "../supabase";
import type {CryptoProCertificateInfo} from "./cryptoproTest";

export type ChzAccess = {active:boolean;expiresAt:string|null};
export type ChzConnectionStatus = {configured:boolean;gis:ChzAccess;suz:ChzAccess};

export function isChzAccessActive(access?:ChzAccess|null,now=Date.now()){
  return access?.active===true && (!access.expiresAt || Date.parse(access.expiresAt)>now);
}
export function validSigningCertificates(certs:CryptoProCertificateInfo[],now=Date.now()){
  return certs.filter(c=>c.hasPrivateKey&&Date.parse(c.validFrom)<=now&&Date.parse(c.validTo)>now);
}
export function chooseSigningCertificate(certs:CryptoProCertificateInfo[],explicit:string,remembered:string){
  const valid=validSigningCertificates(certs);
  if(explicit)return valid.find(c=>c.thumbprint===explicit);
  return valid.find(c=>c.thumbprint===remembered) || (valid.length===1?valid[0]:undefined);
}
async function certificatePreferenceKey(){
  const {data:{session}}=await supabase.auth.getSession();
  if(!session?.user.id)return null;
  // The non-secret preference is scoped to this ERP user and browser tab;
  // credentials, PINs, access tokens and signatures are never persisted here.
  return "chz-suz-certificate:"+session.user.id;
}
export async function rememberSuzCertificate(thumb:string){
  try{const key=await certificatePreferenceKey();if(key&&thumb)sessionStorage.setItem(key,thumb);}catch{/* optional UX preference */}
}
export async function rememberedSuzCertificate(){
  try{const key=await certificatePreferenceKey();return key?sessionStorage.getItem(key)||"":"";}catch{return "";}
}
export async function readChzConnectionStatus():Promise<ChzConnectionStatus>{
  const {data,error}=await supabase.functions.invoke("chz-working-connection",{body:{action:"status"}});
  if(error)throw error;
  if(data?.error||!data?.gis||!data?.suz)throw new Error(String(data?.error||"Статус подключения не подтверждён."));
  return data;
}
