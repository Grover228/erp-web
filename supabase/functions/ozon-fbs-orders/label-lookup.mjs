// Read-only lookup of the same Ozon parcel identifier used by existing printing.
// Full marking/transport codes and customer data are never returned.
const validPosting=n=>typeof n==='string'&&/^\d+(?:-\d+){2}$/.test(n);
const text=v=>String(v??'').trim();
export async function lookupFbsLabelCodes(ozon,input,labelCode){
 if(!Array.isArray(input)||input.length<1||input.length>24||input.some(n=>!validPosting(n))||new Set(input).size!==input.length)throw Error('Выберите от 1 до 24 разных отправлений.');
 const rows=[];
 for(let offset=0;offset<input.length;offset+=6){
  rows.push(...await Promise.all(input.slice(offset,offset+6).map(async postingNumber=>{
   const unavailable=()=>({postingNumber,status:'unavailable',labelCode:null,products:[]});
   try{
    const raw=await ozon('/v3/posting/fbs/get',{posting_number:postingNumber,with:{barcodes:true}});
    const p=raw?.result??raw;
    if(p?.posting_number!==postingNumber||p.status!=='awaiting_deliver'||!Array.isArray(p.products)||!p.products.length)return unavailable();
    const products=p.products.map(i=>({article:text(i?.offer_id),sku:text(i?.sku),quantity:Number(i?.quantity)}));
    if(products.some(i=>!i.article||!/^\d+$/.test(i.sku)||!Number.isSafeInteger(i.quantity)||i.quantity<=0))return unavailable();
    const code=labelCode(p.barcodes,p.scanit);
    return {postingNumber,status:'current',labelCode:typeof code==='string'&&/^\d{4}$/.test(code)?code:null,products};
   }catch{return unavailable();}
  })));
 }
 return {rows};
}
