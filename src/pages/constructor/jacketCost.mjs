// Unit estimate from checked marker lengths; purchase prices and quantities are supplied by
// an authenticated receipt reader or editable inputs, never embedded as private purchase data.
export const JACKET_RECEIPT=Object.freeze({number:'ПР-000017',date:'2026-06-15',shell:'76b1d649-b89a-46dd-81b1-9fe48496a918',lining:'0abe4466-9e1a-4c7b-a858-c3df647e9c95',shellItem:'794dd6ae-8565-4801-8830-83af4458ff19',liningItem:'f1c82f5b-ed6a-482a-90ca-bd6fd8f19cde'});
export const DEFAULT_FABRIC=Object.freeze({shellWidth:150,liningWidth:150,shellDensity:150,liningDensity:260,reservePct:5,tableLength:230,tableWidth:180,shellPrice:null,liningPrice:null,shellKg:null,liningKg:null});
export const HARDWARE_DEFAULTS=Object.freeze([
 {key:'zipper',label:'Разъёмная молния по фактической длине',quantity:'1 шт.',rub:70},
 {key:'cord',label:'Шнур капюшона и наконечники',quantity:'ок. 1,4 м + 2 шт.',rub:5},
 {key:'eyelets',label:'Люверсы и локальное усиление',quantity:'2 шт.',rub:10},
 {key:'snaps',label:'Кнопки на клапанах',quantity:'2 комплекта',rub:10},
 {key:'thread',label:'Нитки чёрные и серые',quantity:'оценка на изделие',rub:15},
 {key:'labelsPack',label:'Вшивные этикетки и большая упаковка',quantity:'1 комплект',rub:30},
 {key:'mark',label:'Код маркировки (плановая оценка)',quantity:'1 шт.',rub:.61}
].map(Object.freeze));
export const LABOR_DEFAULTS=Object.freeze([
 {key:'cut',label:'Настил, раскрой верха/подкладки, комплектование',minutes:12},
 {key:'pockets',label:'Карман ×2, клапаны, кнопки',minutes:12},
 {key:'shell',label:'Плечи, боковые, рукава верха',minutes:18},
 {key:'hood',label:'Капюшон, усиление и люверсы',minutes:10},
 {key:'lining',label:'Сборка флисовой подкладки и рукавов',minutes:18},
 {key:'zip',label:'Разъёмная молния и шнур',minutes:12},
 {key:'bag',label:'Соединение подкладки, прямой низ, манжеты',minutes:16},
 {key:'finish',label:'Отделочные строчки, контроль, этикетки, упаковка',minutes:8}
].map(Object.freeze));
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const validQty=v=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=100000;
export function validateJacketReceipt(header,rows){
 if(!header||header.receipt_number!==JACKET_RECEIPT.number||header.receipt_date!==JACKET_RECEIPT.date||header.status!=='posted'||typeof header.id!=='string'||!Array.isArray(rows)||rows.length!==2)return null;
 const material=(mid,iid)=>rows.find(r=>r?.item_type==='material'&&r.supplier_receipt_id===header.id&&(r.material_id===mid||r.item_id===iid)&&(!r.material_id||r.material_id===mid)&&(!r.item_id||r.item_id===iid));
 const sh=material(JACKET_RECEIPT.shell,JACKET_RECEIPT.shellItem),li=material(JACKET_RECEIPT.lining,JACKET_RECEIPT.liningItem);if(!sh||!li)return null;
 const normalized=r=>({kg:Number(r.quantity),price:Number(r.price)});
 const a=normalized(sh),b=normalized(li);if(![a.kg,a.price,b.kg,b.price].every(validQty))return null;
 // Receipt quantity interpreted as purchased kg according to owner, not current ERP stock unit.
 return {shellKg:a.kg,liningKg:b.kg,shellPrice:a.price,liningPrice:b.price,receipt:header.receipt_number,date:header.receipt_date};
}
function materialEstimate(marker,density,price,kg,reservePct){if(marker?.status!=='checked-draft'||!finite(density,40,600)||!finite(reservePct,0,30))throw Error('Нет проверенной раскладки или плотность/запас вне диапазона.');if(price!==null&&!finite(price,0,100000)||kg!==null&&!finite(kg,0,100000))throw Error('Цена или масса закупки вне диапазона.');const netMass=marker.fabricAreaM2*density/1000,planLength=marker.lengthCm/100*(1+reservePct/100),planMass=netMass*(1+reservePct/100),rub=price===null?null:finite(price,0,100000)?planMass*price:null;return {density,netMass,planMass,netLength:marker.lengthCm/100,planLength,rub,stockKg:kg,output:kg!==null&&finite(kg,0,100000)?Math.floor(kg/planMass):null};}
export function estimateJacketCost({shell,lining,fabric,hardware=HARDWARE_DEFAULTS,labor=LABOR_DEFAULTS,hourly=350,trim=false,trimRate=30,batchSize=50}){
 if(!finite(hourly,0,10000)||!finite(trimRate,0,100000)||!Number.isInteger(batchSize)||!finite(batchSize,1,10000))throw Error('Уточните стоимость часа, отделки и размер партии.');
 if(!Array.isArray(hardware)||hardware.length!==HARDWARE_DEFAULTS.length||hardware.some(x=>!finite(x.rub,0,100000))||!Array.isArray(labor)||labor.length!==LABOR_DEFAULTS.length||labor.some(x=>!finite(x.minutes,0,600)))throw Error('Неверные оценки фурнитуры или времени.');
 const S=materialEstimate(shell,fabric.shellDensity,fabric.shellPrice,fabric.shellKg,fabric.reservePct),L=materialEstimate(lining,fabric.liningDensity,fabric.liningPrice,fabric.liningKg,fabric.reservePct);
 const bareKeys=new Set(['zipper','cord','eyelets','snaps']),bareHardwareRub=hardware.filter(x=>bareKeys.has(x.key)).reduce((s,x)=>s+x.rub,0)+(trim ? .35*trimRate : 0),consumablesRub=hardware.filter(x=>!bareKeys.has(x.key)).reduce((s,x)=>s+x.rub,0),hardwareRub=bareHardwareRub+consumablesRub,minutes=labor.reduce((s,x)=>s+x.minutes,0),laborRub=minutes*hourly/60,materialRub=S.rub===null||L.rub===null?null:S.rub+L.rub,output=S.output===null||L.output===null?null:Math.min(S.output,L.output),variable=materialRub===null?null:materialRub+hardwareRub+laborRub;
 const legacyMass=S.planLength/2.36,legacyShellCost=finite(fabric.shellPrice,0,100000)?legacyMass*fabric.shellPrice:null,legacyOutput=finite(fabric.shellKg,0,100000)?Math.floor(fabric.shellKg/legacyMass):null,legacyEffectiveDensity=1000/(2.36*shell.widthCm/100);
 const scenario=(s,l)=>{const a=materialEstimate(shell,s,fabric.shellPrice,fabric.shellKg,fabric.reservePct),b=materialEstimate(lining,l,fabric.liningPrice,fabric.liningKg,fabric.reservePct);return {shellGsm:s,liningGsm:l,shellMass:a.planMass,liningMass:b.planMass,materialRub:a.rub===null||b.rub===null?null:a.rub+b.rub,output:a.output===null||b.output===null?null:Math.min(a.output,b.output)};};
 const conformity=[10000,15000,20000].map(total=>({total,perUnit:total/batchSize,firstBatchUnit:variable===null?null:variable+total/batchSize}));
 const targetLabor=[400,450].map(labor=>({labor,minutes:hourly>0?labor*60/hourly:null,variable:materialRub===null?null:materialRub+hardwareRub+labor}));
 return {shell:S,lining:L,materialRub,hardwareRub,bareHardwareRub,consumablesRub,targetLabor,minutes,laborRub,variable,output,legacy:{conversion:2.36,legacyMass,legacyShellCost,legacyOutput,legacyEffectiveDensity,combinedOutput:legacyOutput===null||L.output===null?null:Math.min(legacyOutput,L.output),materialRub:legacyShellCost===null||L.rub===null?null:legacyShellCost+L.rub},scenarios:[scenario(120,220),scenario(fabric.shellDensity,fabric.liningDensity),scenario(180,300)],conformity,batchSize,trim,trimLength:trim ? .35 : 0,planningOnly:true,productionReady:false};
}
