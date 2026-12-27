// Add complete local catalog and exact membership context around unchanged v3 provider coverage.
// All source rows are trusted server reads; this module never publishes anything.
import {coverage} from './coverage.mjs';
const norm=x=>typeof x==='string'?x.trim().toLowerCase():'';
const skuId=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0?String(x):typeof x==='string'&&/^[1-9][0-9]{0,19}$/.test(x)?x:null;
const one=(rows,p)=>{const a=rows.filter(p);return a.length===1?a[0]:null;};
const qty=x=>x!==null&&x!==undefined&&/^(?:0|[1-9]\d*)(?:\.0+)?$/.test(String(x))&&Number.isSafeInteger(Number(x))?Number(x):null;
const integerStock=s=>!!s&&qty(s.quantity_available)!==null&&qty(s.quantity_reserved)!==null&&qty(s.quantity_on_hand)!==null&&qty(s.quantity_available)+qty(s.quantity_reserved)===qty(s.quantity_on_hand);
export function completeCoverage(input){
 const {stocks,products,items,mappings,ozonProducts,legacy,warehouse,pauses=[]}=input;
 const locals=[...products.map(x=>({...x,kind:'product'})),...items.filter(x=>x.item_type==='resale_product').map(x=>({...x,kind:'resale_product'}))];
 const canonical=locals.filter(x=>x.is_active===true&&(x.kind==='product'||x.source_table!=='products'));
 const key=l=>l.kind+'|'+l.id;
 const lookup=s=>one(locals,x=>x.kind===s.item_type&&x.id===(s.item_type==='product'?s.product_id:s.item_id));
 const owned=new Set(),coveredArticles=new Set(),enrolled=[];
 for(const c of legacy){
  if(typeof c.article!=='string'||!c.article||!['product','resale_product'].includes(c.kind)||!skuId(c.sku))throw Error('catalog_membership_shape');
  const l=one(locals,x=>x.kind===c.kind&&x.id===(c.kind==='product'?c.product_id:c.item_id));
  if(l)owned.add(key(l));coveredArticles.add(norm(c.article));
  const localRows=stocks.filter(s=>s.item_type===c.kind&&(c.kind==='product'?s.product_id:s.item_id)===(c.kind==='product'?c.product_id:c.item_id));
  const st=localRows.length===1?localRows[0]:null;
  const isMapped=mappings.filter(m=>skuId(m.sku)===skuId(c.sku)).length===1&&mappings.filter(m=>norm(m.article)===norm(c.article)).length===1&&mappings.some(m=>m.article===c.article&&skuId(m.sku)===skuId(c.sku));
  const op=one(ozonProducts,x=>norm(x.offer_id)===norm(c.article));
  const compatibleOp=!!op&&op.offer_id===c.article&&(op.product_id==null||op.product_id===c.product_id);
  const competing=canonical.filter(x=>norm(x.article)===norm(c.article)&&(!l||key(x)!==key(l)));
  const remote=one(warehouse.stocks,x=>norm(x.article)===norm(c.article));
  const exactIdentity=!!l&&l.is_active===true&&l.article===c.article&&legacy.filter(x=>norm(x.article)===norm(c.article)||skuId(x.sku)===skuId(c.sku)).length===1&&isMapped&&compatibleOp&&competing.length===0;
  const exactStock=integerStock(st);
  const exactRemote=!!remote&&remote.article===c.article&&skuId(remote.sku)===skuId(c.sku)&&qty(remote.free)!==null&&qty(remote.reserved)!==null&&qty(remote.present)===qty(remote.free)+qty(remote.reserved);
  const pause=pauses.filter(x=>x.article===c.article).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0];
  const explicitPause=!!pause&&(Number(pause.target)===0||pause.state!=='verified');
  const baseline=qty(c.last_agreed_free);
  const drift=exactStock&&exactRemote&&baseline!==null&&(baseline!==qty(st.quantity_available)||baseline!==qty(remote.free));
  let reason=c.enabled!==true?'paused':!exactIdentity?'existing_identity_review':!exactStock?'existing_local_stock_unknown':!exactRemote?'existing_warehouse_row_missing':explicitPause?'existing_explicit_pause':baseline===null?'existing_baseline_unknown':drift?'existing_reconcile':'existing_automation';
  enrolled.push({article:c.article,name:l?.name??c.article,available:exactStock?qty(st.quantity_available):null,reserved:exactStock?qty(st.quantity_reserved):null,reason,target:null,enrolled:c.enabled===true,existingMember:true});
 }
 const remaining=stocks.filter(s=>{const l=lookup(s);return !l||(!owned.has(key(l))&&!coveredArticles.has(norm(l.article)));});
 const positive=remaining.filter(s=>qty(s.quantity_available)!==0);
 const other=coverage({...input,stocks:positive,legacy:[]}); // v3 rule/remote checks untouched for new positive items
 const knownKeys=new Set(positive.map(lookup).filter(Boolean).map(key));
 const idle=[];
 for(const l of canonical){
  if(owned.has(key(l))||coveredArticles.has(norm(l.article))||knownKeys.has(key(l)))continue;
  const rs=remaining.filter(x=>x.item_type===l.kind&&(l.kind==='product'?x.product_id:x.item_id)===l.id);
  const st=rs.length===1?rs[0]:null;
  const zero=integerStock(st)&&qty(st.quantity_available)===0;
  const map=one(mappings,m=>norm(m.article)===norm(l.article)),op=one(ozonProducts,o=>norm(o.offer_id)===norm(l.article));
  const mapped=!!map&&!!op&&map.article===l.article&&op.offer_id===l.article&&mappings.filter(x=>skuId(x.sku)===skuId(map.sku)).length===1&&canonical.filter(x=>norm(x.article)===norm(l.article)).length===1;
  idle.push({article:l.article??null,name:l.name??l.article??'Не сопоставлен',available:zero?0:null,reason:!mapped?'unmapped_no_positive_stock':zero?'zero_not_enrolled':'stock_absent_not_zero',target:null,existingMember:false,idleNotEnrolled:true});
 }
 const rows=[...enrolled,...other.rows.map(r=>r.reason==='candidate_unmarked'?r:{...r,target:null}),...idle];
 const held=other.rows.filter(r=>!['candidate_unmarked','mirror_excluded','inactive_excluded'].includes(r.reason)).length;
 return {...other,rows,summary:{...other.summary,positiveItems:stocks.filter(s=>qty(s.quantity_available)>0).length,
  existing:enrolled.filter(r=>r.enrolled).length,existingNeedsReview:enrolled.filter(r=>r.enrolled&&r.reason!=='existing_automation').length,
  existingDisabled:enrolled.filter(r=>!r.enrolled).length,newCandidates:other.summary.newCandidates,blocked:held,
  idleNotEnrolled:idle.length,zeroNotEnrolled:idle.filter(r=>r.available===0).length,stockUnknownNotEnrolled:idle.filter(r=>r.available===null).length,unmappedNotEnrolled:idle.filter(r=>r.reason==='unmapped_no_positive_stock').length,
  canonicalActive:canonical.filter(x=>!owned.has(key(x))&&!coveredArticles.has(norm(x.article))).length+enrolled.length,completeMembership:true}};
}

// Backwards compatible: existing clients render 28 + positive held; new UI can show idle separately.
export function compactCoverageForExistingUi(result){return {...result,rows:result.rows.filter(r=>r.idleNotEnrolled!==true),idleRows:result.rows.filter(r=>r.idleNotEnrolled===true)};}
