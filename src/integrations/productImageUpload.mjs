// Preserve existing UUID-shaped URLs accepted by deployed seller endpoints.
// One immutable name per byte identity and existing path namespace. Never overwrite.
export async function imageIdentity(file, prefix="ozon/") {
  if (!["ozon/","ozon/sal-005/"].includes(prefix)
    || !["image/jpeg","image/png"].includes(file?.type)
    || !file.size || file.size>5*1024*1024) throw Error("Нужен JPEG или PNG до 5 МБ.");
  const bytes=new Uint8Array(await file.arrayBuffer());
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)), b=>b.toString(16).padStart(2,"0")).join("");
  const h=hash.slice(0,32).split("");
  h[12]="5";h[16]=(8|(parseInt(h[16],16)&3)).toString(16);
  const s=h.join(""),uuid=[s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join("-");
  return {path:prefix+uuid+(file.type==="image/png"?".png":".jpg"),bytes};
}
function isConflict(error) {
  // Storage SDK's duplicate response has status 409; do not reinterpret auth/network errors.
  const code=String(error?.statusCode??"");
  const status=String(error?.status??"");
  return code==="409"||status==="409"||(status==="400"&&
    (["Duplicate","ResourceAlreadyExists"].includes(code)||/^(?:The resource already exists|Asset Already Exists|Object already exists)\.?$/i.test(error?.message??"")));
}
export async function uploadProductImage(bucket,file,prefix="ozon/") {
  const {path,bytes}=await imageIdentity(file,prefix);
  if(prefix==="ozon/sal-005/"&&file.type!=="image/png") throw Error("Нужна обложка PNG.");
  const {error}=await bucket.upload(path,file,{contentType:file.type,cacheControl:"3600",upsert:false});
  if(error){
    if(!isConflict(error))throw Error(error.message||"Не удалось загрузить фото.");
    // Verify exact bytes and MIME once on reuse, not only the 122-bit filename.
    const {data:prior,error:readError}=await bucket.download(path);
    if(readError||!prior||prior.type!==file.type||prior.size!==file.size)
      throw Error("Не удалось подтвердить совпадение уже загруженного фото.");
    const existing=new Uint8Array(await prior.arrayBuffer());
    if(existing.length!==bytes.length||existing.some((b,i)=>b!==bytes[i]))
      throw Error("Имя фото занято другим файлом; существующий файл не изменён.");
  }
  const url=bucket.getPublicUrl(path)?.data?.publicUrl;
  if(typeof url!=="string"||!url)throw Error("Не удалось получить адрес фото.");
  return url;
}
