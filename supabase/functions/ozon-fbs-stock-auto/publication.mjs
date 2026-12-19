// Future server-only transport. Never wired to a route in 149.
import {stockRequest,verifyWriteResult} from "./logic.mjs";
export async function dispatchClaim(claim,send,read,finish){
 if(!claim?.id||!Number.isSafeInteger(Number(claim.target))||Number(claim.target)<=0)throw Error("invalid_claim");
 const req=stockRequest(claim.warehouseId,claim.article,Number(claim.target));
 let state="uncertain",detail="transport_unknown";
 try{
  const res=await send("/v2/products/stocks",req);
  if(!verifyWriteResult(res,req)){detail="write_result_unconfirmed";}
  else{
   const fresh=await read(claim.warehouseId);
   const matches=fresh?.stocks?.filter(r=>r.article===claim.article&&String(r.sku)===claim.sku)||[];
   if(fresh?.complete===true&&fresh.warehouse?.id===claim.warehouseId&&matches.length===1&&matches[0].free===Number(claim.target)&&matches[0].reserved===0){state="verified";detail="readback_matches";}
   else detail="readback_mismatch";
  }
 }catch{detail="transport_unknown";}
 await finish(claim.id,state,detail);
 return {state,detail};
}
