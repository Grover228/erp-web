// Local test only. Never invokes Ozon or writes to ERP.
export function parseBatchCode(raw) {
  const s=String(raw??"").trim();
  let v=s;
  if(s.startsWith("{")){try{v=JSON.parse(s)?.batch_number}catch{throw Error("Некорректный QR пачки")}}
  if(typeof v!=="string"||!/^PK-[0-9]+$/i.test(v.trim()))throw Error("Нужен QR производственной пачки PK-…");
  return v.trim().toUpperCase();
}
export function verifiedBatch(batch,order,operations){
  const last=Math.max(0,...operations.map(x=>Number(x.sort_order)||0));
  if(!last||batch.status!=="done"||Number(batch.current_operation_order)!==last)throw Error("Пачка не завершила последнюю операцию");
  const qty=Number(batch.completed_quantity);
  if(!Number.isSafeInteger(qty)||qty<=0||qty>Number(batch.quantity))throw Error("Некорректное фактическое количество пачки");
  if(!order?.product?.article||!batch.id||!batch.batch_number)throw Error("Нет артикула или идентификатора пачки");
  return {id:batch.id,number:batch.batch_number,article:order.product.article,name:order.product.name||order.product.article,quantity:qty};
}
export function emptyPacking(){return {boxes:[],current:[],route:"warehouse"}}
export function addPack(draft,pack){
  if(draft.boxes.length>=30)throw Error("В тесте не более 30 коробок");
  if([...draft.current,...draft.boxes.flatMap(x=>x.packs)].some(x=>x.id===pack.id||x.number===pack.number))throw Error("Эта пачка уже отсканирована");
  return {...draft,current:[...draft.current,pack]};
}
export function closeBox(draft){
  if(!draft.current.length)throw Error("Коробка пустая");
  if(draft.boxes.length>=30)throw Error("В тесте не более 30 коробок");
  return {...draft,boxes:[...draft.boxes,{packs:draft.current}],current:[]};
}
export function summarizePacking(draft){
  const summarize=packs=>{const m=new Map();for(const p of packs)m.set(p.article,(m.get(p.article)||0)+p.quantity);return [...m.entries()].map(([article,quantity])=>({article,quantity}));};
  const packs=draft.boxes.flatMap(b=>b.packs);
  return {test:true,route:draft.route,boxes:draft.boxes.map((b,i)=>({number:i+1,packs:b.packs.map(p=>p.number),items:summarize(b.packs),quantity:b.packs.reduce((s,p)=>s+p.quantity,0)})),items:summarize(packs),quantity:packs.reduce((s,p)=>s+p.quantity,0),packCount:packs.length};
}
export function restorePacking(raw){
  try{const d=JSON.parse(raw);if(!["warehouse","pvz_direct","pvz_crossdock"].includes(d.route)||!Array.isArray(d.boxes)||!Array.isArray(d.current)||d.boxes.length>30||(d.boxes.length===30&&d.current.length>0))return emptyPacking();
  const boxes=d.boxes;if(boxes.some(b=>!Array.isArray(b.packs)||b.packs.length<1))return emptyPacking();
  const all=[...d.current,...boxes.flatMap(b=>b.packs)];
  if(all.some(p=>!p||typeof p.id!=="string"||typeof p.number!=="string"||typeof p.article!=="string"||typeof p.name!=="string"||!Number.isSafeInteger(p.quantity)||p.quantity<=0)||new Set(all.map(p=>p.id)).size!==all.length||new Set(all.map(p=>p.number)).size!==all.length)return emptyPacking();
  return {boxes:d.boxes,current:d.current,route:d.route};}catch{return emptyPacking()}
}

// Compare SKU totals, not merely the order of boxes. Quantities are actual scanned units.
export function planVariance(planned,boxes,current=[]){
 const rows=new Map();
 for(const p of planned||[]){const key=p.article;const r=rows.get(key)||{article:key,name:p.name||key,planned:0,actual:0};r.planned+=Number(p.quantity||0);rows.set(key,r);}
 for(const p of [...boxes.flatMap(b=>b.packs),...current]){const key=p.article;const r=rows.get(key)||{article:key,name:p.name||key,planned:0,actual:0};r.actual+=Number(p.quantity||0);rows.set(key,r);}
 return [...rows.values()].map(r=>({...r,difference:r.actual-r.planned}));
}
