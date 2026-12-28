// Separate aggregate evidence never invents a missing warehouse row.
// Official Seller API /v4/product/info/stocks: explicit scheme/stock/sku, total_items and cursor.
const id=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0?String(x):typeof x==='string'&&/^[1-9][0-9]{0,19}$/.test(x)?x:null;
const quantity=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0?x:typeof x==='string'&&/^\d+$/.test(x)&&Number.isSafeInteger(Number(x))?Number(x):null;
export async function readAggregate(call,offers){
 if(!Array.isArray(offers)||offers.length>300||new Set(offers).size!==offers.length||offers.some(x=>typeof x!=='string'||!x.trim()||x.length>200))throw Error('aggregate_scope');
 const all=[];
 for(let i=0;i<offers.length;i+=100){
  const list=offers.slice(i,i+100),seen=new Set(),cursors=new Set();let cursor='',total=null,done=false,n=0;
  for(let page=0;page<5;page++){
   const r=await call('/v4/product/info/stocks',{filter:{offer_id:list,visibility:'ALL'},limit:100,cursor});
   const count=quantity(r?.total_items);
   if(count===null||count>list.length||total!==null&&total!==count||!Array.isArray(r?.items)||typeof (r.cursor??'')!=='string')throw Error('aggregate_shape');
   total=count;
   for(const row of r.items){if(!list.includes(row.offer_id)||seen.has(row.offer_id)||!id(row.product_id)||!Array.isArray(row.stocks))throw Error('aggregate_identity');seen.add(row.offer_id);all.push(row);n++;}
   if(n>total)throw Error('aggregate_count');
   if(n===total){done=true;break;}
   if(!r.cursor||cursors.has(r.cursor)||!r.items.length)throw Error('aggregate_cursor');cursors.add(r.cursor);cursor=r.cursor;
  }
  if(!done)throw Error('aggregate_pagination');
 }
 return {complete:true,rows:all,fetchedAt:new Date().toISOString()};
}
export function aggregateEvidence(snapshot,{article,sku,productId},now=Date.now()){
 if(snapshot?.complete!==true||!Number.isFinite(Date.parse(snapshot.fetchedAt))||Date.parse(snapshot.fetchedAt)>now||now-Date.parse(snapshot.fetchedAt)>120000)return {state:'aggregate_stale'};
 const rows=snapshot.rows.filter(x=>x.offer_id===article);
 if(rows.length!==1||id(rows[0].product_id)!==id(productId))return {state:'aggregate_product_unconfirmed'};
 const f=rows[0].stocks.filter(x=>String(x.type).toLowerCase()==='fbs');
 if(f.length!==1||id(f[0].sku)!==id(sku)||f[0].shipment_type&&f[0].shipment_type!=='SHIPMENT_TYPE_GENERAL')return {state:'aggregate_fbs_unconfirmed'};
 const present=quantity(f[0].present),reserved=quantity(f[0].reserved);
 if(present===null||reserved===null||reserved>present)return {state:'aggregate_arithmetic_unconfirmed'};
 return {state:present===0&&reserved===0?'aggregate_exact_zero':'aggregate_nonzero',present,reserved};
}
