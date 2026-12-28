// General channel eligibility policy. PRIMARY free, not on-hand, is stock master.
// Enrollment is separate from publication, and each channel must prove its own card/mapping.
// No unchecked category, article, or code creates a candidate by default.
export function primaryEnrollmentDecision({article,sku,active,exactMapping,activeCard,channelEnabled,primaryFree,explicitlyExcluded,paused,category,groupProof,cohort,alreadyEnrolled}){
 const blocked=reason=>({eligible:false,target:0,reason});
 if(article==="bini-pink-36-40"||explicitlyExcluded===true||paused===true)return blocked("explicit_exclusion");
 if(active!==true||exactMapping!==true||activeCard!==true||channelEnabled!==true||typeof article!=="string"||!article||typeof sku!=="string"||!sku)return blocked("channel_unconfirmed");
 if(!Number.isSafeInteger(primaryFree)||primaryFree<0)return blocked("stock_unknown");
 if(primaryFree===0)return {eligible:alreadyEnrolled===true,target:0,reason:alreadyEnrolled===true?"deplete":"no_stock"};
 if(category==="unmarked"){
  if(groupProof?.officialConfirmed!==true||groupProof?.current!==true)return blocked("category_unconfirmed");
  return {eligible:true,target:primaryFree,reason:"verified_unmarked"};
 }
 if(category!=="marked")return blocked("category_unconfirmed");
 if(cohort?.article!==article||cohort?.sku!==sku||cohort?.physicalConfirmed!==true||cohort?.ownershipConfirmed!==true||cohort?.current!==true||!Number.isSafeInteger(cohort.available)||cohort.available<0)return blocked("marked_cohort_unconfirmed");
 return {eligible:true,target:Math.min(primaryFree,cohort.available),reason:"verified_marked_cohort"};
}
