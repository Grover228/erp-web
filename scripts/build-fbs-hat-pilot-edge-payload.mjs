// Build the exact flat upload expected by the existing hosted function.
// No network, secrets or deployment. Output is reviewable server source only.
import fs from "node:fs";
const specs=[
 ["index.ts","supabase/functions/ozon-fbs-marking-readonly/index.ts"],
 ["pilot-router.mjs","supabase/functions/ozon-fbs-marking-readonly/pilot-router.mjs"],
 ["ozonSellerCredentials.ts","supabase/functions/_shared/ozonSellerCredentials.ts"],
 ["ozonSellerCredentialsLogic.mjs","supabase/functions/_shared/ozonSellerCredentialsLogic.mjs"],
 ["marking.mjs","supabase/functions/ozon-fbs-orders/marking.mjs"],
 ["marking-task.mjs","supabase/functions/ozon-fbs-orders/marking-task.mjs"],
 ["marking-chz.mjs","supabase/functions/ozon-fbs-orders/marking-chz.mjs"],
 ["chz-intro-logic.mjs","supabase/functions/chz-fbo-introduction/logic.mjs"],
 ["fbs-intro-enqueue.mjs","supabase/functions/ozon-fbs-orders/fbs-intro-enqueue.mjs"],
 ["hat-pilot.ts","supabase/functions/ozon-fbs-hat-pilot/index.ts"],
 ["hat-pilot-logic.mjs","supabase/functions/ozon-fbs-hat-pilot/logic.mjs"],
 ["hat-pilot-stock.ts","supabase/functions/ozon-fbs-hat-pilot-stock/index.ts"],
 ["hat-pilot-stock-logic.mjs","supabase/functions/ozon-fbs-hat-pilot-stock/logic.mjs"],
 ["hat-cohort-proof.mjs","supabase/functions/ozon-fbs-hat-pilot-stock/cohort-proof.mjs"],
 ["primary-enrollment.mjs","supabase/functions/ozon-fbs-hat-pilot-stock/primary-enrollment.mjs"],
 ["manifest-proof.mjs","supabase/functions/ozon-fbs-hat-pilot-stock/manifest-proof.mjs"],
 ["primary-marked-auto.mjs","supabase/functions/ozon-fbs-stock-auto/primary-marked-auto.mjs"],
 ["primary-catalog-policy.mjs","supabase/functions/ozon-fbs-stock-auto/primary-catalog-policy.mjs"],
 ["primary-catalog-aggregate.mjs","supabase/functions/ozon-fbs-stock-auto/primary-catalog-aggregate.mjs"],
 ["gtin-report.mjs","supabase/functions/ozon-fbs-stock-auto/gtin-report.mjs"],
 ["gtin-report-import.ts","supabase/functions/ozon-fbs-hat-pilot-stock/gtin-report-import.ts"],
 ["stock-reconcile-logic.mjs","supabase/functions/ozon-fbs-stock-auto/logic.mjs"]
];
import path from "node:path";
const flatBySource=new Map(specs.map(([name,source])=>[source,name]));
export function buildFbsHatPilotEdgePayload(read=s=>fs.readFileSync(s,"utf8")){
 const files=specs.map(([name,source])=>{
  const content=read(source).replace(/(from\s*["'])(\.[^"']+)(["'])/g,(_m,left,rel,right)=>{
   const target=path.posix.normalize(path.posix.join(path.posix.dirname(source),rel)),flat=flatBySource.get(target);
   if(!flat)throw Error("Unmapped dependency "+target);
   return left+"./"+flat+right;
  });
  return {name,content};
 });
 return {name:"ozon-fbs-marking-readonly",entrypoint_path:"index.ts",verify_jwt:true,files};
}
if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(new URL(import.meta.url).pathname))console.log(JSON.stringify(buildFbsHatPilotEdgePayload()));
