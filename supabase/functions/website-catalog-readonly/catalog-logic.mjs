import {master} from './catalog-master.mjs';
// No stock/cost numbers cross the public boundary. Availability remains false unless identity, stock and scope all agree.
export const eligibleCatalog=master.filter(v=>!v.excluded);
function itemCheck(v,{products,stock,shared,mode}){
 const p=products.find(x=>x.id===v.erpProductId&&x.article===v.article&&x.is_active===true);
 const rows=stock.filter(s=>s.product_id===v.erpProductId&&s.item_type==='product');
 const valid=rows.length===1&&Number.isSafeInteger(Number(rows[0].quantity_available))&&Number(rows[0].quantity_available)>=0;
 const agreement=shared.filter(s=>s.product_id===v.erpProductId&&s.article===v.article&&String(s.sku)===v.ozonSku&&s.kind==='product'&&s.enabled===true);
 const free=valid?Number(rows[0].quantity_available):0;
 const canSell=mode===true&&!!p&&valid&&v.checkoutAllowed&&v.price!==null&&agreement.length===1&&rows[0].item_id===agreement[0].item_id&&free>0;
 return{canSell,free:canSell?Math.floor(free):0};
}
export function publicCatalog(snapshot){return eligibleCatalog.map(v=>({id:v.id,price:v.price,available:itemCheck(v,snapshot).canSell}));}
export function validateReservableCart(lines,snapshot){
 if(!Array.isArray(lines)||!lines.length||lines.length>20||new Set(lines.map(l=>l.id)).size!==lines.length)return false;
 return lines.every(l=>{const v=eligibleCatalog.find(v=>v.id===l.id);if(!v||!Number.isInteger(l.quantity)||l.quantity<1||l.quantity>20)return false;const checked=itemCheck(v,snapshot);return checked.canSell&&checked.free>=l.quantity});
}
export async function readCatalogSnapshot(db){
 const ids=eligibleCatalog.map(v=>v.erpProductId);const w=await db.from('warehouses').select('id').eq('code','PRIMARY').eq('is_active',true).maybeSingle();if(w.error||!w.data?.id)throw Error('warehouse unavailable');
 const [products,stock,shared,mode]=await Promise.all([
  db.from('products').select('id,article,is_active').in('id',ids),
  db.from('stock_available_by_warehouse').select('product_id,item_id,item_type,quantity_available').eq('warehouse_id',w.data.id).eq('item_type','product').in('product_id',ids),
  db.from('shared_fbs_catalog').select('product_id,item_id,article,sku,kind,enabled').eq('seller','2755428').in('product_id',ids),
  db.from('shared_fbs_mode').select('mode,enabled').eq('seller','2755428').maybeSingle(),
 ]);if(products.error||stock.error||shared.error||mode.error||!Array.isArray(products.data)||!Array.isArray(stock.data)||!Array.isArray(shared.data))throw Error('catalog unavailable');return{products:products.data,stock:stock.data,shared:shared.data,mode:mode.data?.mode==='shared'&&mode.data?.enabled===true};
}
