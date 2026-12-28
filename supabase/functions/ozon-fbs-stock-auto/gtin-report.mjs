const clean=v=>String(v??"").replace(/\uFFFD/gu," ").replace(/\s+/gu," ").trim();
const gtin14=v=>/^\d{13,14}$/.test(clean(v))?clean(v).padStart(14,"0"):null;
const id=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0?String(v):typeof v==="string"&&/^[1-9][0-9]{0,19}$/.test(v)?v:null;
const headerNames=["SKU","Артикул","Признак «Нужна маркировка» в карточке","Статус проверки","ТН ВЭД","GTIN","Тип кода маркировки","Сколько кодов на товаре","Тип учёта товаров в УПД"];
// XLSX rows from the official Ozon Seller marking report. Header + explanatory row are mandatory.
export function parseGtinReportRows(sheet){
 if(!Array.isArray(sheet)||sheet.length<3||sheet.length>1002||!Array.isArray(sheet[0])||!Array.isArray(sheet[1]))throw Error("report_shape");
 const header=v=>clean(String(v??"").replace(/[«»]/g," "));
 const h=sheet[0].map(header),idx=Object.fromEntries(headerNames.map(n=>[n,h.indexOf(header(n))]));
 if(headerNames.some(n=>idx[n]<0||h.filter(x=>x===header(n)).length!==1)||!clean(sheet[1][idx.SKU]).includes("идентификатор товара")||!clean(sheet[1][idx.GTIN]).includes("Глобальный идентификатор"))throw Error("report_header");
 const seenSku=new Set(),seenArticle=new Set(),out=[];
 for(const row of sheet.slice(2)){
  if(!Array.isArray(row)||row.every(v=>v==null||clean(v)===""))continue;
  const article=clean(row[idx.Артикул]),sku=id(row[idx.SKU]);if(String(row[idx.Артикул]??"").includes("\uFFFD")||!article||article.length>255||!sku||seenArticle.has(article)||seenSku.has(sku))throw Error("report_duplicate_identity");
  seenArticle.add(article);seenSku.add(sku);
  const raw=String(row[idx.GTIN]??"").trim(),tokens=raw?raw.split(/\r?\n/).map(clean).filter(Boolean):[],gtins=tokens.map(gtin14);
  const gtinValid=gtins.every(Boolean)&&new Set(gtins).size===gtins.length&&gtins.length<=30;
  const tnved=clean(row[idx["ТН ВЭД"]]);const exactTnved=/^\d{10}$/.test(tnved)?tnved:null;
  const eligible=gtinValid&&gtins.length>0&&!!exactTnved&&clean(row[idx["Признак «Нужна маркировка» в карточке"]])==="Есть"&&clean(row[idx["Статус проверки"]])==="Пройдена"&&clean(row[idx["Тип кода маркировки"]])==="Индивидуальный код"&&Number(row[idx["Сколько кодов на товаре"]])===1&&clean(row[idx["Тип учёта товаров в УПД"]])==="Поэкземплярный";
  out.push({article,sku,tnved:exactTnved,gtins:gtinValid?gtins:[],eligible});
 }
 if(!out.length||out.length>1000)throw Error("report_empty");return out;
}
export function exactReportGtin(report,{seller,article,sku,gtin,tnved},now=Date.now()){
 if(!report||report.seller!==seller||report.source!=="ozon_marking_report_xlsx"||!/^([a-f0-9]{64})$/.test(report.source_sha256??"")||!Number.isFinite(Date.parse(report.observed_at))||!Number.isFinite(Date.parse(report.valid_until))||Date.parse(report.observed_at)>now||Date.parse(report.valid_until)<=now||Date.parse(report.valid_until)-Date.parse(report.observed_at)!==7*86400000||!Array.isArray(report.report_rows))return false;
 const found=report.report_rows.filter(r=>r.article===article&&r.sku===String(sku));if(found.length!==1)return false;const row=found[0];
 return row.eligible===true&&row.tnved===tnved&&Array.isArray(row.gtins)&&row.gtins.every(x=>/^\d{14}$/.test(x))&&new Set(row.gtins).size===row.gtins.length&&row.gtins.includes(gtin14(gtin));
}
export async function currentGtinReport(server,seller){
 const r=await server.from("primary_marked_ozon_gtin_reports").select("seller,source,source_sha256,observed_at,valid_until,report_rows").eq("seller",seller).order("observed_at",{ascending:false}).limit(1);
 if(r.error||!Array.isArray(r.data)||r.data.length!==1)return null;return r.data[0];
}
