// One explicit owner decision; prepare EVERY selected document before reading any buyer payload.
// Every payload is validated before native signing; dispatch is serial and stops on first error.
export async function preflightSelected(items,{prepareOne,payloadOne}){
 const pending=[];
 for(const item of items){if(await prepareOne(item))pending.push(item);}
 const titles=[];
 for(const item of pending)titles.push({item,b:await payloadOne(item)});
 return titles;
}
export async function dispatchSelected(titles,{dispatchOne,onConfirmed}){
 for(const title of titles){const result=await dispatchOne(title);if(!['provider_confirmed','provider_confirmed_archive'].includes(result?.status))throw Error('Статус требует сверки. Повторная отправка запрещена.');await onConfirmed(title);}
}

// Isolated read-only source diagnostic. Every document is visited even on failure.
// Caller supplies only a source reader; there is no nonce, prepare or dispatch API here.
export async function diagnoseSources(items,{readSource,validate,onProgress=()=>{}}){
 const result=[];
 for(const item of items){let row;
  try{const source=await readSource(item);await validate(item,source);row={documentKey:item.documentKey,ok:true,message:'Исходник подтверждён сервером; УКЭП ещё не проверялась'};}
  catch(e){row={documentKey:item.documentKey,ok:false,message:String(e instanceof Error?e.message:e||'Источник не подтверждён').replace(/[\x00-\x1f]/g,' ').slice(0,300)};}
  result.push(row);await onProgress(row,result.length,items.length);
 }
 return result;
}

// A buyer payload is an idempotent read; retry only the explicit pre-download upstream failure.
export async function retryBuyerPayload(read,{wait=ms=>new Promise(r=>setTimeout(r,ms)),onRetry=()=>{}}={}){
 try{return await read()}catch(e){if(e?.readRetryAllowed!==true)throw e;await onRetry();await wait(1800);return await read();}
}
