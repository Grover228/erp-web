// Read-only evidence: do not infer physical stock from cancellation, financial refund, or supply status.
const id=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0?String(v):typeof v==="string"&&/^[1-9][0-9]{0,19}$/.test(v)?v:null;
const count=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?v:typeof v==="string"&&/^\d+$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
const numericId=v=>{const s=id(v);if(!s||!Number.isSafeInteger(Number(s)))throw Error("invalid_id");return Number(s)};
export async function readReturns(call,from,to){
 const start=Date.parse(from),end=Date.parse(to);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<start||end-start>31*86400000)throw Error("invalid_period");
 let last=0;const seen=new Set(),rows=[];
 for(let i=0;i<20;i++){
  const r=await call("/v1/returns/list",{filter:{visual_status_change_moment:{time_from:from,time_to:to}},limit:100,last_id:last});
  if(!Array.isArray(r?.returns)||typeof r.has_next!=="boolean")throw Error("invalid_returns_response");
  for(const x of r.returns){
   const rid=id(x.id),sku=id(x.product?.sku),quantity=count(x.product?.quantity),scheme=String(x.schema||"").toUpperCase();
   if(!rid||seen.has(rid)||!sku||quantity===null||quantity===0||!["FBS","FBO"].includes(scheme)||typeof x.posting_number!=="string"||!x.posting_number)throw Error("invalid_return_row");
   seen.add(rid);rows.push({id:rid,sku,quantity,scheme,posting:x.posting_number,article:String(x.product?.offer_id||""),status:String(x.visual?.status?.sys_name||""),label:String(x.visual?.status?.display_name||""),changedAt:x.visual?.change_moment??null,place:String(x.place?.name||""),reason:String(x.return_reason_name||"")});
  }
  if(!r.has_next)return rows;
  if(!r.returns.length)throw Error("invalid_return_cursor");
  const next=numericId(r.returns.at(-1).id);if(next===last)throw Error("invalid_return_cursor");last=next;
 }
 throw Error("returns_page_limit");
}
export function reviewReturns(rows,posted){
 const debits=new Map(posted.filter(p=>p.action==="debit").map(p=>[p.scheme+":"+p.posting_number,p]));
 const groups=new Map();
 for(const r of rows){const k=r.scheme+":"+r.posting+":"+r.sku;groups.set(k,(groups.get(k)||0)+r.quantity);}
 return rows.map(r=>{
  const d=debits.get(r.scheme+":"+r.posting);
  const line=d?.products?.filter(x=>String(x.sku)===r.sku&&String(x.offer_id)===r.article)||[];
  const prior=line.length===1?count(line[0].quantity):null;
  const total=groups.get(r.scheme+":"+r.posting+":"+r.sku);
  const issue=!d?"Нет проведённого списания в новом журнале":prior===null?"Не совпадает товар списания":total>prior?"Количество возвратов превышает списанное":"Требуется подтверждение физического получения и пригодности";
  return {...r,priorDebit:prior,issue,canCredit:false};
 });
}
export async function readActs(call,orderId,supplyId){
 const order=numericId(orderId),supply=numericId(supplyId);
 const summary=await call("/v1/supply-order/act/summary/get",{order_id:order});
 if(!Array.isArray(summary?.supplies_acts))throw Error("invalid_act_summary");
 const matches=summary.supplies_acts.filter(s=>id(s.supply_id)===String(supply));
 if(!matches.length)return {found:false,rows:[],acts:[],issues:["Акты по поставке пока отсутствуют"],canReceive:false};
 if(matches.length!==1||!Array.isArray(matches[0].supply_acts))throw Error("ambiguous_act_summary");
 const group=matches[0],acts=group.supply_acts;
 if(!acts.length)return {found:false,rows:[],acts:[],issues:["Акты ещё не сформированы"],canReceive:false};
 const detail=await call("/v1/supply-order/act/product/get",{supply_id:supply});
 if(id(detail?.supply_id)!==String(supply)||!Array.isArray(detail.supply_acts))throw Error("invalid_act_details");
 const seen=new Set(),rows=[],issues=[];
 if(group.is_agreement_completed!==true)issues.push("Согласование актов не завершено");
 if(detail.supply_acts.length!==acts.length)issues.push("Списки актов расходятся");
 const outActs=acts.map(a=>({id:id(a.act_id),type:String(a.type),state:String(a.act_state)}));
 if(outActs.some(a=>!a.id)||new Set(outActs.map(a=>a.id)).size!==outActs.length)throw Error("duplicate_act");
 for(const d of detail.supply_acts){
  const aid=id(d.act_id),a=outActs.find(a=>a.id===aid);
  if(!aid||seen.has(aid)||!a||a.type!==d.type||!Array.isArray(d.items))throw Error("act_mismatch");
  seen.add(aid);
  if(a.state!=="ACCEPTED")issues.push("Акт "+aid+" не завершён");
  if(d.type!=="ACCEPTANCE")issues.push("Отдельный акт: "+d.type);
  if(count(d.unidentified_quantity)!==0)issues.push("Неопознанные излишки или неизвестное количество");
  const skus=new Set();
  for(const x of d.items){
   const sku=id(x.sku_info?.sku),declared=count(x.declared_quantity),fact=count(x.fact_quantity),approved=count(x.approved_quantity);
   if(!sku||skus.has(sku)||declared===null||fact===null||approved===null)throw Error("invalid_act_item");
   skus.add(sku);
   rows.push({actId:aid,type:a.type,state:a.state,sku,article:String(x.sku_info?.offer_id||""),declared,fact,approved,difference:fact-declared});
  }
 }
 if(detail.skus_defects?.length)issues.push("Есть товары с браком");
 if(!rows.length)issues.push("Нет детального состава");
 if(outActs.filter(a=>a.type==="ACCEPTANCE").length!==1)issues.push("Нет единственного акта приёмки");
 return {found:true,acts:outActs,rows,issues:[...new Set(issues)],canReceive:false};
}
