// Daily reminder content uses only a verified exact count, no individual codes.
export function shouldSendSignatureReminder(local,pending,scanCount=null){
 return local?.hour===16&&Number.isInteger(local.minute)&&local.minute>=0&&local.minute<=59&&((Number.isSafeInteger(pending)&&pending>0)||(Number.isSafeInteger(scanCount)&&scanCount>0));
}
export function signatureReminderPayload(count,day,scanCount=null,unknown=null){
 if(typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!shouldSendSignatureReminder({hour:16,minute:35},count,scanCount))throw Error("Unconfirmed evening marking tasks");
 const body=[];if(Number.isSafeInteger(count)&&count>0)body.push("На подпись: "+count+" кодов.");
 if(Number.isSafeInteger(scanCount)&&scanCount>0)body.push("Отсканировать: "+scanCount+" отправлений"+(unknown>0?" (подтверждено).":"."));
 return {title:"Стритстрим ERP · Дела с маркировкой",body:body.join(" "),url:Number.isSafeInteger(count)&&count>0?"/erp/?erp_screen=dashboard&erp_sign_queue=1":"/erp/?erp_screen=dashboard",tag:"chz-signature-"+day,renotify:false};
}
