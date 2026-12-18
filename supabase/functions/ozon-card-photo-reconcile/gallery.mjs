const allowed=/^https:\/\/(?:[a-z0-9-]+\.)*(?:ozon\.ru|ozone\.ru|ozonusercontent\.com|ozoncdn\.com)(?::443)?\/[^\s\\]*$/i;
export function gallery(item) {
 const cover=typeof item?.primary_image==="string"?[item.primary_image]:item?.primary_image;
 const images=item?.images;
 if (!Array.isArray(cover)||!Array.isArray(images)||!images.length) throw Error("Ozon не вернул полную галерею");
 const urls=[...cover,...images];
 if(urls.some(v=>typeof v!=="string"||!allowed.test(v))) throw Error("Неизвестный формат ссылки на фото");
 return [...new Set(urls)];
}
export function sameGallery(a,b) {
 return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
}
