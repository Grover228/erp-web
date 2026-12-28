import {readAggregate} from "./primary-catalog-aggregate.mjs";
import {readTargetedStock} from "./targeted-stock-probe.mjs";
const id=x=>typeof x==="number"&&Number.isSafeInteger(x)&&x>0?String(x):typeof x==="string"&&/^[1-9][0-9]{0,19}$/.test(x)?x:null;
const qty=x=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0?x:typeof x==="string"&&/^\d+$/.test(x)&&Number.isSafeInteger(Number(x))?Number(x):null;
const fresh=(t,now)=>Number.isFinite(Date.parse(t))&&Date.parse(t)<=now&&now-Date.parse(t)<=30000;
const exact=(a,p)=>{const r=a.filter(p);return r.length===1?r[0]:null};
export function delayedReadbackEvidence({attempt,plan,productId,remote,aggregate,targeted,now=Date.now()}){
 if(attempt.state!=="uncertain"||attempt.detail!=="readback_mismatch"||attempt.article!==plan.article||attempt.plan_id!==plan.id||!Number.isSafeInteger(plan.target)||plan.target<0)return null;
 if(remote?.complete!==true||String(remote.warehouse?.id)!==String(plan.warehouse)||remote.warehouse?.isRfbs!==false||!fresh(remote.fetchedAt,now)||!Array.isArray(remote.stocks))return null;
 const sku=id(plan.sku),pid=id(productId);if(!sku||!pid)return null;
 const wr=exact(remote.stocks,x=>x.article===plan.article&&id(x.sku)===sku);if(!wr||wr.free!==plan.target||wr.present!==plan.target||wr.reserved!==0||remote.stocks.filter(x=>x.article===plan.article||id(x.sku)===sku).length!==1)return null;
 if(aggregate?.complete!==true||!fresh(aggregate.fetchedAt,now)||!Array.isArray(aggregate.rows))return null;
 const a=exact(aggregate.rows,x=>x.offer_id===plan.article&&id(x.product_id)===pid);
 const fs=exact(a?.stocks??[],x=>String(x.type).toLowerCase()==="fbs");
 if(!fs||id(fs.sku)!==sku||qty(fs.present)!==plan.target||qty(fs.reserved)!==0||fs.shipment_type&&fs.shipment_type!=="SHIPMENT_TYPE_GENERAL")return null;
 if(targeted?.complete!==true||targeted.state!=="records"||targeted.article!==plan.article||targeted.sku!==sku||targeted.productId!==pid||!fresh(targeted.fetchedAt,now)||targeted.rows.length!==1)return null;
 const tr=targeted.rows[0];if(tr.warehouseId!==String(plan.warehouse)||tr.free!==plan.target||tr.present!==plan.target||tr.reserved!==0)return null;
 return {source:"delayed_confirmed_three_reads",article:plan.article,sku,productId:pid,warehouseId:String(plan.warehouse),present:plan.target,free:plan.target,reserved:0,warehouseFetchedAt:remote.fetchedAt,aggregateFetchedAt:aggregate.fetchedAt,targetedFetchedAt:targeted.fetchedAt};
}
export async function reconcileDelayedReadback({server,seller,warehouse,call,remote}){
 const attempts=await server.from("shared_fbs_attempts").select("id,plan_id,article,state,detail").eq("seller",seller).eq("state","uncertain").limit(2);
 if(attempts.error||!Array.isArray(attempts.data))return {status:"review_required"};
 if(attempts.data.length===0)return {status:"none"};
 if(attempts.data.length!==1||attempts.data[0].detail!=="readback_mismatch")return {status:"review_required"};
 const attempt=attempts.data[0],plans=await server.from("shared_fbs_plans").select("id,article,sku,warehouse,target").eq("id",attempt.plan_id).eq("seller",seller).limit(2);
 if(plans.error||plans.data?.length!==1||String(plans.data[0].warehouse)!==warehouse)return {status:"review_required"};
 const plan=plans.data[0],products=await server.from("ozon_products").select("offer_id,ozon_product_id").eq("offer_id",plan.article).limit(2);
 if(products.error||products.data?.length!==1)return {status:"review_required"};
 const productId=String(products.data[0].ozon_product_id);
 // Do not send stock again. If the full warehouse is not yet at target, defer without calling more routes.
 const row=exact(remote.stocks??[],x=>x.article===plan.article&&id(x.sku)===id(plan.sku));
 if(!row||row.free!==plan.target||row.reserved!==0||row.present!==plan.target)return {status:"review_required"};
 try{
  const [aggregate,targeted]=await Promise.all([readAggregate(call,[plan.article]),readTargetedStock(call,{article:plan.article,sku:String(plan.sku),productId})]);
  const proof=delayedReadbackEvidence({attempt,plan,productId,remote,aggregate,targeted});
  if(!proof)return {status:"review_required"};
  const r=await server.rpc("shared_fbs_reconcile_delayed_readback",{p_seller:seller,p_id:attempt.id,p_fresh:proof});
  if(r.error||r.data!==true)return {status:"review_required"};
  return {status:"verified",article:plan.article,quantity:plan.target};
 }catch{return {status:"review_required"}}
}
