const positive = (v) => ((typeof v==="string"||typeof v==="number")&&/^\d{1,18}$/.test(String(v))&&BigInt(String(v))>0n) ? String(BigInt(String(v))) : null;
export async function inspectImportLink(job,call) {
 const status=await call("/v1/product/import/info",{task_id:Number(job.task_id)});
 const matches=status?.result?.items?.filter(x=>x.offer_id===job.offer_id)??[];
 if(matches.length>1)return {state:"review",detail:"duplicate_task_offer"};
 const imported=matches[0];
 if(!imported)return {state:"pending",detail:"waiting_for_import"};
 if(["failed","error","skipped"].includes(imported.status))return {state:"review",detail:"import_rejected"};
 if(imported.status!=="imported")return {state:"pending",detail:"waiting_for_import"};
 const data=await call("/v3/product/info/list",{offer_id:[job.offer_id]});
 const items=data?.items??data?.result?.items;
 if(!Array.isArray(items))return {state:"pending",detail:"waiting_for_catalog"};
 if(items.length>1)return {state:"review",detail:"duplicate_catalog_offer"};
 const item=items[0];
 if(!item)return {state:"pending",detail:"waiting_for_catalog"};
 if(item.offer_id!==job.offer_id)return {state:"review",detail:"offer_mismatch"};
 const product=positive(item.id??item.product_id);
 const submitted=positive(imported.product_id);
 if(!product)return {state:"pending",detail:"waiting_for_product_id"};
 if(submitted&&submitted!==product)return {state:"review",detail:"product_mismatch"};
 const codes=Array.isArray(item.barcodes)?item.barcodes.map(String):[];
 if(!codes.length)return {state:"pending",detail:"waiting_for_barcode"};
 if(!codes.includes(job.barcode))return {state:"review",detail:"barcode_mismatch"};
 const skus=[...new Set([item.sku,...(Array.isArray(item.sources)?item.sources.map(s=>s.sku):[])].map(positive).filter(Boolean))];
 if(!skus.length)return {state:"pending",detail:"waiting_for_sku"};
 return {state:"ready",product,skus};
}
