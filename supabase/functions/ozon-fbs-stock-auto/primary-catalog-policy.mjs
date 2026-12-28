// Shared PRIMARY eligibility, not a per-SKU allowlist. Never infer a missing identity or legal status.
const id=x=>typeof x==="number"&&Number.isSafeInteger(x)&&x>0?String(x):typeof x==="string"&&/^[1-9]\d{0,19}$/.test(x)?x:null;
export const articleKey=x=>typeof x==="string"?x.trim().toLowerCase():"";
const exact=(rows,p)=>{const a=rows.filter(p);return a.length===1?a[0]:null};
const n=x=>x!==null&&x!==undefined&&/^(?:0|[1-9]\d*)(?:\.0+)?$/.test(String(x))&&Number.isSafeInteger(Number(x))?Number(x):null;
export const tnved=x=>String(x??"").match(/^([0-9]{10})(?:\s|$)/)?.[1]??null;
const fresh=(x,now,age=30000)=>Number.isFinite(Date.parse(x))&&Date.parse(x)<=now&&now-Date.parse(x)<=age;
export function canonicalLocal(products,items){
 const own=products.filter(x=>x.is_active===true).map(x=>({...x,kind:"product"}));
 const resale=items.filter(x=>x.is_active===true&&x.item_type==="resale_product").filter(x=>{
  // Source-table text alone is not proof of a duplicate; retain migrated records whose source is gone/inactive.
  return !(x.source_table==="products"&&own.some(p=>p.id===x.source_id&&p.article===x.article&&p.item_id===x.id));
 }).map(x=>({...x,kind:"resale_product"}));
 return [...own,...resale];
}
export function reconcileIdentity({local,locals,mappings,ozonProducts,cards}){
 const key=articleKey(local.article);
 if(!key||locals.filter(x=>articleKey(x.article)===key).length!==1)return {state:"local_collision"};
 const op=exact(ozonProducts,x=>articleKey(x.offer_id)===key);
 if(!op||!id(op.ozon_product_id)||op.product_id!=null&&(local.kind!=="product"||op.product_id!==local.id))return {state:"ozon_product_link_missing"};
 const card=exact(cards,x=>id(x.id)===id(op.ozon_product_id)&&x.offer_id===op.offer_id);
 if(!card||!id(card.sku)||articleKey(card.offer_id)!==key||cards.filter(x=>articleKey(x.offer_id)===key||id(x.sku)===id(card.sku)).length!==1)return {state:"official_card_missing_or_collision"};
 const related=mappings.filter(x=>articleKey(x.article)===key||id(x.sku)===id(card.sku));
 if(related.length>1||related.length===1&&(id(related[0].sku)!==id(card.sku)||articleKey(related[0].article)!==key))return {state:"sku_collision"};
 const link=related[0]??null;
 return {state:link?.article===card.offer_id?"exact":link?"case_repair":"missing_sku_repair",localArticle:local.article,externalArticle:card.offer_id,sku:id(card.sku),productId:id(card.id),previousArticle:link?.article??null,localId:local.id,kind:local.kind,card};
}
export function cardReady(card,identity){
 if(!card||card.offer_id!==identity.externalArticle||id(card.id)!==identity.productId||id(card.sku)!==identity.sku||card.is_archived!==false||card.is_autoarchived!==false)return "archived_or_unconfirmed";
 const s=card.statuses;
 if(!s||s.status!=="price_sent"||s.is_created!==true||s.moderate_status!=="approved"||s.validation_status!=="success"||s.status_failed!==""||card.visibility_details?.has_price!==true||!Array.isArray(card.errors)||card.errors.length)return "card_blocked";
 const source=exact(card.sources??[],x=>id(x.sku)===identity.sku&&x.source==="sds"&&x.shipment_type==="SHIPMENT_TYPE_GENERAL");
 const availability=exact(card.availabilities??[],x=>id(x.sku)===identity.sku&&x.source==="sds");
 return source&&availability?.availability==="AVAILABLE"&&Array.isArray(availability.reasons)&&!availability.reasons.length?"eligible_card":"fbs_channel_unconfirmed";
}
export function stockEvidence(local,stocks){
 const r=stocks.filter(x=>x.item_type===local.kind&&(local.kind==="product"?x.product_id:x.item_id)===local.id);
 if(!r.length)return {state:"no_ledger",free:0,reserved:0}; // no positive amount may be inferred
 if(r.length!==1)return {state:"stock_ambiguous",free:null};
 const x=r[0],free=n(x.quantity_available),reserved=n(x.quantity_reserved),hand=n(x.quantity_on_hand);
 return free!==null&&reserved!==null&&hand!==null&&free+reserved===hand?{state:free?"positive":"zero",free,reserved}:{state:"stock_invalid",free:null};
}
const animalApparel=name=>typeof name==="string"&&/(?:костюм|одежд|попон|комбинезон|куртк|жилет|свитер|плащ|дождевик)[^\n]{0,100}(?:собак|кошек|животн|питомц)/iu.test(name);
export function groupProof({local,card,attr,rules,now=Date.now()}){
 const code=tnved(local.tnved);
 if(attr?.marketplaceMarking===true||local.marking===true||code&&["6104","6203","6505"].includes(code.slice(0,4)))return {state:"marked_pack_required"};
 if(!code||attr?.state!=="marketplace_metadata_confirmed"||attr.marketplaceMarking!==false||attr.remoteTnved!==code)return {state:"category_unconfirmed"};
 const group=rules.filter(r=>r.enabled===true&&r.tnved===code&&r.classification==="unmarked"&&typeof r.source_url==="string"&&/^https:\/\//.test(r.source_url)&&/^[0-9a-f]{64}$/.test(r.source_sha256??"")&&Date.parse(r.valid_until)>now&&Date.parse(r.reviewed_at)<=now&&(
  r.scope==="tnved_and_okpd"&&typeof attr.okpd==="string"&&attr.okpd===r.okpd||
  r.scope==="tnved_exact_legal_coverage"&&r.all_groups_reviewed===true
 )&&(r.subject!=="animal_apparel"||animalApparel(local.name)&&animalApparel(card?.name)));
 return group.length===1?{state:"unmarked_approved",rule:group[0]}:{state:"legal_group_unconfirmed"};
}
// A warehouse-absent article is NOT a warehouse stock row. Zero proof is a separate object from official aggregate evidence.
export function absentWarehouseZero(remote,aggregate,identity,now=Date.now()){
 if(remote?.complete!==true||String(remote.warehouse?.id)!=="1020005000144499"||remote.warehouse?.isRfbs!==false||!fresh(remote.fetchedAt,now)||!Array.isArray(remote.stocks)||remote.stocks.some(x=>articleKey(x.article)===articleKey(identity.externalArticle)||id(x.sku)===identity.sku))return null;
 if(aggregate?.complete!==true||!fresh(aggregate.fetchedAt,now)||!Array.isArray(aggregate.rows))return null;
 const row=exact(aggregate.rows,x=>x.offer_id===identity.externalArticle&&id(x.product_id)===identity.productId);
 const fbs=exact(row?.stocks??[],x=>String(x.type).toLowerCase()==="fbs"&&id(x.sku)===identity.sku&&(!x.shipment_type||x.shipment_type==="SHIPMENT_TYPE_GENERAL"));
 if(!fbs||row.stocks.filter(x=>String(x.type).toLowerCase()==="fbs").length!==1||n(fbs.present)!==0||n(fbs.reserved)!==0)return null;
 return {source:"aggregate_zero_warehouse_absent",article:identity.externalArticle,sku:identity.sku,productId:identity.productId,warehouseId:String(remote.warehouse.id),warehouseFetchedAt:remote.fetchedAt,aggregateFetchedAt:aggregate.fetchedAt,present:0,reserved:0,free:0};
}
export function assessCatalogRow({local,identity,stock,group,remote,aggregate,targeted,excluded,paused,shared,now=Date.now()}){
 if(excluded||paused)return {reason:"explicit_exclusion",target:null};
 if(!["exact","case_repair","missing_sku_repair"].includes(identity.state))return {reason:identity.state,target:null};
 if(cardReady(identity.card,identity)!=="eligible_card")return {reason:cardReady(identity.card,identity),target:null};
 if(shared?.enabled)return {reason:"existing_exchange",target:null};
 if(identity.state!=="exact")return {reason:"verified_link_repair",target:null};
 if(stock.free===null)return {reason:stock.state,target:null};
 if(group.state!=="unmarked_approved")return {reason:group.state,target:null};
 const wr=exact(remote?.stocks??[],x=>x.article===identity.externalArticle&&id(x.sku)===identity.sku);
 const zero=remote?.complete===true&&fresh(remote.fetchedAt,now)&&wr&&n(wr.present)===0&&n(wr.reserved)===0&&n(wr.free)===0;
 const absent=absentWarehouseZero(remote,aggregate,identity,now)??targetedEmptyWarehouseZero(remote,aggregate,targeted,identity,now);
 if(!zero&&!absent)return {reason:"remote_baseline_unconfirmed",target:null};
 return {reason:stock.free===0?"eligible_future_zero":"eligible_now",target:stock.free,proof:absent??{source:"warehouse_exact_zero"}};
}

