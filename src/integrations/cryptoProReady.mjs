// CryptoPro's SDK is a Promise with API methods attached directly to it.
// Awaiting the Promise yields undefined. Never return the thenable itself.
export async function waitForCryptoProApi(getSDK,{timeoutMs=23000,pollMs=100}={}){
 const deadline=Date.now()+timeoutMs;
 let sdk=getSDK();
 while(!sdk && Date.now()<deadline){
   await new Promise(resolve=>setTimeout(resolve,pollMs));
   sdk=getSDK();
 }
 if(!sdk)throw new Error("API КриптоПро не загрузился на странице. Проверьте расширение и обновите ERP.");
 let timer;
 try{
   await Promise.race([Promise.resolve(sdk),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("Истекло время ожидания ответа КриптоПро.")),Math.max(1,deadline-Date.now()));})]);
 }catch(cause){
   const reason=cause instanceof Error?cause.message:String(cause||"неизвестная ошибка");
   throw new Error("КриптоПро не завершил загрузку: "+reason);
 }finally{clearTimeout(timer);}
 if(typeof sdk.CreateObjectAsync!=="function")throw new Error("КриптоПро загрузился, но не предоставил асинхронный интерфейс. Проверьте версию расширения и установленный Browser plug-in.");
 // Box the SDK so promise resolution cannot assimilate it.
 return {api:sdk};
}
