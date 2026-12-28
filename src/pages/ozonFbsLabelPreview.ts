import { supabase } from "../supabase";
import {recordPreparedFbs} from "./printShadowPreview.mjs";

const articlePreferenceKey="erp-fbs-transport-article";
export function readFbsArticlePreference():boolean {
  try{return window.localStorage.getItem(articlePreferenceKey)!=="off";}catch{return true;}
}
export function saveFbsArticlePreference(value:boolean):void {
  try{window.localStorage.setItem(articlePreferenceKey,value?"on":"off");}catch{/* Preference is still used for this print. */}
}
export async function openFbsLabelPreview(numbers: string[],includeArticle=readFbsArticlePreference(),transportOnly=false): Promise<string> {
  if (numbers.length < 1 || numbers.length > 100 || new Set(numbers).size !== numbers.length) {
    throw new Error("Выберите от 1 до 100 разных отправлений.");
  }
  const popup = window.open("", "_blank", "width=900,height=700");
  if (!popup) throw new Error("Разрешите открытие окна предпросмотра.");
  popup.document.body.textContent = "Подготовка этикеток…";
  try {
    // Optional runtime-only accounting metadata. Never delays the existing PDF request.
    const previewOwner = Promise.resolve().then(()=>supabase.auth.getSession()).then(r=>r.data.session?.user.id??null).catch(()=>null);
    const { data, error } = await supabase.functions.invoke("ozon-fbs-orders", {
      body: { action: "print_labels", postingNumbers: numbers, includeArticle, ...(transportOnly?{transportOnly:true}:{}) },
    });
    if (error) {
      const detail = await (error as { context?: Response }).context?.json().catch(() => null);
      throw new Error(String(detail?.error || error.message));
    }
    if (data?.error || typeof data?.pdfBase64 !== "string") throw new Error(String(data?.error || "Не получен PDF."));
    putFbsPdfInPreview(popup,data.pdfBase64);
    void previewOwner.then(owner=>{if(owner)recordPreparedFbs(owner,{productCount:data.productCount,shipmentCount:data.shipmentCount,annotatedCount:data.annotatedCount});}).catch(()=>{});
    const missing = Number(data.missingLabelCodes || 0);
    const own = Number(data.shippingOnlyCount || 0);
    const ownNotice = own > 0 ? ` Салфетки: ${own} шт., товарные штрихкоды пропущены.` : "";
    const warning = missing > 0 ? ` Ozon не передал короткий номер: ${missing} из ${data.shipmentCount}. На этих этикетках сверяйте полный номер отправления.` : "";
    const annotated = Number(data.annotatedCount || 0);
    const footerNotice = includeArticle
      ? data.articleFooterRequested===true
        ? ` Артикул добавлен: ${annotated} из ${data.shipmentCount}. Остальные ярлыки — оригинальные.`
        : " Допечатка не доступна; транспортные ярлыки оригинальные."
      : " Транспортные ярлыки оригинальные.";
    if(transportOnly)return `Подготовлено: ${data.shipmentCount} транспортных ярлыков Ozon. Печатайте в масштабе 100%.${footerNotice}`;
    return `Подготовлено: ${data.productCount} товарных этикеток и ${data.shipmentCount} QR Ozon. Печатайте в масштабе 100%.${ownNotice}${warning}${footerNotice}`;
  } catch (cause) {
    if (!popup.closed) popup.close();
    throw cause;
  }
}

export function putFbsPdfInPreview(popup:Window,base64:string){
 const bytes=Uint8Array.from(atob(base64),ch=>ch.charCodeAt(0));
 if(bytes.length<5||String.fromCharCode(...bytes.slice(0,5))!=='%PDF-')throw new Error("Некорректный PDF.");
 const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));
 if(popup.closed){URL.revokeObjectURL(url);throw new Error("Окно предпросмотра закрыто.")}
 popup.location.replace(url);
 const cleanup=window.setInterval(()=>{if(popup.closed){window.clearInterval(cleanup);URL.revokeObjectURL(url);}},2000);
}
export async function openYandexLabelPreview(orderId:string):Promise<string>{
 if(!/^\d{1,15}$/.test(orderId))throw Error("Неверный номер заказа.");
 const popup=window.open("","_blank","width=900,height=700");if(!popup)throw Error("Разрешите открытие окна предпросмотра.");
 popup.document.body.textContent="Подготовка ярлыка Яндекс Маркета…";
 try{
  const {data,error}=await supabase.functions.invoke("yandex-market-readonly",{body:{action:"label_preview",orderId}});
  if(error||data?.ok!==true||data?.orderId!==orderId||data?.format!=="58x40"||!Number.isSafeInteger(data.pageCount)||data.pageCount<1||data.pageCount>50||typeof data.pdfBase64!=="string")throw Error("Яндекс не вернул готовый транспортный ярлык. Проверьте упаковку в заказе.");
  putFbsPdfInPreview(popup,data.pdfBase64);
  const owner=await supabase.auth.getSession().then(r=>r.data.session?.user.id??null).catch(()=>null);
  if(owner)recordPreparedFbs(owner,{productCount:0,shipmentCount:data.pageCount,annotatedCount:0,channel:"yandex"});
  return `Яндекс: подготовлено транспортных ярлыков ${data.pageCount}. Масштаб 100%.`;
 }catch(e){if(!popup.closed)popup.close();throw e}
}