// Positive free stock wins three out of four scheduled cycles; rotate both tiers independently.
export function prioritizeCatalogCandidates(rows,now=Date.now(),limit=20){
 const cycle=Math.floor(now/600000),rotate=(list,offset)=>list.length?[...list.slice(offset%list.length),...list.slice(0,offset%list.length)]:[];
 const positive=rows.filter(x=>x.stock.free>0),zero=rows.filter(x=>x.stock.free===0);
 const p=rotate(positive,cycle-Math.floor(cycle/4)),z=rotate(zero,Math.floor(cycle/4));
 return (cycle%4===0?[...z,...p]:[...p,...z]).slice(0,limit);
}

// A second official read, only for exact catalog products with a complete empty SKU-specific FBS response.
// Neither an aggregate missing a scheme nor an absent warehouse row alone can authorize initial zero.
export function targetedEvidenceNeeded(remote,aggregate,identity,now=Date.now()){
 if(remote?.complete!==true||String(remote.warehouse?.id)!=="1020005000144499"||remote.warehouse?.isRfbs!==false||!fresh(remote.fetchedAt,now)||!Array.isArray(remote.stocks)||remote.stocks.some(x=>articleKey(x.article)===articleKey(identity.externalArticle)||id(x.sku)===identity.sku))return null;
 if(aggregate?.complete!==true||!fresh(aggregate.fetchedAt,now)||!Array.isArray(aggregate.rows))return null;
 const row=exact(aggregate.rows,x=>x.offer_id===identity.externalArticle&&id(x.product_id)===identity.productId);
 if(!row||!Array.isArray(row.stocks)||row.stocks.some(x=>String(x.type).toLowerCase()==="fbs"))return false;
 return true;
}
export function targetedEmptyWarehouseZero(remote,aggregate,targeted,identity,now=Date.now()){
 if(!targetedEvidenceNeeded(remote,aggregate,identity,now))return null;
 if(targeted?.complete!==true||targeted.state!=="explicit_empty_complete"||targeted.article!==identity.externalArticle||targeted.sku!==identity.sku||targeted.productId!==identity.productId||!fresh(targeted.fetchedAt,now)||!Array.isArray(targeted.rows)||targeted.rows.length!==0)return null;
 return {source:"targeted_complete_empty_warehouse_absent",article:identity.externalArticle,sku:identity.sku,productId:identity.productId,warehouseId:String(remote.warehouse.id),warehouseFetchedAt:remote.fetchedAt,aggregateFetchedAt:aggregate.fetchedAt,targetedFetchedAt:targeted.fetchedAt,aggregateState:"exact_product_no_fbs_row",targetedRows:0,present:0,reserved:0,free:0};
}
