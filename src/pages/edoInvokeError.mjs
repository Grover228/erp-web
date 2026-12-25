/** Supabase network failures may carry Error or arbitrary context rather than Response. */
export async function edoInvokeErrorMessage(error){
 const ctx=error?.context;
 let info=null;
 try{if(typeof ctx?.json==="function")info=await ctx.json()}catch{/* preserve the transport error */}
 if(ctx?.status===404)return "Серверный модуль ЭДО Лайт не найден (HTTP 404).";
 if(typeof info?.error==="string"&&info.error.trim())return info.error;
 if(ctx?.status===401)return "Войдите в ERP.";
 if(ctx?.status===403)return "ЭДО Лайт доступен только администратору.";
 if(error?.name==="FunctionsFetchError")return "Не удалось связаться с серверным модулем ЭДО Лайт. Обновите позже.";
 if(error?.name==="FunctionsRelayError")return "Серверный модуль ЭДО Лайт недоступен. Обновите позже.";
 return typeof error?.message==="string"&&error.message.trim()?error.message:"ЭДО Лайт недоступен";
}
