import {supabase} from "../../supabase";
import type {ProductItem,TechCardItem} from "./productionTypes";
import {intentKey} from "./stockPreview.mjs";
export type FabricSource="sleeve"|"roll";
export type CreateProductionOrderInput={product:ProductItem;techCard:TechCardItem;quantity:number;comment?:string|null;productionPlanItemId?:string|null;fabricSource?:FabricSource};
export type StockPreviewRow={item_type:string;item_id:string;item_name:string;unit:string;per_unit_stock:number;required:number;available:number;shortage:number};
export class ProductionStockShortageError extends Error {
  requirements:StockPreviewRow[];
  constructor(rows:StockPreviewRow[]){super("Недостаточно свободных материалов. Проверь список нехватки.");this.requirements=rows;}
}
const KEY="erp.production.atomic-create.pending.v2";
let memoryPending:{intent:string;id:string}|null=null;
function readPending(){try{const raw=sessionStorage.getItem(KEY);if(raw){const v=JSON.parse(raw);if(typeof v.intent==="string"&&typeof v.id==="string")return v}}catch{}return memoryPending}
function storePending(v:{intent:string;id:string}|null){memoryPending=v;try{if(v)sessionStorage.setItem(KEY,JSON.stringify(v));else sessionStorage.removeItem(KEY)}catch{}}
export async function createProductionOrder({product,techCard,quantity,comment,productionPlanItemId=null,fabricSource="sleeve"}:CreateProductionOrderInput){
 const n=Number(quantity);if(!Number.isSafeInteger(n)||n<=0)throw Error("Укажи целое количество больше 0");
 if(techCard.product_id!==product.id||!techCard.is_active)throw Error("Не найдена активная техкарта изделия");
 const normalizedComment=comment?.trim()||null;
 const intent=intentKey({card:techCard.id,quantity:n,source:fabricSource,comment:normalizedComment,plan:productionPlanItemId});
 let pending=readPending();
 if(pending&&pending.intent!==intent)throw Error("Предыдущая попытка создания ещё не подтверждена. Верни её параметры и повтори: ERP покажет тот же заказ, если он уже создан.");
 if(!pending){pending={intent,id:crypto.randomUUID()};storePending(pending)}
 // Same existing dated read-only marking service; not a second stock check.
 let proofId:string|null=null;
 if(/^bini-(black|gr[ae]y)-(50|52|54|56|58)$/.test(product.article||"")){
   try{const {data,error}=await supabase.functions.invoke("chz-planned-hat-tariff",{body:{mode:"issue_production_proof",requestId:pending.id,productId:product.id,techCardId:techCard.id}});if(!error&&data?.eligible===true&&data?.proofId===pending.id)proofId=data.proofId}catch{/* existing catalog fallback */}
 }
 const {data,error}=await supabase.rpc("erp_create_production_order_v2",{p_request_id:pending.id,p_card:techCard.id,p_quantity:n,p_source:fabricSource,p_comment:normalizedComment,p_plan_item:productionPlanItemId,p_marking_proof_id:proofId});
 if(error){
   // Known PostgreSQL failure rolls transaction back. Network uncertainty retains id.
   if(error.code&&/^[0-9A-Z]{5}$/.test(error.code)&&!error.code.startsWith("PGRST"))storePending(null);
   throw new Error(error.code==="55P03"?"Остатки сейчас обновляются другим заказом. Повтори создание.":error.message||"Результат создания неизвестен. Повтори с теми же параметрами.");
 }
 if(data?.ok===false&&data.kind==="shortage"&&Array.isArray(data.requirements)){storePending(null);throw new ProductionStockShortageError(data.requirements)}
 if(data?.ok!==true||typeof data.order_id!=="string"||typeof data.order_number!=="string")throw Error("Результат создания неизвестен. Повтори с теми же параметрами.");
 storePending(null);
 return {orderId:data.order_id as string,orderNumber:data.order_number as string};
}
export type PendingProductionIntent={requestId:string;cardId:string;quantity:number;source:FabricSource;comment:string;planId:string|null};
export function getPendingProductionIntent():PendingProductionIntent|null{
 const p=readPending();if(!p)return null;
 try{const [cardId,quantity,source,comment,planId]=JSON.parse(p.intent);
 if(typeof cardId!=="string"||!Number.isSafeInteger(quantity)||quantity<=0||(source!=="sleeve"&&source!=="roll")||typeof comment!=="string"||(planId!==null&&typeof planId!=="string"))return null;
 return {requestId:p.id,cardId,quantity,source,comment,planId};
 }catch{return null}
}
export async function recoverPendingProduction(){
 const p=getPendingProductionIntent();if(!p)return {status:"none"} as const;
 const {data,error}=await supabase.rpc("erp_production_creation_status_v2",{p_request_id:p.requestId});
 if(error)throw new Error("Не удалось проверить предыдущую попытку. Её ключ сохранён.");
 if(data?.status==="created"&&typeof data.order_number==="string"&&typeof data.order_id==="string"){
   // Don't clear a different pending intent if another form changed while request was in flight.
   if(readPending()?.id===p.requestId)storePending(null);
   return {status:"created",orderNumber:data.order_number as string,orderId:data.order_id as string} as const;
 }
 if(data?.status==="pending"||data?.status==="not_found")return {status:data.status as "pending"|"not_found"} as const;
 throw new Error("Результат проверки неизвестен. Её ключ сохранён.");
}
