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
// Protected response generated during request; monotonic elapsed time avoids workstation clock skew.
export const previewFresh=(started,now)=>Number.isFinite(started)&&Number.isFinite(now)&&now>=started&&now-started<=120000;
const validServerTime=t=>typeof t==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(t)&&Number.isFinite(Date.parse(t));
export function registrationResult(r,cap,timing){
 if(!cap||r?.version!=='owner-lp-mod-v1'||r.productGroup!=='lp'||r.fiasId!==cap.fiasId||r.address!==cap.address||r.shipmentModVerified!==false||r.legalReady!==false||!previewFresh(timing?.started,timing?.received))return null;
 const registryAt=r.registry?.checkedAt;
 const serverTime=validServerTime(registryAt)?Date.parse(registryAt):null;
 if(r.state==='registered'&&serverTime!==null&&typeof r.changed==='boolean'&&r.registry?.mods?.some(m=>m.fiasId===cap.fiasId&&m.address===r.providerAddress)&&addr(r.providerAddress))return {state:r.state,registry:r.registry,registryServerTime:serverTime,providerAddress:r.providerAddress};
 if(r.state==='not_registered'&&serverTime!==null&&r.changed===false&&typeof r.registrationEnabled==='boolean'&&r.registrationEnabled===cap.registrationEnabled&&validServerTime(r.checkedAt)&&previewFresh(serverTime,Date.parse(r.checkedAt)))return {state:r.state,registry:r.registry,registryServerTime:serverTime,checkedAt:r.checkedAt};
 if(r.state==='pending_verification'&&r.noRepeat===true&&r.changed===null)return {state:r.state,registry:serverTime!==null?r.registry:null,registryServerTime:serverTime};
 return null;
}
export function registrationReadMessage(code,status){
 const reasons={gis_auth_expired:'Сеанс Честного знака истёк. Войдите в ГИС МТ через Подключения.',auth_required:'Сеанс ERP истёк. Войдите в ERP заново.',owner_only:'Проверка доступна только владельцу.',check_in_progress:'Уже выполняется другая проверка. Дождитесь её окончания.',registration_disabled:'Регистрация сейчас отключена.',scope:'Адрес или запрос не соответствует подтверждённым данным.',source_or_provider_unconfirmed:'ГИС МТ не подтвердил список МОД. Повторите только проверку.',response_mismatch:'Ответ реестра не соответствует ожидаемому формату. Повторите проверку.',preview_expired:'Проверка устарела. Проверьте адрес и реестр ещё раз.'};
 return Object.hasOwn(reasons,code)?reasons[code]:(Number.isInteger(status)?'Не удалось прочитать реестр МОД (HTTP '+status+'). Повторите только проверку.':'Нет подтверждённого ответа ERP. Проверьте соединение и повторите проверку.');
}
