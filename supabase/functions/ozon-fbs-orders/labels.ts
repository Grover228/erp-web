import fontkit from "npm:@pdf-lib/fontkit@1.1.1";
import { articleFontBytes } from "./article-font.ts";
import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";

const L = ["0001101","0011001","0010011","0111101","0100011","0110001","0101111","0111011","0110111","0001011"];
const G = ["0100111","0110011","0011011","0100001","0011101","0111001","0000101","0010001","0001001","0010111"];
const P = ["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL","LGGLGL"];
export function ean13Bits(code: string): string {
  if (!/^\d{13}$/.test(code)) throw Error("Для пилота нужен 13-значный товарный штрихкод EAN-13: " + code);
  const d = [...code].map(Number);
  const check = (10 - d.slice(0,12).reduce((s,n,i)=>s+n*(i%2?3:1),0)%10)%10;
  if (check !== d[12]) throw Error("Некорректная контрольная цифра EAN-13: " + code);
  return "101" + d.slice(1,7).map((n,i)=>(P[d[0]][i]==="L"?L:G)[n]).join("") + "01010" +
    d.slice(7).map(n=>L[n].replace(/[01]/g,b=>b==="0"?"1":"0")).join("") + "101";
}
const mm = (n:number)=>n*72/25.4;
type Item = {article:string;barcode:string;quantity:number};
type Order = {number:string;labelCode?:string;items:Item[]};
type Ozon = (path:string,body:Record<string,unknown>)=>Promise<any>;
const str = (v:unknown)=>String(v??"").trim();
function fail(message:string):never { throw new Error(message); }

// The picking sheet displays the last four digits of the iI parcel barcode.
export function pickingLabelCode(barcodes: {upper_barcode?:unknown;lower_barcode?:unknown} | null | undefined, scanit?:unknown): string | undefined {
  // Seller API publishes the new ii label as result.scanit, separately from legacy barcodes.
  const current = str(scanit);
  if (/^ii\d{4,}$/i.test(current)) return current.slice(-4);
  const candidates = new Set([barcodes?.upper_barcode,barcodes?.lower_barcode]
    .map(str).filter(value=>/^ii\d{4,}$/i.test(value)).map(value=>value.toLowerCase()));
  return candidates.size===1 ? [...candidates][0].slice(-4) : undefined;
}

export async function buildProductPages(orders:Order[]) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  // Keep the original font for ASCII and the shipment/barcode digits.
  const ascii = /^[\x20-\x7e]*$/;
  const needsUnicode = orders.some(order => order.items.some(item => !ascii.test(item.article)));
  if (needsUnicode) doc.registerFontkit(fontkit);
  const unicodeFont = needsUnicode ? await doc.embedFont(articleFontBytes()) : null;
  const supported = unicodeFont ? new Set(unicodeFont.getCharacterSet()) : null;
  for(const order of orders) for(const item of order.items) {
    const articleFont = ascii.test(item.article) ? font : unicodeFont!;
    const article = articleFont === font ? item.article : [...item.article.normalize("NFC")]
      .map(c => supported!.has(c.codePointAt(0)!) ? c : "?").join("");
    const bits=ean13Bits(item.barcode);
    for(let i=0;i<item.quantity;i++) {
      const page=doc.addPage([mm(58),mm(40)]);
      const center=(s:string,y:number,size:number)=>page.drawText(s,{x:(mm(58)-font.widthOfTextAtSize(s,size))/2,y:mm(y),size,font,color:rgb(0,0,0)});
      const drawArticle = (left: boolean) => {
        if (!article) return;
        const maxWidth = mm(left ? 32 : 52);
        const normalSize = left ? 9 : 8;
        const size = Math.max(6, Math.min(normalSize, normalSize * maxWidth / articleFont.widthOfTextAtSize(article, normalSize)));
        let label = article;
        if (articleFont.widthOfTextAtSize(label, size) > maxWidth) {
          const tail = articleFont === font ? "..." : "…";
          let prefix = "";
          for (const c of article) {
            if (articleFont.widthOfTextAtSize(prefix + c + tail, size) > maxWidth) break;
            prefix += c;
          }
          label = prefix + tail;
        }
        page.drawText(label, {
          x: left ? mm(3) : (mm(58) - articleFont.widthOfTextAtSize(label, size)) / 2,
          y: mm(left ? 29.2 : 29), size, font: articleFont, color: rgb(0,0,0),
        });
      };
      if (order.labelCode && /^\d{4}$/.test(order.labelCode)) {
        const printLeft=(text:string,y:number,size:number)=>page.drawText(text,{
          x:mm(3),y:mm(y),size:Math.min(size,size*mm(32)/font.widthOfTextAtSize(text,size)),font,color:rgb(0,0,0),
        });
        printLeft(order.number,34.5,7.5);
        drawArticle(true);
        page.drawText(order.labelCode,{
          x:mm(55)-bold.widthOfTextAtSize(order.labelCode,19),y:mm(29),size:19,font:bold,color:rgb(0,0,0),
        });
      } else {
        center(order.number,34,8);
        drawArticle(false);
      }
      const module=mm(.42), start=(mm(58)-95*module)/2;
      [...bits].forEach((b,j)=>{if(b==="1")page.drawRectangle({x:start+j*module,y:mm(8),width:module,height:mm(19),color:rgb(0,0,0)});});
      center(item.barcode,3.5,11);
    }
  }
  return doc;
}

