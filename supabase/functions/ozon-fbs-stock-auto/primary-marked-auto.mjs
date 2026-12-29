import {readManifestProof,readRows,one} from "../ozon-fbs-hat-pilot-stock/manifest-proof.mjs";
import {primaryEnrollmentDecision} from "../ozon-fbs-hat-pilot-stock/primary-enrollment.mjs";
import {currentGtinReport,exactReportGtin} from "./gtin-report.mjs";
import {absentWarehouseZero} from "./primary-catalog-policy.mjs";
import {readAggregate} from "./primary-catalog-aggregate.mjs";
const id=x=>typeof x==="number"&&Number.isSafeInteger(x)&&x>0?String(x):typeof x==="string"&&/^[1-9][0-9]*$/.test(x)?x:null;
const gtin14=x=>/^\d{13,14}$/.test(String(x??""))?String(x).padStart(14,"0"):null;
const norm=x=>String(x??"").trim().toLowerCase();
const oneAttr=(a,p)=>{const l=a.filter(p);return l.length===1?l[0]:null};
export function markedChannelReason({card,attrs,definitions,article,sku,productId,gtin,tnved,settings,report,seller,now=Date.now()}){
 if(!card||card.offer_id!==article||id(card.id)!==id(productId)||id(card.sku)!==id(sku)||card.is_archived!==false||card.is_autoarchived!==false)return "ozon_card_identity";
 const st=card.statuses;if(!st||st.status!=="price_sent"||st.is_created!==true||st.moderate_status!=="approved"||st.validation_status!=="success"||st.status_failed!==""||card.visibility_details?.has_price!==true||!Array.isArray(card.errors)||card.errors.length)return "ozon_card_inactive";
 const source=oneAttr(Array.isArray(card.sources)?card.sources:[],x=>id(x.sku)===id(sku)&&x.source==="sds"&&x.shipment_type==="SHIPMENT_TYPE_GENERAL"),avail=oneAttr(Array.isArray(card.availabilities)?card.availabilities:[],x=>id(x.sku)===id(sku)&&x.source==="sds");
 if(!source||!avail||avail.availability!=="AVAILABLE"||!Array.isArray(avail.reasons)||avail.reasons.length)return "ozon_fbs_card_unavailable";
 if(settings?.processing_postings?.fbs_auto_ship!=="ENABLED"||settings?.processing_postings?.fbs_auto_split!=="ENABLED")return "ozon_marked_settings";
 if(!attrs||attrs.offer_id!==article||id(attrs.id)!==id(productId)||id(attrs.description_category_id)!==id(card.description_category_id)||id(attrs.type_id)!==id(card.type_id)||!Array.isArray(attrs.attributes)||!Array.isArray(definitions))return "ozon_attribute_identity";
 const values=names=>{const def=oneAttr(definitions,x=>typeof names==="function"?names(norm(x.name)):names.includes(norm(x.name)));if(!def)return [];const a=oneAttr(attrs.attributes,x=>id(x.id)===id(def.id)&&(!x.complex_id||x.complex_id===0));return a&&Array.isArray(a.values)?[...new Set(a.values.map(v=>String(v.value??"").trim()).filter(Boolean))]:[]};
 const tn=values(["тн вэд коды еаэс","код тн вэд еаэс","тн вэд","код тн вэд"]),ms=values(["нужен код маркировки"]);
 const expectedT=String(tnved??"").match(/^([0-9]{10})(?:\s|$)/)?.[1],actualT=tn.length===1?tn[0].match(/^([0-9]{10})(?:\s|$)/)?.[1]:null;
 if(!expectedT||actualT!==expectedT)return "ozon_tnved_mismatch";
 if(ms.length!==1||norm(ms[0])!=="true")return "ozon_mark_required_unconfirmed";
 const gd=definitions.filter(x=>{const n=norm(x.name);return n==="gtin"||n.includes("gtin")||(n.includes("глобаль")&&n.includes("товар"))});
 if(gd.some(d=>!id(d.id))||new Set(gd.map(d=>id(d.id))).size!==gd.length)return "ozon_gtin_attribute_ambiguous";
 const ga=attrs.attributes.filter(a=>gd.some(d=>id(a.id)===id(d.id)));
 if(ga.some(a=>!Array.isArray(a.values)||a.complex_id&&a.complex_id!==0)||new Set(ga.map(a=>id(a.id))).size!==ga.length)return "ozon_gtin_attribute_ambiguous";
 const gs=[...new Set(ga.flatMap(a=>a.values.map(v=>String(v.value??"").trim()).filter(Boolean)))];
 if(gs.length)return gs.every(v=>gtin14(v)!==null)&&gs.some(v=>gtin14(v)===gtin14(gtin))?"confirmed_api":"ozon_gtin_mismatch";
 // Ozon stores GTIN separately in Seller marking management, not the product attribute response.
 // Only missing values may use the recently imported, exact, approved official marking report.
 return exactReportGtin(report,{seller,article,sku,gtin,tnved:expectedT},now)?"confirmed_report":"ozon_gtin_report_missing";
}
export const exactMarkedChannel=e=>markedChannelReason(e).startsWith("confirmed_");
export function exactStockEvidence(remote,article,sku,warehouse){
 if(remote?.complete!==true||remote.warehouse?.id!==warehouse||remote.warehouse?.isRfbs!==false||!Array.isArray(remote.stocks))return null;
 const matches=remote.stocks.filter(r=>r.article===article&&String(r.sku)===sku);
 if(matches.length!==1)return null;const r=matches[0];
 return [r.free,r.present,r.reserved].every(x=>Number.isSafeInteger(x)&&x>=0)&&r.present===r.free+r.reserved?r:null;
}
const reason=e=>typeof e?.message==="string"&&/^[a-z0-9_]{1,64}$/.test(e.message)?e.message:"source_not_confirmed";
export async function processMarkedManifest({server,seller,warehouse,call,readWarehouse,manifest,fetcher=fetch,preview=false,promotionGate}){
 const product=one(await readRows(server.from("products").select("id,article,gtin,is_active").eq("id",manifest.product_id).eq("is_active",true).limit(2)));
 if(product.article==="bini-pink-36-40")throw Error("explicit_exclusion");
 const exclusion=await readRows(server.from("primary_marked_fbs_exclusions").select("article").eq("seller",seller).eq("article",product.article).limit(1));if(exclusion.length)throw Error("explicit_exclusion");
 const mappings=await readRows(server.from("ozon_sku_mappings").select("sku,article").eq("article",product.article).limit(2)),mapping=one(mappings),sku=String(mapping.sku);
 const external=one(await readRows(server.from("ozon_products").select("ozon_product_id,product_id,offer_id").eq("offer_id",product.article).limit(2)));
 if(external.product_id!==product.id||!id(sku)||!id(external.ozon_product_id)||gtin14(product.gtin)!==gtin14(manifest.gtin))throw Error("mapping_unconfirmed");
 const chzMapping=one(await readRows(server.from("chz_product_mappings").select("gtin,tnved,good_mark_flag,good_turn_flag").eq("product_id",product.id).limit(2)));
 if(chzMapping.good_mark_flag!==true||chzMapping.good_turn_flag!==true||gtin14(chzMapping.gtin)!==gtin14(manifest.gtin))throw Error("chz_mapping_unconfirmed");
 const scopeRows=await readRows(server.from("primary_marked_fbs_scope").select("seller,article,sku,product_id,enabled").eq("seller",seller).eq("article",product.article).limit(2));
 const catalog=await readRows(server.from("shared_fbs_catalog").select("enabled,sku,product_id,last_agreed_free").eq("seller",seller).eq("article",product.article).limit(2));
 const scope=scopeRows[0]??null;
 if(scopeRows.length>1||catalog.length>1||scope&&(scope.enabled!==true||scope.sku!==sku||scope.product_id!==product.id||catalog.length!==1||catalog[0].enabled!==true||String(catalog[0].sku)!==sku||catalog[0].product_id!==product.id)||!scope&&catalog.length&&(catalog[0].enabled!==true||String(catalog[0].sku)!==sku||catalog[0].product_id!==product.id||catalog[0].last_agreed_free!==0))throw Error("legacy_or_paused_catalog");
 const primary=one(await readRows(server.from("warehouses").select("id").eq("code","PRIMARY").eq("is_active",true).limit(2)));
 const balance=one(await readRows(server.from("stock_available_by_warehouse").select("quantity_available,quantity_reserved,quantity_on_hand").eq("warehouse_id",primary.id).eq("item_type","product").eq("product_id",product.id).limit(2)));
 const free=Number(balance.quantity_available),reserved=Number(balance.quantity_reserved);
 if(!Number.isSafeInteger(free)||free<1||!Number.isSafeInteger(reserved)||reserved<0||Number(balance.quantity_on_hand)!==free+reserved)throw Error("primary_free_unconfirmed");
 const [cardRaw,attrsRaw,settingsRaw]=await Promise.all([
  call("/v3/product/info/list",{offer_id:[product.article]}),
  call("/v4/product/info/attributes",{filter:{offer_id:[product.article],visibility:"ALL"},limit:100,last_id:""}),
  call("/v1/posting/fbs/settings/get",{})
 ]);
 const card=one(Array.isArray(cardRaw?.items)?cardRaw.items:[]),attrs=one(Array.isArray(attrsRaw?.result)?attrsRaw.result:[]);
 const def=await call("/v1/description-category/attribute",{description_category_id:attrs.description_category_id,type_id:attrs.type_id,language:"DEFAULT"});
 const report=await currentGtinReport(server,seller);
 const cardProof=markedChannelReason({card,attrs,definitions:def?.result,article:product.article,sku,productId:external.ozon_product_id,gtin:manifest.gtin,tnved:chzMapping.tnved,settings:settingsRaw?.result??settingsRaw,report,seller});
 const cardConfirmed=cardProof.startsWith("confirmed_");if(!cardConfirmed)throw Error(cardProof);
 const remote=await readWarehouse(warehouse),row=exactStockEvidence(remote,product.article,sku,warehouse);
 let initialZero=null;
 if(!row&&!scope){const ctl=await server.from("primary_catalog_fbs_control").select("enabled").eq("seller",seller).limit(2);if(!ctl.error&&ctl.data?.[0]?.enabled===true)initialZero=absentWarehouseZero(remote,await readAggregate(call,[product.article]),{externalArticle:product.article,sku,productId:String(external.ozon_product_id)});}
 if(!row&&!initialZero||row&&!scope&&(row.free!==0||row.reserved!==0||row.present!==0))throw Error("warehouse_baseline_unconfirmed");
 const proof=await readManifestProof(server,manifest,{fetcher});
 if(proof.article!==product.article||proof.gtin!==gtin14(manifest.gtin)||proof.proof.length!==Number(manifest.quantity))throw Error("gis_pack_unconfirmed");
 const decision=primaryEnrollmentDecision({article:product.article,sku,active:true,exactMapping:true,activeCard:cardConfirmed,channelEnabled:true,primaryFree:free,explicitlyExcluded:false,paused:false,category:"marked",cohort:{article:product.article,sku,physicalConfirmed:true,ownershipConfirmed:true,current:true,available:Number(manifest.quantity)},alreadyEnrolled:!!scope});
 if(!decision.eligible||decision.target<1)throw Error("eligibility_unconfirmed");
 if(preview)return {status:"eligible",article:product.article,quantity:Number(manifest.quantity),applied:proof.applied,introduced:proof.introduced,proof:proof.proof};
 const gate=await promotionGate({article:product.article,productId:external.ozon_product_id,sku});if(gate?.ok!==true)throw Error(gate?.reason??"promotion_check_failed");
 const {data,error}=await server.rpc("primary_marked_manifest_verify",{p_manifest:manifest.id,p_seller:seller,p_article:product.article,p_sku:sku,p_warehouse:Number(warehouse),p_codes:proof.proof,p_remote_zero:!!initialZero||!!row&&row.free===0&&row.present===0&&row.reserved===0});
 if(error||data!==manifest.id)throw Error("manifest_enrollment_unconfirmed");
 return {status:"verified",manifestId:manifest.id,article:product.article,quantity:Number(manifest.quantity),applied:proof.applied,introduced:proof.introduced};
}
// Called by existing stock worker before shared preview, bounded one manifest per run.
// No external write; the normal worker subsequently claims and publishes PRIMARY availability.
export async function autoEnrollMarked({server,seller,warehouse,call,readWarehouse,fetcher=fetch,promotionGate}){
 const ctl=await server.from("primary_marked_fbs_control").select("enabled").eq("seller",seller).limit(2);
 if(ctl.error||ctl.data?.length!==1||ctl.data[0].enabled!==true)return {status:"disabled"};
 const pending=await server.from("primary_marked_transfer_manifest").select("id,transfer_id,batch_id,product_id,quantity,gtin,state").in("state",["pending","review"]).lte("next_check_at",new Date().toISOString()).order("next_check_at").limit(1);
 if(pending.error||!Array.isArray(pending.data))return {status:"review"};
 if(!pending.data.length)return {status:"nothing_to_verify"};
 const manifest=pending.data[0];
 try{return await processMarkedManifest({server,seller,warehouse,call,readWarehouse,manifest,fetcher,promotionGate})}
 catch(e){const code=reason(e);await server.rpc("primary_marked_manifest_retry",{p_manifest:manifest.id,p_reason:code}).catch(()=>{});return {status:"review",reason:code}}
}
