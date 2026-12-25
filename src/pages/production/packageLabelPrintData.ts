import { supabase } from "../../supabase";
import { buildPackageLabelData, isPackageLabelCandidate, type PackageLabelData, type PackageLabelProduct } from "./packageLabelPrint.mjs";

export async function preparePackageLabelData(order:{product_id:string;tech_card_id:string|null}, batchNumber:string,quantity:number,allocatedCount:number,allocationConfirmed:boolean):Promise<PackageLabelData|null>{
 if(!allocationConfirmed || allocatedCount!==0)return null;
 const productResult=await supabase.from("products").select("name,article,category,gtin,label_name,brand,size_name,composition,barcode").eq("id",order.product_id).single();
 if(productResult.error)throw productResult.error;
 const product=productResult.data as PackageLabelProduct;
 if(!isPackageLabelCandidate(product))return null;
 if(!order.tech_card_id)throw new Error("Не найдена техкарта наряда.");
 const [consumables,operations]=await Promise.all([
  supabase.from("tech_card_consumables").select("quantity,consumable:consumables(article)").eq("tech_card_id",order.tech_card_id),
  supabase.from("tech_card_operations").select("operation_name").eq("tech_card_id",order.tech_card_id)
 ]);
 if(consumables.error)throw consumables.error;if(operations.error)throw operations.error;
 // PostgREST may return a one-to-one relation as an object or array depending on generated typing.
 const rows=(consumables.data||[]).map((row:any)=>({quantity:row.quantity,consumable:Array.isArray(row.consumable)?row.consumable[0]:row.consumable}));
 return buildPackageLabelData({product,consumables:rows,operations:operations.data||[],quantity,allocatedCount,allocationConfirmed,batchNumber});
}
export function reservePackageLabelPopup(product:PackageLabelProduct|null|undefined):Window|null{
 if(!isPackageLabelCandidate(product))return null;
 try{
  const popup=window.open("","_blank","width=900,height=700");
  if(popup){popup.document.title="Товарные этикетки";popup.document.body.textContent="Сохраняю раскрой…";}
  return popup;
 }catch{return null;}
}
