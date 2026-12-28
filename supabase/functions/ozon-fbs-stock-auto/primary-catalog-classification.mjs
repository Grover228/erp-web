// Current card attribute evidence; this is not a legal classification by itself.
const numericId=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0?String(x):typeof x==='string'&&/^[1-9][0-9]{0,19}$/.test(x)?x:null;
const norm=x=>typeof x==='string'?x.trim().toLowerCase():'';
const single=(a,p)=>{const r=a.filter(p);return r.length===1?r[0]:null};
export const TNVED_NAMES=new Set(['тн вэд коды еаэс','код тн вэд еаэс','тн вэд','код тн вэд']);
export const OKPD_NAMES=new Set(['окпд2','окпд-2','код окпд2','код окпд-2']);
export const MARK_NAMES=new Set(['нужен код маркировки']);
function values(attrs,defs,names){
 const d=single(defs,x=>names.has(norm(x.name)));if(!d||!numericId(d.id))return [];
 const a=single(attrs,x=>numericId(x.id)===numericId(d.id)&&(!x.complex_id||x.complex_id===0));
 if(!a||!Array.isArray(a.values))return [];
 return [...new Set(a.values.map(x=>typeof x.value==='string'?x.value.trim():'').filter(Boolean))];
}
export function exactAttributes({expected,card,attrs,definitions}){
 if(!expected||!card||!attrs||!Array.isArray(definitions)||!Array.isArray(attrs.attributes)||card.offer_id!==expected.article||attrs.offer_id!==expected.article||numericId(card.id)!==numericId(expected.productId)||numericId(attrs.id)!==numericId(expected.productId)||numericId(card.description_category_id)!==numericId(attrs.description_category_id)||numericId(card.type_id)!==numericId(attrs.type_id)||!numericId(attrs.description_category_id)||!numericId(attrs.type_id))return {state:'attribute_identity_unconfirmed'};
 const t=values(attrs.attributes,definitions,TNVED_NAMES),o=values(attrs.attributes,definitions,OKPD_NAMES),mark=values(attrs.attributes,definitions,MARK_NAMES);
 const tnved=t.length===1?t[0].match(/^([0-9]{10})(?:\s|$)/)?.[1]??null:null,okpd=o.length===1&&/^\d{2}(?:\.\d{1,3}){1,5}$/.test(o[0])?o[0]:null;
 const local=String(expected.localTnved??'').match(/^([0-9]{10})(?:\s|$)/)?.[1]??null;
 const marking=mark.length===1&&['true','false'].includes(mark[0])?mark[0]==='true':null;
 if(local&&tnved&&tnved!==local)return {state:'tnved_mismatch',localTnved:local,remoteTnved:tnved,okpd,marketplaceMarking:marking};
 return {state:tnved&&marking!==null?'marketplace_metadata_confirmed':'marketplace_metadata_incomplete',localTnved:local,remoteTnved:tnved,okpd,marketplaceMarking:marking};
}
export async function readExactAttributes(call,expectedRows,cards){
 if(!Array.isArray(expectedRows)||expectedRows.length>30||new Set(expectedRows.map(x=>x.article)).size!==expectedRows.length)throw Error('attribute_scope');
 if(!expectedRows.length)return [];
 const offers=expectedRows.map(x=>x.article),res=await call('/v4/product/info/attributes',{filter:{offer_id:offers,visibility:'ALL'},limit:100,last_id:''});
 if(!Array.isArray(res?.result)||res.result.length>offers.length||res.result.some(x=>!offers.includes(x.offer_id))||new Set(res.result.map(x=>x.offer_id)).size!==res.result.length||res.last_id&&res.result.length===100)throw Error('attribute_response_invalid');
 const cache=new Map(),out=[];
 for(const expected of expectedRows){
  const card=single(cards,x=>x.offer_id===expected.article),attrs=single(res.result,x=>x.offer_id===expected.article);
  if(!card||!attrs||!numericId(attrs.description_category_id)||!numericId(attrs.type_id)||numericId(attrs.description_category_id)!==numericId(card.description_category_id)||numericId(attrs.type_id)!==numericId(card.type_id)||numericId(attrs.id)!==numericId(expected.productId)||numericId(card.id)!==numericId(expected.productId)){out.push({article:expected.article,state:'attribute_identity_unconfirmed'});continue;}
  const key=attrs.description_category_id+':'+attrs.type_id;
  if(!cache.has(key)){if(cache.size>=12)throw Error('attribute_category_limit');const r=await call('/v1/description-category/attribute',{description_category_id:attrs.description_category_id,type_id:attrs.type_id,language:'DEFAULT'});if(!Array.isArray(r?.result)||r.result.length>1500)throw Error('attribute_defs_invalid');cache.set(key,r.result);}
  out.push({article:expected.article,...exactAttributes({expected,card,attrs,definitions:cache.get(key)})});
 }
 return out;
}
// Only current classification evidence can authorize an unmarked group. Marketplace false alone is not law.
export function legalGroupProof(attr,rules,now=Date.now()){
 if(attr?.marketplaceMarking===true)return {classification:'marked',reason:'marketplace_requires_marking'};
 if(attr?.state!=='marketplace_metadata_confirmed'||attr.marketplaceMarking!==false||!attr.localTnved||attr.localTnved!==attr.remoteTnved)return {classification:'unknown',reason:'metadata_unconfirmed'};
 const rule=single(rules,x=>x.tnved===attr.localTnved&&x.enabled===true&&x.classification==='unmarked'&&/^[a-f0-9]{64}$/.test(x.sourceSha256??'')&&Date.parse(x.validUntil)>now&&((x.scope==='tnved_and_okpd'&&x.okpd===attr.okpd&&!!attr.okpd)||(x.scope==='tnved_exact_legal_coverage'&&x.explicitAllRelevantGroupsReviewed===true)));
 return rule?{classification:'unmarked',reason:'official_group_rule',proofSha256:rule.sourceSha256}:{classification:'unknown',reason:'current_official_group_rule_missing'};
}
