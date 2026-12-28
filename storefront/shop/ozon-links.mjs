// Verified official Ozon Seller catalog report, 2026-12-28 08:12 UTC; public SKU only. No claim of live stock.
export const COLLECTION="https://www.ozon.ru/highlight/podborka-tovarov-5301619/";
export const ACTIVE_CARDS=Object.freeze({
  "bini-black-50": "2701987787",
  "bini-black-52": "2701986302",
  "bini-black-54": "2686526088",
  "bini-grey-50": "2859869365",
  "bini-grey-52": "2859867725",
  "bini-pink-42-44": "3575437800",
  "sal-001": "6693390039",
  "sal-005": "6735909597",
  "платье_голубое_104-110": "3691510336",
  "платье_голубое_122-134": "3691512885",
  "платье_голубое_80-86": "3691511106",
  "платье_розовое_122-134": "3691524043",
  "платье_розовое_80-86": "3691510841",
  "шорты_мужские_48": "4920013087",
  "шорты_мужские_50": "4774266351"
});
export function destination(article){const sku=Object.hasOwn(ACTIVE_CARDS,article)?ACTIVE_CARDS[article]:null;return sku?{url:"https://www.ozon.ru/product/"+sku+"/",exact:true}:{url:COLLECTION,exact:false};}
