// Persist the exact Ozon offer_id; normalized keys belong only to financial lookups.
// A verified official SKU can have repeated source rows, but not conflicting identities.
export const financeArticleKey = article => article.toLowerCase();
export function financeLookupArticles(articles){
 const result=new Set();
 for(const article of articles){
  if(typeof article!=="string"||!article.trim())continue;
  result.add(article);
  result.add(financeArticleKey(article));
 }
 return [...result];
}
export function createSkuIdentityRegistry(){
 const exact=new Map(), byFinanceKey=new Map();
 const add=(sku,article)=>{
  if(sku===undefined||sku===null)return;
  const id=String(sku);
  if(!/^[1-9]\d*$/.test(id)||typeof sku==="number"&&!Number.isSafeInteger(sku))throw Error("invalid_official_sku");
  const previous=exact.get(id);
  if(previous!==undefined&&previous!==article)throw Error("ambiguous_official_sku_mapping");
  const key=financeArticleKey(article),other=byFinanceKey.get(key);
  if(other!==undefined&&other!==article)throw Error("ambiguous_official_finance_article");
  exact.set(id,article);byFinanceKey.set(key,article);
 };
 return {
  addDetail(detail){
   const article=detail?.offer_id;
   if(typeof article!=="string"||!article.trim())return;
   add(detail?.sku,article);
   for(const source of detail?.sources||[])add(source?.sku,article);
  },
  finish(now=new Date().toISOString()){
   return {
    rows:[...exact].map(([sku,article])=>({sku,article,updated_at:now})),
    finance:new Map([...exact].map(([sku,article])=>[sku,financeArticleKey(article)])),
    articles:financeLookupArticles(exact.values())
   };
  }
 };
}
