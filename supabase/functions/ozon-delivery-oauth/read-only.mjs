// Request schema from official Seller API endpoints; exact fields cross-checked
// against Oct 18 2026 snapshot of Ozon OpenAPI. Live flag stays off till smoke test.
const API='https://api-seller.ozon.ru';
const PATHS=Object.freeze({map:'/v1/delivery/map',list:'/v1/delivery/point/list',info:'/v1/delivery/point/info',check:'/v1/delivery/check',quote:'/v2/delivery/checkout'});
export async function readOnly(action,body,accessToken,fetcher=fetch){
 if(!Object.hasOwn(PATHS,action))throw Error('unsupported read operation');
 const response=await fetcher(API+PATHS[action],{method:'POST',headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw Error('Ozon delivery request failed: '+response.status);
 return await response.json();
}
const numericId=v=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<=0)throw Error('invalid id');return n};
const coordinate=(lat,long)=>{if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(long)||Math.abs(long)>180)throw Error('invalid coordinate');return {lat,long}};
export function searchRequest(lat,long){
 coordinate(lat,long);return {viewport:{left_bottom:coordinate(Math.max(-90,lat-.035),Math.max(-180,long-.06)),right_top:coordinate(Math.min(90,lat+.035),Math.min(180,long+.06))},zoom:16};
}
export function mapIds(data){if(!Array.isArray(data?.clusters))throw Error('unexpected map schema');return [...new Set(data.clusters.flatMap(c=>Array.isArray(c.map_point_ids)?c.map_point_ids:[]).map(v=>String(numericId(v))))].slice(0,100)}
export function parsePoints(data,lat,long){
 if(!Array.isArray(data?.points))throw Error('unexpected points schema');
 const origin=coordinate(lat,long);
 return data.points.filter(p=>p.enabled===true&&p.delivery_method?.coordinates&&p.delivery_method?.address).map(({delivery_method:p})=>{
  const {lat,long}=coordinate(p.coordinates.lat,p.coordinates.long);
  const dLat=(lat-origin.lat)*Math.PI/180,dLong=(long-origin.long)*Math.PI/180,a=Math.sin(dLat/2)**2+Math.cos(origin.lat*Math.PI/180)*Math.cos(lat*Math.PI/180)*Math.sin(dLong/2)**2;
  return {id:String(numericId(p.map_point_id)),name:String(p.name??'Пункт выдачи Ozon').slice(0,200),address:String(p.address).slice(0,400),lat,long,distanceKm:Math.round(6371*2*Math.asin(Math.min(1,Math.sqrt(a)))*10)/10};
 }).sort((a,b)=>a.distanceKm-b.distanceKm).slice(0,30);
}
export function buildQuote({phone,pointId,lines,skuMap,deliverySchema='MIX'}){
 if(!/^7\d{10}$/.test(phone))throw Error('verified Russian mobile required');
 if(!Array.isArray(lines)||!lines.length||lines.length>10||new Set(lines.map(l=>l.id)).size!==lines.length)throw Error('invalid lines');
 const items=lines.map(l=>{if(!Object.hasOwn(skuMap,l.id)||!Number.isInteger(l.quantity)||l.quantity<1||l.quantity>20)throw Error('unknown product');return {sku:numericId(skuMap[l.id]),quantity:l.quantity}});
 if(!['MIX','FBS','FBO'].includes(deliverySchema))throw Error('invalid schema');
 return {buyer_phone:phone,delivery_schema:deliverySchema,delivery_type:{pick_up:{map_point_id:numericId(pointId)}},items};
}
export function parseQuote(data,requested){
 if(!Array.isArray(data?.splits)||!data.splits.length)return null;
 const want=new Map(requested.map(i=>[String(i.sku),i.quantity]));const actual=new Map();let kopecks=0;const deliveries=[];
 for(const split of data.splits){
  if(split.unavailable_reason!=='UNSPECIFIED'||split.delivery_method?.unavailable_reason!=='UNSPECIFIED'||!['FBO','FBS'].includes(split.delivery_schema)||!Array.isArray(split.items))return null;
  const money=split.commissions?.total;if(money?.currency!=='RUB'||!/^\d+(\.\d{1,2})?$/.test(money.amount))return null;
  const [r,k='']=money.amount.split('.');const amount=Number(r)*100+Number(k.padEnd(2,'0'));if(!Number.isSafeInteger(amount)||amount<0)return null;kopecks+=amount;
  const ranges=split.delivery_method.timeslots?.map(t=>t.client_date_range).filter(t=>typeof t?.from==='string'&&typeof t?.to==='string'&&Number.isFinite(Date.parse(t.from))&&Date.parse(t.to)>=Date.parse(t.from));if(!ranges?.length)return null;
  ranges.sort((a,b)=>Date.parse(a.from)-Date.parse(b.from));deliveries.push({schema:split.delivery_schema,warehouseId:Number.isSafeInteger(Number(split.warehouse_id))&&Number(split.warehouse_id)>0?String(split.warehouse_id):null,from:ranges[0].from,to:ranges[0].to});
  for(const item of split.items){const sku=String(item.sku);if(!want.has(sku)||!Number.isInteger(item.quantity)||item.quantity<1)return null;actual.set(sku,(actual.get(sku)??0)+item.quantity);}
 }
 if(actual.size!==want.size||[...want].some(([sku,q])=>actual.get(sku)!==q)||!Number.isSafeInteger(kopecks))return null;
 return {sellerDeliveryCostKopecks:kopecks,deliveries,currency:'RUB',estimated:true};
}
