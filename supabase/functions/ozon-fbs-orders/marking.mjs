// Pure eligibility and confirmation rules for Ozon's optional FBS no-label flow.
// Do NOT infer a valid transport-label exemption from the category, ERP mirror,
// current auto-assembly settings, or an HTTP success alone.
const numericId=(v)=>typeof v==="number" && Number.isSafeInteger(v) && v>0?String(v):typeof v==="string" && /^[1-9]\d*$/.test(v)?v:null;
const postingNumber=(v)=>typeof v==="string"&&/^\d+(?:-\d+){2}$/.test(v)?v:null;

export function classifyMarkedMono(posting, settings){
  const number=postingNumber(posting?.posting_number);
  const required=posting?.requirements?.products_requiring_mandatory_mark;
  const requiresMark=Array.isArray(required)&&Array.isArray(posting?.products)?posting.products.some(p=>required.some(v=>numericId(v)===numericId(p?.sku)&&numericId(v)!==null)):null;
  const no=(reason,ordinary=false)=>({eligible:false,reason,postingNumber:number,requiresMark,ordinary});
  if(!number)return no("Некорректный номер отправления.");
  if(posting.status!=="awaiting_deliver")return no("Отправление не ожидает отгрузки.",posting.status==="awaiting_packaging");
  if(!Array.isArray(posting.products)||posting.products.length===0)return no("Ozon не подтвердил состав отправления.");
  if(posting.products.length!==1)return no("Нужно отдельное отправление с одним товаром.",true);
  const product=posting.products[0];
  const sku=numericId(product?.sku);
  if(!sku||!Number.isSafeInteger(Number(product?.quantity))||Number(product?.quantity)<1)return no("Ozon не подтвердил состав SKU.");
  if(Number(product?.quantity)!==1)return no("Нужен один экземпляр одного SKU.",true);
  if(!Array.isArray(required))return no("Ozon не подтвердил обязательную маркировку.");
  if(!required.some(v=>numericId(v)===sku))return no("Для этого SKU нет подтверждения обязательной маркировки.",true);
  const otherRequirements=["products_requiring_gtd","products_requiring_rnpt","products_requiring_weight","products_requiring_change_country"];
  if(otherRequirements.some(k=>Array.isArray(posting.requirements?.[k])&&posting.requirements[k].length>0))return no("Есть дополнительные требования Ozon; оформите обычным способом.",true);
  const warehouseId=numericId(posting?.delivery_method?.warehouse_id);
  if(!warehouseId||!Number.isSafeInteger(Number(warehouseId)))return no("Ozon не подтвердил склад отправления.");
  if(settings?.processing_postings?.fbs_auto_ship!=="ENABLED")return no("Ozon не подтвердил включённую быструю сборку.",settings?.processing_postings?.fbs_auto_ship==="DISABLED");
  return {eligible:true,requiresMark:true,postingNumber:number,sku,offerId:String(product?.offer_id??""),name:String(product?.name??""),quantity:1,warehouseId:Number(warehouseId),autoSplit:settings.processing_postings.fbs_auto_split==="ENABLED",
    // Eligible to TRY the binding; shipment without label is NOT yet confirmed.
    noLabelConfirmed:false,reason:"Можно проверить привязку КИЗ. Без этикетки — только после подтверждения Ozon."};
}

export function normalizeMarkedScan(raw){
  if(typeof raw!=="string"||raw.length<20||raw.length>1024)return null;
  // Preserve case, punctuation and GS (ASCII 29). Strip only scanner framing CR/LF.
  const code=raw.replace(/[\r\n]+$/g,"");
  if(!code||/[\x00-\x1c\x1e-\x1f\x7f]/.test(code))return null;
  // Require GS1 DataMatrix GTIN (AI 01) and serial (AI 21). Never synthesize missing data.
  const withoutPrefix=code.startsWith("]d2")?code.slice(3):code;
  if(!/^01\d{14}21[!-~\x1d]+$/.test(withoutPrefix))return null;
  return withoutPrefix;
}

export function validPostingNumber(value){return postingNumber(value)!==null;}

const normalizedComparison=(v)=>normalizeMarkedScan(v)?.replace(/\x1d/g,"")??null;

