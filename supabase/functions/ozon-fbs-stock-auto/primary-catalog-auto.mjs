import {canonicalLocal,reconcileIdentity,cardReady,stockEvidence,groupProof,assessCatalogRow,articleKey,tnved,absentWarehouseZero,prioritizeCatalogCandidates,targetedEmptyWarehouseZero,targetedEvidenceNeeded} from "./primary-catalog-policy.mjs";
import {readExactAttributes} from "./primary-catalog-classification.mjs";
import {readAggregate} from "./primary-catalog-aggregate.mjs";
import {readTargetedStock} from "./targeted-stock-probe.mjs";
const read=async q=>{const r=await q.limit(1001);if(r.error||!Array.isArray(r.data)||r.data.length>1000)throw Error("catalog_source_unconfirmed");return r.data};
const cardsFor=async(call,offers)=>{const rows=[];for(let i=0;i<offers.length;i+=50){const batch=offers.slice(i,i+50),r=await call("/v3/product/info/list",{offer_id:batch});if(!Array.isArray(r?.items)||r.items.some(x=>!batch.includes(x.offer_id))||new Set(r.items.map(x=>x.offer_id)).size!==r.items.length)throw Error("card_source_unconfirmed");rows.push(...r.items)}return rows};
const callRpc=async(server,name,args)=>{const r=await server.rpc(name,args);if(r.error||r.data!==true)throw Error("catalog_rpc_unconfirmed")};
// Scheduler discovers exact eligible cards by category and local stock, never manually lists articles.
export async function autoEnrollCatalog({server,seller,warehouse,call,readWarehouse,promotionGate}){
 const ctl=await server.from("primary_catalog_fbs_control").select("enabled").eq("seller",seller).limit(2);
 if(ctl.error||ctl.data?.length!==1||ctl.data[0].enabled!==true)return {status:"disabled"};
 const [products,items,mappings,ozonProducts,existing,pauses,exclusions,rules,marks,primary]=await Promise.all([
  read(server.from("products").select("id,article,name,item_id,is_active,tnved,gtin")),
  read(server.from("items").select("id,article,name,item_type,is_active,source_table,source_id,tnved,gtin").eq("item_type","resale_product")),
  read(server.from("ozon_sku_mappings").select("article,sku")),read(server.from("ozon_products").select("offer_id,ozon_product_id,product_id")),
  read(server.from("shared_fbs_catalog").select("article,enabled,sku,kind,product_id,item_id").eq("seller",seller)),
  read(server.from("ozon_fbs_explicit_stock").select("article,target,state,created_at").eq("seller",seller)),
  read(server.from("primary_marked_fbs_exclusions").select("article").eq("seller",seller)),
  read(server.from("primary_unmarked_group_rules").select("*").eq("enabled",true).gt("valid_until",new Date().toISOString())),
  read(server.from("chz_product_mappings").select("product_id,good_mark_flag").eq("good_mark_flag",true)),
  read(server.from("warehouses").select("id").eq("code","PRIMARY").eq("is_active",true))
 ]);
 if(primary.length!==1)throw Error("primary_identity");
 const stocks=await read(server.from("stock_available_by_warehouse").select("item_type,product_id,item_id,quantity_on_hand,quantity_available,quantity_reserved").eq("warehouse_id",primary[0].id).in("item_type",["product","resale_product"]));
 const locals=canonicalLocal(products,items).map(x=>({...x,marking:x.kind==="product"&&marks.some(m=>m.product_id===x.id)}));
 const blockedArticle=a=>exclusions.some(x=>articleKey(x.article)===articleKey(a))||existing.some(x=>articleKey(x.article)===articleKey(a))||(()=>{const p=pauses.filter(x=>articleKey(x.article)===articleKey(a)).sort((x,y)=>Date.parse(y.created_at)-Date.parse(x.created_at))[0];return !!p&&(Number(p.target)===0||p.state!=="verified")})();
 const pool=locals.filter(x=>!blockedArticle(x.article)&&x.article&&locals.filter(l=>articleKey(l.article)===articleKey(x.article)).length===1).map(local=>({local,stock:stockEvidence(local,stocks),op:ozonProducts.filter(o=>articleKey(o.offer_id)===articleKey(local.article)),mapping:mappings.filter(m=>articleKey(m.article)===articleKey(local.article))})).filter(x=>x.op.length===1&&(x.local.kind==="product"?x.op[0].product_id==null||x.op[0].product_id===x.local.id:x.op[0].product_id==null));
 const repairs=pool.filter(x=>x.mapping.length===0||x.mapping.length===1&&x.mapping[0].article!==x.op[0].offer_id);
 if(repairs.length){
  // Repairs may occur before stock or legal proof, but only exact official ID/SKU/card and one canonical local.
  const candidates=repairs.slice(0,20),cards=await cardsFor(call,[...new Set(candidates.map(x=>x.op[0].offer_id))]);
  for(const c of candidates){const i=reconcileIdentity({local:c.local,locals,mappings,ozonProducts,cards});if(!["case_repair","missing_sku_repair"].includes(i.state))continue;
   await callRpc(server,"primary_catalog_repair_sku",{p_seller:seller,p_article:i.externalArticle,p_local_article:i.localArticle,p_kind:i.kind,p_local_id:i.localId,p_sku:i.sku,p_external:Number(i.productId),p_previous_article:i.previousArticle});
   return {status:"link_repaired",article:i.externalArticle};
  }
 }
 const eligible=pool.filter(x=>!x.local.marking&&x.stock.free!==null&&rules.some(r=>r.tnved===tnved(x.local.tnved))).sort((a,b)=>b.stock.free-a.stock.free||a.local.article.localeCompare(b.local.article));
 if(!eligible.length)return {status:"nothing_to_classify"};
 // Bound requests; rotate review candidates to avoid permanently starving zero-stock and later entries.
 const candidates=prioritizeCatalogCandidates(eligible),offers=[...new Set(candidates.map(c=>c.op[0].offer_id))];
 const [cards,remote,aggregate]=await Promise.all([cardsFor(call,offers),readWarehouse(warehouse),readAggregate(call,offers)]);
 const expected=candidates.map(c=>({article:c.op[0].offer_id,productId:c.op[0].ozon_product_id,localTnved:c.local.tnved}));
 const attrs=await readExactAttributes(call,expected,cards);
 let targetedReads=0;
 for(const c of candidates){
  const identity=reconcileIdentity({local:c.local,locals,mappings,ozonProducts,cards});
  const attr=attrs.find(x=>x.article===identity.externalArticle),group=groupProof({local:c.local,card:identity.card,attr,rules});
  let decision=assessCatalogRow({local:c.local,identity,stock:c.stock,group,remote,aggregate,excluded:false,paused:false,shared:null});
  if(decision.reason==="remote_baseline_unconfirmed"&&targetedReads<3&&targetedEvidenceNeeded(remote,aggregate,identity)){targetedReads++;try{const targeted=await readTargetedStock(call,{article:identity.externalArticle,sku:identity.sku,productId:identity.productId});decision=assessCatalogRow({local:c.local,identity,stock:c.stock,group,remote,aggregate,targeted,excluded:false,paused:false,shared:null});}catch{/* Leave exact row unconfirmed. */}}
  if(!["eligible_now","eligible_future_zero"].includes(decision.reason))continue;
  const gate=await promotionGate({article:identity.externalArticle,productId:identity.productId,sku:identity.sku});if(gate?.ok!==true)continue;
  await callRpc(server,"primary_catalog_enroll_unmarked",{p_seller:seller,p_article:identity.externalArticle,p_local_article:identity.localArticle,p_kind:identity.kind,p_local_id:identity.localId,p_sku:identity.sku,p_external:Number(identity.productId),p_rule:group.rule.id,p_remote_zero:true});
  return {status:"auto_enrolled",article:identity.externalArticle,free:c.stock.free};
 }
 return {status:"review_required",checked:candidates.length};
}
// The normal worker consumes a separate exact aggregate-zero proof only for new scopes. Never append fake warehouse rows.
export async function readInitialZeros({server,seller,warehouse,call,remote}){
 const controls=await server.from("primary_catalog_fbs_control").select("enabled").eq("seller",seller).limit(2);
 if(controls.error||controls.data?.length!==1||controls.data[0].enabled!==true)return remote;
 const [ordinary,marked,op]=await Promise.all([
  read(server.from("primary_unmarked_fbs_scope").select("article,sku,external_product_id").eq("seller",seller).eq("enabled",true)),
  read(server.from("primary_marked_fbs_scope").select("article,sku").eq("seller",seller).eq("enabled",true)),
  read(server.from("ozon_products").select("offer_id,ozon_product_id"))
 ]);
 const eligible=[...ordinary.map(x=>({externalArticle:x.article,sku:String(x.sku),productId:String(x.external_product_id)})),...marked.flatMap(x=>{const a=op.filter(o=>o.offer_id===x.article);return a.length===1?[{externalArticle:x.article,sku:String(x.sku),productId:String(a[0].ozon_product_id)}]:[]})].filter(i=>!remote.stocks.some(x=>articleKey(x.article)===articleKey(i.externalArticle)||String(x.sku)===i.sku));
 if(!eligible.length)return remote;
 const offers=[...new Set(eligible.map(i=>i.externalArticle))];const aggregate=await readAggregate(call,offers);
 const initialZeros=eligible.map(i=>absentWarehouseZero(remote,aggregate,i)).filter(Boolean);
 // Single exact SKU is required to interpret a terminal empty list. Limit extra reads to real positive ordinary stock about to be published.
 try{
 const [primary,shared]=await Promise.all([read(server.from("warehouses").select("id").eq("code","PRIMARY").eq("is_active",true)),read(server.from("shared_fbs_catalog").select("article,sku,kind,product_id,item_id,last_agreed_free,enabled").eq("seller",seller))]);
 if(primary.length!==1)return {...remote,initialZeros};
 const stocks=await read(server.from("stock_available_by_warehouse").select("item_type,product_id,item_id,quantity_available,quantity_reserved,quantity_on_hand").eq("warehouse_id",primary[0].id).in("item_type",["product","resale_product"]));
 const pending=eligible.filter(i=>!initialZeros.some(z=>z.article===i.externalArticle)&&targetedEvidenceNeeded(remote,aggregate,i)&&ordinary.some(o=>o.article===i.externalArticle)&&shared.some(c=>c.article===i.externalArticle&&String(c.sku)===i.sku&&c.enabled===true&&Number(c.last_agreed_free)===0&&stockEvidence({kind:c.kind,id:c.kind==="product"?c.product_id:c.item_id},stocks).free>0)).slice(0,10);
 for(let i=0;i<pending.length;i+=3){const proofs=await Promise.all(pending.slice(i,i+3).map(async z=>{try{return targetedEmptyWarehouseZero(remote,aggregate,await readTargetedStock(call,{article:z.externalArticle,sku:z.sku,productId:z.productId}),z);}catch{return null;}}));initialZeros.push(...proofs.filter(Boolean));}
 }catch{/* Never lose previously confirmed ordinary or marked aggregate proofs. */}
 return {...remote,initialZeros};
}
