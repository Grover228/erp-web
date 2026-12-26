/** Supabase network failures may carry Error or arbitrary context rather than Response. */
export async function edoInvokeErrorDetails(error){
 const ctx=error?.context;
 let info=null;
 try{if(typeof ctx?.json==="function")info=await ctx.json()}catch{/* preserve the transport error */}
 if(ctx?.status===404)return {message:"Серверный модуль ЭДО Лайт не найден (HTTP 404).",readRetryAllowed:false};
 if(typeof info?.error==="string"&&info.error.trim()){
  const stage=info.archiveStage, http=info.archiveHttp;
  const labels={initial_archive:"первичная сверка истории",initial_identity:"идентификатор или состояние",receipt_before:"квитанции до загрузки",zip_transport:"загрузка архива",zip_http:"загрузка архива",zip_content:"содержимое архива",receipt_after:"квитанции после загрузки",final_archive:"повторная сверка истории",final_integrity:"неизменность статуса или квитанций",source_content:"проверка исходного XML/ЭП"};
  const label=Object.hasOwn(labels,stage)?labels[stage]:null;
  const code=Number.isInteger(http)&&http>=400&&http<=599?http:null;
  return {message:info.error+(label?" ("+label+(code?", HTTP "+code:"")+")":""),readRetryAllowed:ctx?.status===422&&info.readRetryAllowed===true&&stage==="initial_archive"&&[429,502,503,504].includes(code)};
 }
 if(ctx?.status===401)return {message:"Войдите в ERP.",readRetryAllowed:false};
 if(ctx?.status===403)return {message:"ЭДО Лайт доступен только администратору.",readRetryAllowed:false};
 if(error?.name==="FunctionsFetchError")return {message:"Не удалось связаться с серверным модулем ЭДО Лайт. Обновите позже.",readRetryAllowed:false};
 if(error?.name==="FunctionsRelayError")return {message:"Серверный модуль ЭДО Лайт недоступен. Обновите позже.",readRetryAllowed:false};
 return {message:typeof error?.message==="string"&&error.message.trim()?error.message:"ЭДО Лайт недоступен",readRetryAllowed:false};
}

export async function edoInvokeErrorMessage(error){return (await edoInvokeErrorDetails(error)).message}