export function classifyScanResult(raw, expected, code){
  const result=raw?.result??raw;
  const status=typeof result?.status==="string"?result.status:"UNSPECIFIED";
  const p=result?.posting, product=p?.product, exemplar=product?.exemplar;
  const mark=normalizedComparison(code);
  const expectedMark=Array.isArray(exemplar?.marks)&&exemplar.marks.some(m=>m?.mark_type==="mandatory_mark"&&normalizedComparison(m.mark)===mark&&mark!==null);
  // ALREADY_BOUND is the only status the official API describes as confirmed.
  const errors=result?.error_codes===undefined?[]:Array.isArray(result.error_codes)&&result.error_codes.every(x=>typeof x==="string")?result.error_codes.filter(Boolean):null;
  const matches=p?.posting_number===expected.postingNumber&&numericId(product?.sku)===expected.sku&&numericId(exemplar?.exemplar_id)!==null&&expectedMark;
  const exactTarget=p?.posting_number===expected.postingNumber&&numericId(product?.sku)===expected.sku&&numericId(exemplar?.exemplar_id)!==null;
  const taskRequiredConfirmed=status==="MARK_REQUIRED"&&exactTarget;
  const confirmed=status==="ALREADY_BOUND"&&errors!==null&&errors.length===0&&matches;
  if(confirmed)return {eligible:true,noLabelConfirmed:true,postingNumber:expected.postingNumber,sku:expected.sku,warehouseId:expected.warehouseId,status,reason:"КИЗ подтверждён Ozon. Транспортная этикетка не нужна, если КИЗ читается на товаре/упаковке."};
  const statusMessages={
    PROCESSING:"Ozon ещё проверяет привязку. Не отгружайте без этикетки до подтверждения.",
    BARCODE_REQUIRED:"Ozon не смог сопоставить КИЗ. Проверьте отправление и код.",
    MARK_REQUIRED:"Ozon требует код маркировки. Повторно считайте КИЗ.",
    MARK_OPTIONAL:"Ozon считает код необязательным. Обычная отгрузка с этикеткой.",
    MARK_INVALID:"Ozon отклонил код маркировки.",
    MARK_NOT_REQUIRED:"Для товара не требуется маркировка. Обычная отгрузка с этикеткой.",
    POSTING_NOT_FOUND:"Отправление не найдено в Ozon.",
    POSTING_INVALID:"Отправление не подходит для привязки КИЗ.",
    ALREADY_BOUND:"Получен ответ о привязке, но данные отправления, SKU, КИЗ или ошибок не совпали. Сверьте в Ozon; без этикетки не отгружайте."
  };
  return {eligible:expected.eligible===true,noLabelConfirmed:false,postingNumber:expected.postingNumber,sku:expected.sku,warehouseId:expected.warehouseId,status,taskRequiredConfirmed,
    errorCodes:(errors??[]).map(x=>x.replace(/[^A-Z0-9_.-]/gi,"").slice(0,80)).filter(Boolean),reason:statusMessages[status]??"Ozon не подтвердил привязку. Без этикетки не отгружайте."};
}

export async function readMarkedContext(ozon, number){
  if(!validPostingNumber(number))throw Error("Некорректный номер отправления.");
  // These endpoints only read. Settings are never changed here.
  const [raw, settingsRaw]=await Promise.all([
    ozon("/v3/posting/fbs/get",{posting_number:number}),
    ozon("/v1/posting/fbs/settings/get",{})
  ]);
  const posting=raw?.result??raw;
  if(posting?.posting_number!==number)return {eligible:false,postingNumber:number,reason:"Ozon вернул другое или отсутствующее отправление."};
  return classifyMarkedMono(posting,settingsRaw?.result??settingsRaw);
}

export async function scanMarkedPosting(ozon, number, code, confirmed, checkChz){
  if(confirmed!==true)throw Error("Подтвердите отправку КИЗ в Ozon.");
  const value=normalizeMarkedScan(code);
  if(!value)throw Error("Нужен полный отсканированный КИЗ (Data Matrix).");
  const context=await readMarkedContext(ozon,number);
  if(!context.eligible)return context;
  if(typeof checkChz!=="function")throw Error("Нет проверки Честного ЗНАКА.");
  const chz=await checkChz(context,value);
  if(chz?.status!=="INTRODUCED")return {...context,noLabelConfirmed:false,status:"CHZ_REQUIRED",chzStatus:chz?.status??"UNKNOWN",reason:"Перед привязкой в Ozon нужно подтвердить ввод КИЗ в оборот в Честном ЗНАКЕ."};
  // Exactly one code, one explicitly selected posting, warehouse from fresh Ozon data.
  // Never retry automatically, even after a timeout.
  const raw=await ozon("/v1/fbs/posting/product/exemplar/scan",{codes:[value],posting_number:context.postingNumber,warehouse_id:context.warehouseId});
  return classifyScanResult(raw,context,value);
}

export async function unbindMarkedPosting(ozon, number, confirmed){
  if(confirmed!==true)throw Error("Подтвердите отвязку КИЗ в Ozon.");
  const context=await readMarkedContext(ozon,number);
  if(!context.eligible)return context;
  const raw=await ozon("/v1/fbs/posting/product/exemplar/unbind",{posting_number:context.postingNumber});
  if(raw!==null)throw Error("Ozon не подтвердил отвязку пустым ответом.");
  return {eligible:true,postingNumber:context.postingNumber,sku:context.sku,warehouseId:context.warehouseId,noLabelConfirmed:false,status:"UNBOUND",reason:"Ozon принял отвязку. Перед отгрузкой снова привяжите КИЗ или оформите обычную этикетку."};
}

export function sameRawMark(a,b){const x=normalizedComparison(a),y=normalizedComparison(b);return x!==null&&x===y;}
