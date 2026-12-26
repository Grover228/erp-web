const article=v=>String(v??'').trim();
function quantities(products,key){
 if(!Array.isArray(products)||!products.length)return null;
 const map=new Map();
 for(const p of products){const a=article(p?.[key]),q=Number(p?.quantity);if(!a||!Number.isSafeInteger(q)||q<=0)return null;map.set(a,(map.get(a)||0)+q);}
 return JSON.stringify([...map].sort((a,b)=>a[0].localeCompare(b[0])));
}
export function verifiedFbsLabelLookup(rows,labels){
 const result={},counts=new Map();
 for(const row of rows){if(row.status!=='awaiting_deliver')continue;const values=labels.filter(x=>x?.postingNumber===row.postingNumber);if(values.length!==1)continue;const v=values[0];
  if(v.status!=='current'||!Array.isArray(v.products)||v.products.some(i=>!/^\d+$/.test(String(i.sku))))continue;
  const remote=quantities(v.products,'article'),local=quantities(row.products,'offerId');
  if(!remote||!local||remote!==local){result[row.postingNumber]={status:'changed',labelCode:null,collision:false};continue;}
  const labelCode=typeof v.labelCode==='string'&&/^\d{4}$/.test(v.labelCode)?v.labelCode:null;
  result[row.postingNumber]={status:'current',labelCode,collision:false,products:v.products};if(labelCode)counts.set(labelCode,(counts.get(labelCode)||0)+1);
 }
 for(const item of Object.values(result))if(item.labelCode)item.collision=counts.get(item.labelCode)>1;
 return result;
}
export function fbsPackDescription(offerId,name,quantity){
 const id=article(offerId),lower=id.toLowerCase();
 if(lower==='sal-001'||lower==='sal-005')return `${id.toUpperCase()} · ${lower==='sal-001'?'3':'5'} ШТ. В НАБОРЕ × ${quantity} наб.`;
 return `${id||name}${id&&name&&id!==name?` · ${name}`:""} × ${quantity}`;
}
