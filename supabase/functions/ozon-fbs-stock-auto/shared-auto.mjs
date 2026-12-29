// Staged only. SQL control/claim wiring must be verified before activation.
import {stockRequest,verifyWriteResult} from "./logic.mjs";
const valid=x=>Number.isSafeInteger(x)&&x>=0;
export async function sharedAutoPublish({warehouse,db,read,send,promotionGate,now=Date.now}){
 const ctrl=await db.control();
 if(ctrl?.mode!=="shared"||!ctrl.enabled)return {status:"disabled"};
 // The connector must first import latest Ozon orders and post local reserves.
 if(!await db.refreshOrders())return {status:"orders_pending"};
 const remote=await read(warehouse);
 if(remote?.complete!==true||remote.warehouse?.id!==warehouse||remote.warehouse?.isRfbs!==false)return {status:"warehouse_incomplete"};
 const delayed=db.reconcileDelayed?await db.reconcileDelayed(remote):{status:"none"};
 if(delayed.status==="review_required")return {status:"delayed_review_required"};
 const plan=await db.previewShared(remote);
 let promotionBlocked=null;
 for(const row of plan.changes){
  if(!valid(row.target)||!valid(row.previous)||!row.article||!row.sku||row.target===row.previous)continue;
  if(row.target>0){const gate=await promotionGate({article:row.article,sku:row.sku});if(gate?.ok!==true){promotionBlocked={article:row.article,reason:gate?.reason??"promotion_check_failed"};continue;}}
  const fresh=await read(warehouse);
  const targets=fresh.stocks?.filter(x=>x.article===row.article&&String(x.sku)===String(row.sku))||[];
  const absent=row.initialZero===true&&targets.length===0?(fresh.initialZeros??[]).filter(x=>x.article===row.article&&String(x.sku)===String(row.sku)&&["aggregate_zero_warehouse_absent","targeted_complete_empty_warehouse_absent"].includes(x.source)):[];
  if(fresh.complete!==true||fresh.warehouse?.id!==warehouse||targets.length+absent.length!==1||now()-Date.parse(fresh.fetchedAt)>12000||!Number.isFinite(Date.parse(fresh.fetchedAt)))return {status:"remote_changed"};
  const evidence=targets[0]??absent[0];
  if(evidence.free!==row.previous||evidence.reserved!==0||evidence.present!==evidence.free)return {status:"remote_changed"};
  const claim=await db.claimShared(row.id,{...evidence,warehouseId:warehouse,fetchedAt:fresh.fetchedAt});
  if(claim?.status==="blocked")return {status:"claim_blocked",reason:claim.reason};
  if(!claim?.id||claim.article!==row.article||String(claim.sku)!==String(row.sku)||claim.warehouseId!==warehouse||claim.target!==row.target)throw Error("claim_mismatch");
  const request=stockRequest(warehouse,row.article,row.target);
  let state="uncertain",detail="transport_unknown";
  try {
   if(verifyWriteResult(await send("/v2/products/stocks",request),request)){
    const after=await read(warehouse);
    const match=after.stocks?.filter(x=>x.article===row.article&&String(x.sku)===String(row.sku))||[];
    if(after.complete===true&&after.warehouse?.id===warehouse&&match.length===1&&match[0].free===row.target&&match[0].reserved===0){state="verified";detail="readback_matches";}
    else detail="readback_mismatch";
   }else detail="write_result_unconfirmed";
  }catch{}
  await db.finish(claim.id,state,detail);
  return {status:state,article:row.article,quantity:row.target,...(delayed.status==="verified"?{delayedReconciled:delayed}:{})};
 }
 if(promotionBlocked)return {status:"promotion_opt_out_unconfirmed",...promotionBlocked};
 return {status:"nothing_to_publish",...(delayed.status==="verified"?{delayedReconciled:delayed}:{})};
}
