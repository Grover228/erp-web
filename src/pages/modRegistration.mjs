const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x)&&x!=='00000000-0000-0000-0000-000000000000';
const addr=x=>typeof x==='string'&&x.length>=10&&x.length<=180&&x===x.trim()&&!/[\x00-\x1f]/.test(x);
export function registrationCapability(c){
 if(c?.version!=='owner-lp-mod-v1'||c.productGroup!=='lp'||c.previewAvailable!==true||typeof c.registrationEnabled!=='boolean'||!['official_gar','dadata_fias_verified'].includes(c.addressSource)||!uuid(c.fiasId)||!addr(c.address))return null;
 return {fiasId:c.fiasId,address:c.address,registrationEnabled:c.registrationEnabled,addressSource:c.addressSource};
}
export function registrationRequest(cap,fiasId,address,execute=false,confirmed=false){
 if(!cap||cap.fiasId!==fiasId||cap.address!==address||!uuid(fiasId)||!addr(address)||execute&&(cap.registrationEnabled!==true||confirmed!==true))return null;
 return execute?{action:'mod_registration_execute',fiasId,address,confirmed:true}:{action:'mod_registration_preview',fiasId,address};
}
export function registrationResult(r,cap,now=Date.now()){
 if(!cap||r?.version!=='owner-lp-mod-v1'||r.productGroup!=='lp'||r.fiasId!==cap.fiasId||r.address!==cap.address||r.shipmentModVerified!==false||r.legalReady!==false)return null;
 if(r.state==='registered'&&typeof r.changed==='boolean'&&r.registry?.mods?.some(m=>m.fiasId===cap.fiasId&&m.address===r.providerAddress)&&addr(r.providerAddress))return {state:r.state,registry:r.registry,providerAddress:r.providerAddress};
 if(r.state==='not_registered'&&r.changed===false&&typeof r.registrationEnabled==='boolean'&&r.registrationEnabled===cap.registrationEnabled&&Number.isFinite(Date.parse(r.checkedAt))&&now-Date.parse(r.checkedAt)>=0&&now-Date.parse(r.checkedAt)<=120000)return {state:r.state,registry:r.registry,checkedAt:r.checkedAt};
 if(r.state==='pending_verification'&&r.noRepeat===true&&r.changed===null)return {state:r.state,registry:r.registry??null};
 return null;
}
