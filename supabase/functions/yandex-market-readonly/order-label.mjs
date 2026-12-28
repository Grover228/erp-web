import {SHOP,readOrders,createMarketReader,MarketReadError} from './logic.mjs';
const fail=(code,status=null)=>new MarketReadError(code,'order_label',status);
export const canFetchOrderLabel=o=>o?.remoteStatus==='PROCESSING'&&['STARTED','READY_TO_SHIP'].includes(o.remoteSubstatus);
export async function fetchOrderLabel(apiKey,orderId,{fetcher=fetch,now=new Date()}={}){
 if(typeof orderId!=='string'||!/^\d{1,15}$/.test(orderId)||!Number.isSafeInteger(Number(orderId))||Number(orderId)<=0)throw fail('invalid_order_id');
 // Verify identity, membership in real FBS campaign, current order status on every request.
 const result=await readOrders(createMarketReader(apiKey,fetcher),now,false);
 const matched=result.orders.filter(o=>o.orderId===orderId);
 if(matched.length!==1||!canFetchOrderLabel(matched[0]))throw fail('order_not_label_ready');
 const url=new URL('/v2/campaigns/'+SHOP.campaignId+'/orders/'+orderId+'/delivery/labels','https://api.partner.market.yandex.ru');
 url.searchParams.set('format','A9_HORIZONTALLY');
 let response;try{response=await fetcher(url.href,{method:'GET',headers:{'Api-Key':apiKey,Accept:'application/pdf'},redirect:'error',signal:AbortSignal.timeout(15000)})}catch{throw fail('transport_error')}
 if(!response.ok)throw fail(response.status===403?'permission_denied':response.status===400?'label_not_ready':'label_http_error',response.status);
 if(!/^application\/pdf(?:\s*;|$)/i.test(response.headers.get('content-type')||''))throw fail('invalid_pdf');
 const bytes=new Uint8Array(await response.arrayBuffer());
 if(bytes.length<16||bytes.length>5_000_000||new TextDecoder('ascii').decode(bytes.slice(0,5))!=='%PDF-'||!new TextDecoder('ascii').decode(bytes.slice(-1024)).includes('%%EOF'))throw fail('invalid_pdf');
 return bytes;
}
