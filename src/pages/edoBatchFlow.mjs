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
