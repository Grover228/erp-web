// Strict allow-list for the verified compact Ozon single-unit transport layout.
// Coordinates in PDF points (origin bottom-left); no unknown operator, annotation,
// transform, or resource may enter the reserved strip. Unknown layouts remain original.
const mm=n=>n*72/25.4;
const x=String.raw`\d{1,3}(?:\.\d{1,2})?`;
const hex=String.raw`([0-9a-fA-F]+)`;
const prefix=String.raw`q 1 1 1 rg 0 0 164\.25 113\.25 re f Q q 1 1 1 rg 7\.5 65\.63 37\.5 37\.5 re f Q q 1 0 0 1 7\.5 65\.63 cm /Fm1 Do Q q 1 0 0 1 50\.63 77\.63 cm /Fm2 Do Q q 1 1 1 rg 119\.25 65\.63 37\.5 37\.5 re f Q q 1 0 0 1 119\.25 65\.63 cm /Fm3 Do Q q 0 21\.91 164\.25 27\.81 re W n q BT /F1 18 Tf ${x} 27\.9 Td <${hex}>\s*Tj ET Q Q q `;
const block=String.raw`${x} 24\.19 m ${x} 41\.44 l ${x} 43\.09 ${x} 44\.44 ${x} 44\.44 c ${x} 44\.44 l ${x} 24\.19 l ${x} 24\.19 l W n ${x} 44\.44 m ${x} 44\.44 l ${x} 44\.44 ${x} 43\.09 ${x} 41\.44 c ${x} 24\.19 l ${x} 24\.19 l ${x} 44\.44 l W n ${x} 44\.44 m ${x} 27\.19 l ${x} 25\.53 ${x} 24\.19 ${x} 24\.19 c ${x} 24\.19 l ${x} 44\.44 l ${x} 44\.44 l W n ${x} 24\.19 m ${x} 24\.19 l ${x} 24\.19 ${x} 25\.53 ${x} 27\.19 c ${x} 44\.44 l ${x} 44\.44 l ${x} 24\.19 l W n q 0 0 0 rg ${x} 24\.19 ${x} 20\.25 re f Q Q `;
const tail=String.raw`q BT /F1 18 Tf ${x} 27\.54 Td 1 1 1 rg 1\.05 Tc <${hex}>\s*Tj ET Q q 0 35\.81 164\.25 0 re W n Q`;
const profile=new RegExp('^'+prefix+block+tail+'$');
function readStream(stream,pdf){if(!(stream instanceof pdf.PDFRawStream))return null;return new TextDecoder('ascii').decode(pdf.decodePDFRawStream(stream).decode());}
function nums(array,pdf){if(!(array instanceof pdf.PDFArray))return null;return Array.from({length:array.size()},(_,i)=>array.lookup(i,pdf.PDFNumber).asNumber());}
const equal=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
function unicodeText(code,cmap){
 if(code.length%4!==0||!cmap||cmap.length>16384)return null;
 const table=new Map();
 for(const m of cmap.matchAll(/<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]{4})>/g)){
   let a=parseInt(m[1],16),z=parseInt(m[2],16),u=parseInt(m[3],16);
   if(z<a||z-a>256)return null;
   for(let v=a;v<=z;v++) {if(table.has(v))return null;table.set(v,String.fromCharCode(u+v-a));}
 }
 let output='';
 for(let i=0;i<code.length;i+=4){const v=table.get(parseInt(code.slice(i,i+4),16));if(!v)return null;output+=v;}
 return output;
}
export function shippingFooterProfile(page,expectedParcel,pdf){
 try{
   if(!/^ii\d{4,}$/i.test(expectedParcel)||page.getRotation().angle!==0||page.node.get(pdf.PDFName.of('Annots')))return false;
   const actual=page.getMediaBox(),crop=page.getCropBox(),trim=page.getTrimBox();
   if([actual,crop,trim].some(b=>b.x!==0||b.y!==0||b.width!==164.25||b.height!==113.25))return false;
   const content=readStream(page.node.Contents(),pdf);
   if(!content||content.length>4096)return false;
   const match=profile.exec(content.trim().replace(/\s+/g,' ')); if(!match)return false;
   const resources=page.node.Resources(),key=pdf.PDFName.of;
   const forms=resources.lookup(key('XObject'),pdf.PDFDict);
   if(forms.keys().length!==3)return false;
   for(const [name,bbox] of [['Fm1',[0,0,37.5,37.5]],['Fm2',[0,0,63,13.5]],['Fm3',[0,0,37.5,37.5]]]){
     const f=forms.lookup(key(name));if(!(f instanceof pdf.PDFRawStream))return false;
     if(f.dict.lookup(key('Subtype'),pdf.PDFName).asString()!=='/Form'||!equal(nums(f.dict.lookup(key('BBox')),pdf),bbox))return false;
     const matrix=f.dict.lookup(key('Matrix'));if(matrix&&!equal(nums(matrix,pdf),[1,0,0,1,0,0]))return false;
   }
   const font=resources.lookup(key('Font'),pdf.PDFDict).lookup(key('F1'),pdf.PDFDict);
   if(!/^\/[A-Z]{6}\+Onest-Bold$/.test(font.lookup(key('BaseFont'),pdf.PDFName).asString()))return false;
   const cmap=readStream(font.lookup(key('ToUnicode')),pdf);
   return (unicodeText(match[1],cmap)+unicodeText(match[2],cmap)).toLowerCase()===expectedParcel.toLowerCase();
 }catch{return false;}
}
// Validate before adding any graphics; clip the new text to the safe transparent strip.
// Neither original contents nor page transformation is changed.
export function drawShippingFooter(page,source,footer,font,pdf){
 if(!footer||!font||!shippingFooterProfile(source,footer.parcel,pdf))return false;
 const text=footer.text;
 if(typeof text!=='string'||!text.length||text.length>64)return false;
 const chars=new Set(font.getCharacterSet());
 if([...text].some(c=>!chars.has(c.codePointAt(0))))return false;
 const width=font.widthOfTextAtSize(text,8);
 const box={x:mm(3),y:page.getHeight()-mm(37.5),width:page.getWidth()-mm(6),height:mm(3.5)};
 if(!Number.isFinite(width)||width<=0||width>box.width-mm(2))return false;
 page.pushOperators(pdf.pushGraphicsState(),pdf.rectangle(box.x,box.y,box.width,box.height),pdf.clip(),pdf.endPath());
 page.drawText(text,{x:(page.getWidth()-width)/2,y:page.getHeight()-mm(36.8),size:8,font,color:pdf.rgb(0,0,0)});
 page.pushOperators(pdf.popGraphicsState());
 return true;
}
