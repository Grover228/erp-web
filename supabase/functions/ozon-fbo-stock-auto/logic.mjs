export async function readFbo(call){
 const records=[],seen=new Set();
 const uint=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?v:typeof v==="string"&&/^\d+$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
 for(const visibility of ["ALL","ARCHIVED"]){
  const cursors=new Set();let cursor="",total=null,count=0,done=false;
  for(let page=0;page<30;page++){
   const res=await call("/v4/product/info/stocks",{filter:{visibility},limit:200,cursor});
   const n=uint(res?.total_items??res?.total);
   if(n===null||!Array.isArray(res?.items)||total!==null&&total!==n)throw Error("catalog_page_invalid");
   total=n;
   for(const row of res.items){
    const article=String(row.offer_id??"").trim(),id=String(row.product_id??"");
    if(!article||!/^\d+$/.test(id)||seen.has(article.toLowerCase())||!Array.isArray(row.stocks))throw Error("catalog_duplicate_or_invalid");
    seen.add(article.toLowerCase());count++;
    const fbo=row.stocks.filter(s=>String(s.type).toLowerCase()==="fbo");
    if(fbo.length>1)throw Error("duplicate_fbo_channel");
    if(!fbo.length){records.push({article,productId:id,known:false});continue;}
    const s=fbo[0],present=uint(s.present),reserved=uint(s.reserved),sku=String(s.sku??"");
    if(present===null||reserved===null||reserved>present||(!/^\d+$/.test(sku)&&present>0)||s.shipment_type&&s.shipment_type!=="SHIPMENT_TYPE_GENERAL"&&present>0)throw Error("fbo_stock_invalid");
    records.push({article,productId:id,sku,present,reserved,known:true});
   }
   if(count>total||records.length>6000)throw Error("catalog_count_invalid");
   if(count===total){done=true;break;}if(!res.cursor||cursors.has(res.cursor)||!res.items.length)throw Error("catalog_cursor_invalid");
   cursors.add(res.cursor);cursor=res.cursor;
  }
  if(!done)throw Error("catalog_incomplete");
 }
 return {fetchedAt:new Date().toISOString(),complete:true,records};
}