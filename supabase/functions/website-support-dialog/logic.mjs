export function validEventId(id){
 return typeof id==='string'&&/^[1-9][0-9]{0,18}$/.test(id)&&BigInt(id)<=9223372036854775807n;
}
export function parseDialogRequest(raw){
 if(typeof raw!=='string'||raw.length>256)throw Error('invalid_request');
 const value=JSON.parse(raw);
 if(!value||Object.keys(value).join(',')!=='eventId'||!validEventId(value.eventId))throw Error('invalid_request');
 return value.eventId;
}
export function sanitizeDialog(raw,eventId){
 if(!raw||Object.keys(raw).sort().join(',')!=='eventId,hasEarlier,hasLater,messages,ok'||raw.ok!==true||raw.eventId!==eventId||
 typeof raw.hasEarlier!=='boolean'||typeof raw.hasLater!=='boolean'||!Array.isArray(raw.messages)||raw.messages.length<1||raw.messages.length>41)throw Error('feed_unavailable');
 let previous=0n,selected=false,before=0,after=0;
 const messages=raw.messages.map(m=>{
  if(!m||Object.keys(m).sort().join(',')!=='at,body,id,sender'||!validEventId(m.id)||BigInt(m.id)<=previous||!['visitor','staff'].includes(m.sender)||
 typeof m.body!=='string'||!m.body.length||[...m.body].length>1000||!Number.isFinite(Date.parse(m.at)))throw Error('feed_unavailable');
  previous=BigInt(m.id);
  if(m.id===eventId){if(m.sender!=='visitor')throw Error('feed_unavailable');selected=true}
  else if(BigInt(m.id)<BigInt(eventId))before++;else after++;
  return {id:m.id,sender:m.sender,body:m.body,at:new Date(m.at).toISOString()};
 });
 if(!selected||before>20||after>20)throw Error('feed_unavailable');
 return {ok:true,eventId,hasEarlier:raw.hasEarlier,hasLater:raw.hasLater,messages};
}
// Pure mock-testable auth-first adapter. Actor never accepted from request.
export async function readDialog({eventId,authorize,sign,fetchDialog}){
 const actor=await authorize();
 if(!actor)return {status:403,body:{ok:false,code:'dialog_forbidden'}};
 const signed=await sign(actor,eventId);
 if(signed.error||!signed.data)return signed.error?.code==='42501'?{status:403,body:{ok:false,code:'dialog_forbidden'}}:{status:503,body:{ok:false,code:'feed_unavailable'}};
 try{
  const data=await fetchDialog(signed.data);
  if(data?.ok===false&&data.code==='event_not_found')return {status:404,body:{ok:false,code:'event_not_found'}};
  return {status:200,body:sanitizeDialog(data,eventId)};
 }catch{return {status:503,body:{ok:false,code:'feed_unavailable'}}}
}
