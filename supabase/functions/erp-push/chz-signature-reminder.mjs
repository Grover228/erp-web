// Daily reminder content uses only a verified exact count, no individual codes.
export function shouldSendSignatureReminder(local,pending){
 return local?.hour===16&&Number.isInteger(local.minute)&&local.minute>=0&&local.minute<=59&&Number.isSafeInteger(pending)&&pending>0;
}
export function signatureReminderPayload(count,day){
 if(!Number.isSafeInteger(count)||count<=0||typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error("Unconfirmed CHZ signature reminder count");
 return {title:"Стритстрим ERP · На подпись",body:"На подпись: "+count+" кодов. Откройте документы.",url:"/erp/?erp_screen=dashboard&erp_sign_queue=1",tag:"chz-signature-"+day,renotify:false};
}