async function getShippingPage(ozon:Ozon, number:string):Promise<PDFDocument> {
  const created=await ozon("/v3/posting/fbs/package-label/create",{posting_numbers:[number]});
  const tasks=created?.tasks ?? created?.result?.tasks;
  if(!Array.isArray(tasks)||!tasks.length) fail(number+": Ozon не вернул задание на этикетку.");
  const task=tasks.find((t:any)=>t?.task_type==="small_label") ?? (tasks.length===1?tasks[0]:null);
  if(!task || !Number.isSafeInteger(Number(task.task_id)) || Number(task.task_id)<=0) fail(number+": не найдено однозначное задание на компактную этикетку.");
  for(let attempt=0;attempt<15;attempt++){
    const raw=await ozon("/v2/posting/fbs/package-label/get",{task_id:Number(task.task_id)});
    const r=raw?.result??raw;
    const code=str(r?.error?.code);
    if(code && code!=="0" && code!=="OK") fail(number+": "+(str(r?.error?.message)||code));
    const link=str(r?.file_url);
    if(link) {
      const url=new URL(link);
      if(url.protocol!=="https:" || url.username || url.password || (url.port && url.port!=="443") ||
        !/(^|\.)(ozon\.ru|ozone\.ru|ozonusercontent\.com|ozon\.com|ozoncdn\.com|ozon\.tech|ozon\.cloud)$/.test(url.hostname)) fail(number+": неподдерживаемый адрес файла Ozon.");
      // Do not send seller credentials to file storage or follow arbitrary redirects.
      const response=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(10000)});
      if(!response.ok) fail(number+": не удалось получить PDF Ozon.");
      const bytes=new Uint8Array(await response.arrayBuffer());
      if(bytes.length>5_000_000) fail(number+": PDF превышает допустимый размер.");
      const source=await PDFDocument.load(bytes);
      if(source.getPageCount()!==1) fail(number+": ожидалась ровно одна этикетка отправления.");
      const {width,height}=source.getPage(0).getSize();
      const size=[width,height].sort((a,b)=>a-b);
      if(Math.abs(size[0]-mm(40))>mm(1)||Math.abs(size[1]-mm(58))>mm(1)) fail(number+": Ozon вернул этикетку не 58×40 мм. Масштабирование запрещено.");
      return source;
    }
    const status=str(r?.status?.status ?? r?.status).toLowerCase();
    if(["failed","error","cancelled"].includes(status)) fail(number+": Ozon не сформировал этикетку.");
    if(attempt<14) await new Promise(resolve=>setTimeout(resolve,1200));
  }
  return fail(number+": этикетка ещё не готова. Повторите запрос позже.");
}

export async function prepareFbsLabels(client:any,ozon:Ozon,input:unknown) {
  if(!Array.isArray(input)||input.length<1||input.length>100||
    input.some(n=>typeof n!=="string"||!/^\d+(?:-\d+){2}$/.test(n))||
    new Set(input).size!==input.length) fail("Выберите от 1 до 100 разных отправлений.");
  const numbers=input as string[];
  // Keep existing Ozon request concurrency while allowing larger dashboard batches.
  const processBatches = async <T>(process: (number: string) => Promise<T>): Promise<T[]> => {
    const results: T[] = [];
    for (let offset = 0; offset < numbers.length; offset += 10)
      results.push(...await Promise.all(numbers.slice(offset, offset + 10).map(process)));
    return results;
  };
  const postings=await processBatches(async number=>{
    const raw=await ozon("/v3/posting/fbs/get",{posting_number:number,with:{barcodes:true}});
    const p=raw?.result??raw;
    if(p?.posting_number!==number||p?.status!=="awaiting_deliver"||!Array.isArray(p?.products)||!p.products.length)
      fail(number+": отправление не ожидает отгрузки или состав не получен.");
    return p;
  });
  const offers=[...new Set<string>(postings.flatMap(p=>p.products.map((i:any)=>str(i.offer_id))))];
  if(offers.some(a=>!a)||offers.length>100) fail("Некорректные артикулы заказа.");
  const {data,error}=await client.from("items").select("article,barcode,item_type,is_active").in("article",offers);
  if(error) fail("Не удалось прочитать товарные штрихкоды ERP.");
  const raw=await ozon("/v3/product/info/list",{offer_id:offers});
  const remote=raw?.items??raw?.result?.items;
  if(!Array.isArray(remote)) fail("Ozon не вернул карточки товаров для сверки.");
  let total=0;
  const orders:Order[]=postings.map(p=>({number:p.posting_number,labelCode:pickingLabelCode(p.barcodes,p.scanit),items:p.products.map((i:any)=>{
    const article=str(i.offer_id),qty=Number(i.quantity);
    if(!Number.isSafeInteger(qty)||qty<=0||(total+=qty)>100) fail("Неверное количество или больше 100 товарных этикеток.");
    const matches=(data??[]).filter((x:any)=>x.article===article);
    if(matches.length!==1||matches[0].is_active!==true||matches[0].item_type!=="resale_product")
      fail(article+": пилот поддерживает только однозначно сопоставленный активный товар на перепродажу.");
    const barcode=str(matches[0].barcode);
    ean13Bits(barcode);
    const found=remote.filter((x:any)=>x.offer_id===article);
    const codes=found.length===1?[str(found[0].barcode),...(Array.isArray(found[0].barcodes)?found[0].barcodes.map(str):[])]:[];
    if(!codes.includes(barcode)) fail(article+": штрихкод ERP не подтверждён карточкой Ozon.");
    return {article,barcode,quantity:qty};
  })}));
  const pdf=await buildProductPages(orders);
  // One task per shipment preserves the requested order even if Ozon reorders batches.
  const shipping=await processBatches(n=>getShippingPage(ozon,n));
  for(const source of shipping) {
    const [page]=await pdf.copyPages(source,[0]);
    pdf.addPage(page);
  }
  return {pdfBase64:await pdf.saveAsBase64(),productCount:total,shipmentCount:numbers.length,missingLabelCodes:orders.filter(order=>!order.labelCode).length};
}
