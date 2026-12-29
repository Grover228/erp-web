// Build the updated existing scheduled worker and stock-transfer endpoint. No deployment.
import fs from "node:fs";import path from "node:path";
const specs=[
["index.ts","supabase/functions/ozon-fbs-stock-auto/index.ts"],
["ozonSellerCredentials.ts","supabase/functions/_shared/ozonSellerCredentials.ts"],
["ozonSellerCredentialsLogic.mjs","supabase/functions/_shared/ozonSellerCredentialsLogic.mjs"],
["logic.mjs","supabase/functions/ozon-fbs-stock-auto/logic.mjs"],
["promotion-opt-out-logic.mjs","supabase/functions/ozon-auto-add-opt-out/logic.mjs"],
["auto.mjs","supabase/functions/ozon-fbs-stock-auto/auto.mjs"],
["publication.mjs","supabase/functions/ozon-fbs-stock-auto/publication.mjs"],
["shared-auto.mjs","supabase/functions/ozon-fbs-stock-auto/shared-auto.mjs"],
["import-link.mjs","supabase/functions/ozon-fbs-stock-auto/import-link.mjs"],
["explicit-stock.mjs","supabase/functions/ozon-fbs-stock-auto/explicit-stock.mjs"],
["primary-marked-auto.mjs","supabase/functions/ozon-fbs-stock-auto/primary-marked-auto.mjs"],
["manifest-proof.mjs","supabase/functions/ozon-fbs-hat-pilot-stock/manifest-proof.mjs"],
["primary-enrollment.mjs","supabase/functions/ozon-fbs-hat-pilot-stock/primary-enrollment.mjs"],
["primary-catalog-policy.mjs","supabase/functions/ozon-fbs-stock-auto/primary-catalog-policy.mjs"],
["primary-catalog-classification.mjs","supabase/functions/ozon-fbs-stock-auto/primary-catalog-classification.mjs"],
["primary-catalog-aggregate.mjs","supabase/functions/ozon-fbs-stock-auto/primary-catalog-aggregate.mjs"],
["primary-catalog-auto.mjs","supabase/functions/ozon-fbs-stock-auto/primary-catalog-auto.mjs"],
["targeted-stock-probe.mjs","supabase/functions/ozon-fbs-stock-auto/targeted-stock-probe.mjs"],
["delayed-readback.mjs","supabase/functions/ozon-fbs-stock-auto/delayed-readback.mjs"],
["gtin-report.mjs","supabase/functions/ozon-fbs-stock-auto/gtin-report.mjs"],
["marking-chz.mjs","supabase/functions/ozon-fbs-orders/marking-chz.mjs"],
["marking.mjs","supabase/functions/ozon-fbs-orders/marking.mjs"],
["chz-intro-logic.mjs","supabase/functions/chz-fbo-introduction/logic.mjs"]
];
const flat=new Map(specs.map(([name,source])=>[source,name]));
export function buildPrimaryMarkedWorker(read=s=>fs.readFileSync(s,"utf8")){
 const files=specs.map(([name,source])=>({name,content:read(source).replace(/(from\s*["'])(\.[^"']+)(["'])/g,(_m,left,rel,right)=>{
  const target=path.posix.normalize(path.posix.join(path.posix.dirname(source),rel)),file=flat.get(target);if(!file)throw Error("Unmapped dependency "+target);return left+"./"+file+right;
 })}));
 return {name:"ozon-fbs-stock-auto",entrypoint_path:"index.ts",verify_jwt:false,files};
}
export function buildMarkedStockTransfer(read=s=>fs.readFileSync(s,"utf8")){
 return {name:"stock-transfer",entrypoint_path:"index.ts",verify_jwt:true,files:[{name:"index.ts",content:read("supabase/functions/stock-transfer/index.ts")}]};
}
if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(new URL(import.meta.url).pathname))console.log(JSON.stringify(process.argv[2]==="transfer"?buildMarkedStockTransfer():buildPrimaryMarkedWorker()));
