// Warehouse-level outbound publisher. A run can send at most one verified transfer.
import {dispatchClaim} from "./publication.mjs";
export async function autoPublish({seller,warehouse,db,read,send,promotionGate,now=Date.now}) {
 const ctrl=await db.control();
 if (!ctrl?.enabled || !ctrl.enabled_at) return {status:"disabled"};
 const remote=await read(warehouse);
 if (remote?.complete!==true || remote.warehouse?.id!==warehouse || remote.warehouse?.isRfbs!==false) throw Error("warehouse_incomplete");
 const plan=await db.preview(remote);
 const rows=await db.candidates(plan.runId);
 const blocked=new Set(await db.blocked());
 const eligible=rows.filter(x=>["candidate","reserve_review","historical_order_review","drift_review"].includes(x.reason) && x.sku && Number(x.local_free)>0 && !blocked.has(x.article));
 let promotionBlocked=null;
 for(const row of eligible) {
  const confirmed=await db.isNewTransfer(row.id);
  if(!confirmed)continue;
  const gate=await promotionGate({article:row.article,sku:row.sku});if(gate?.ok!==true){promotionBlocked={article:row.article,reason:gate?.reason??"promotion_check_failed"};continue;}
  const latest=await read(warehouse);
  const targets=latest.stocks.filter(x=>x.article===row.article);
  if(latest.complete!==true || latest.warehouse?.id!==warehouse || targets.length!==1) return {status:"remote_changed",article:row.article};
  const evidence=targets[0];
  if(String(evidence.sku)!==String(row.sku)||evidence.free!==Number(row.remote_free)||evidence.reserved!==0||
     evidence.present!==evidence.free || now()-Date.parse(latest.fetchedAt)>12000) return {status:"remote_changed",article:row.article};
  const claim=await db.claim(row.id,{...evidence,warehouseId:warehouse,fetchedAt:latest.fetchedAt});
  if (claim?.status==="blocked") return {status:"claim_blocked",reason:claim.reason,article:row.article};
  if (!claim?.id||claim.warehouseId!==warehouse||claim.article!==row.article||String(claim.sku)!==String(row.sku)||Number(claim.target)!==Number(row.local_free)) throw Error("claim_mismatch");
  const result=await dispatchClaim(claim,(path,body)=>{
   const entry=body.stocks?.[0];
   if(path!=="/v2/products/stocks"||body.stocks.length!==1||entry.offer_id!==claim.article||
      String(entry.warehouse_id)!==warehouse||entry.stock!==Number(claim.target))throw Error("outbound_scope");
   return send(path,body);
  },read,db.finish);
  return {status:result.state,article:claim.article,quantity:Number(claim.target),detail:result.detail};
 }
 if(promotionBlocked)return {status:"promotion_opt_out_unconfirmed",...promotionBlocked};
 return {status:"nothing_to_publish",counts:plan.counts};
}
