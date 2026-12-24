const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const products=new Set(['hat-58','wipes-3','wipes-5','shorts']);
export async function signFeed(keyHex,timestamp=Math.floor(Date.now()/1000),nonce=crypto.randomUUID()){
 if(!/^[a-f0-9]{64}$/.test(keyHex)||!Number.isSafeInteger(timestamp)||!uuid.test(nonce))throw Error('invalid feed config');const key=await crypto.subtle.importKey('raw',Uint8Array.from(keyHex.match(/../g),b=>parseInt(b,16)),{name:'HMAC',hash:'SHA-256'},false,['sign']);const sig=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode('website-test-feed:v1:'+timestamp+':'+nonce));return{p_timestamp:timestamp,p_nonce:nonce,p_signature:Array.from(new Uint8Array(sig),b=>b.toString(16).padStart(2,'0')).join('')};
}
export function sanitizeFeed(data){
 if(data?.ok!==true||!Array.isArray(data.orders)||data.orders.length>30)throw Error('invalid feed');return data.orders.map(d=>{if(!uuid.test(d.external_id)||d.source!=='website'||d.test!==true||d.status!=='test_awaiting_payment'||!Number.isFinite(Date.parse(d.created_at))||![d.total_kopecks,d.goods_kopecks,d.delivery_kopecks].every(Number.isSafeInteger)||d.goods_kopecks<=0||d.delivery_kopecks<0||d.total_kopecks!==d.goods_kopecks+d.delivery_kopecks||!Array.isArray(d.items)||d.items.length<1||d.items.length>10||d.items.some(i=>!products.has(i.id)||!Number.isInteger(i.quantity)||i.quantity<1||i.quantity>20))throw Error('invalid order');return{externalId:d.external_id,source:'website',test:true,status:'test_draft',createdAt:d.created_at,goodsKopecks:d.goods_kopecks,deliveryKopecks:d.delivery_kopecks,totalKopecks:d.total_kopecks,items:d.items.map(i=>({id:i.id,quantity:i.quantity})),pickupAddress:String(d.pickup_address??'').slice(0,512)}})
}

/** Only report a completed test stock issue if the exact immutable movement matches the source order. */
export function attachTestIssueStatus(orders,rows){
 const known=Array.isArray(rows);
 return orders.map(o=>{
  if(!known)return {...o,stockIssueStatus:'unknown'};
  const matches=rows.filter(r=>r.source_document_id===o.externalId);
  if(!matches.length)return {...o,stockIssueStatus:'not_processed'};
  const valid=o.test===true&&o.items.length===1&&o.items[0].id==='wipes-3'&&matches.length===1&&matches.every(r=>r.id===o.externalId&&r.source_document_type==='website_test_stock_issue'&&r.movement_type==='manual_write_off'&&r.item_type==='product'&&r.product_id==='29a626fa-fad8-4c9c-9f55-44d057167ce9'&&r.item_id===null&&r.warehouse_id==='70c84f08-b704-4e98-8c97-396c8a537e2a'&&Number(r.quantity)===-o.items[0].quantity);
  return {...o,stockIssueStatus:valid?'completed':'unknown'};
 });
}
