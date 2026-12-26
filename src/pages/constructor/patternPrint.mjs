// Draft sewing contours are in centimetres, independently matched to the original 1:1 A4 vector PDFs.
// No garment coordinates or private files are embedded. Generate only from a verified bundle in memory.
export const MM_TO_PT=72/25.4;
export const GEOMETRY_SOURCE="recovered-draft-1to1";
export const PDF_PARTS=[["front","FRONT","Перед","1"],["back","BACK","Спинка","1"],["sleeve","SLEEVE","Рукав","2"],["collar","COLLAR","Рибана","1"]];
const PAGE={w:210,h:297,left:10,top:16,wTile:190,hTile:265,overlap:10,padding:5};
const n=x=>Number(x.toFixed(5)).toString();
const pt=x=>n(x*MM_TO_PT);
const safeText=s=>String(s).replace(/[\\()]/g,c=>"\\"+c).replace(/[^\x20-\x7e]/g,"?");
const text=(x,y,s,size=10)=>`BT /F1 ${size} Tf ${pt(x)} ${pt(PAGE.h-y)} Td (${safeText(s)}) Tj ET\n`;
const line=(x1,y1,x2,y2)=>`${pt(x1)} ${pt(PAGE.h-y1)} m ${pt(x2)} ${pt(PAGE.h-y2)} l S\n`;
const rect=(x,y,w,h)=>`${pt(x)} ${pt(PAGE.h-y-h)} ${pt(w)} ${pt(h)} re\n`;
export function patternBounds(part){
  if(!part||!Array.isArray(part.cut)||!Array.isArray(part.seam)||part.cut.length<3||part.seam.length<3)throw Error("Missing contour");
  const all=[...part.cut,...part.seam];
  if(all.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>typeof v!=="number"||!Number.isFinite(v)||Math.abs(v)>200)))throw Error("Invalid contour");
  const bound=points=>{const x=points.map(p=>p[0]),y=points.map(p=>p[1]);return {minX:Math.min(...x),minY:Math.min(...y),maxX:Math.max(...x),maxY:Math.max(...y)};};
  const b=bound(part.cut),view=bound(all);
  return {...b,width:b.maxX-b.minX,height:b.maxY-b.minY,view};
}
// The recovered original vector construction puts each neckline endpoint at index 29
// (122 ordered seam vertices, mirrored continuation from index 93). Both halves are
// measured, not estimated from chest or other size. Original data.js and all 3 A4
// PDFs independently confirm 0.85 * neckline + two 7 mm allowances, strip 54 mm.
export function deriveCollar(pattern){
  const arc=points=>points.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p[0]-points[i][0],p[1]-points[i][1]),0);
  const neckline=key=>{
    const seam=pattern?.[key]?.seam;
    if(!Array.isArray(seam)||seam.length!==122||seam.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>!Number.isFinite(v)))||Math.abs(seam[0][0])>1e-6||seam[29][0]<=0||seam[93][0]>=0||Math.abs(seam[29][1]-.35)>1e-6||Math.abs(seam[93][1]-.35)>1e-6)throw Error("Neckline topology is not the verified draft");
    return arc(seam.slice(0,30))+arc([...seam.slice(93),seam[0]]);
  };
  const neckCm=neckline("front")+neckline("back");
  if(neckCm<20||neckCm>45)throw Error("Unexpected neckline length");
  const length=neckCm*.85+1.4,width=5.4;
  const rectangle=(x,y,r,b)=>[[x,y],[r,y],[r,b],[x,b]];
  return {neckCm,part:{cut:rectangle(0,0,length,width),seam:rectangle(.7,.7,length-.7,width-.7)}};
}
export function tilePlan(part){
  const b=patternBounds(part),v=b.view;
  const width=(v.maxX-v.minX)*10+2*PAGE.padding,height=(v.maxY-v.minY)*10+2*PAGE.padding;
  const stepX=PAGE.wTile-PAGE.overlap,stepY=PAGE.hTile-PAGE.overlap;
  const count=(extent,window,step)=>Math.max(1,Math.ceil(Math.max(0,extent-window-1e-8)/step)+1);
  const cols=count(width,PAGE.wTile,stepX),rows=count(height,PAGE.hTile,stepY);
  if(cols*rows>25)throw Error("Unexpected print extent");
  const tiles=[];
  for(let row=0;row<rows;row++)for(let col=0;col<cols;col++)tiles.push({row,col,x:col*stepX,y:row*stepY});
  return {originX:v.minX*10-PAGE.padding,originY:v.minY*10-PAGE.padding,width,height,cols,rows,tiles};
}
function pdfPath(points,plan,tile){
  return points.map(([x,y],i)=>`${pt(PAGE.left+x*10-plan.originX-tile.x)} ${pt(PAGE.h-(PAGE.top+y*10-plan.originY-tile.y))} ${i?"l":"m"}`).join("\n")+"\nh S\n";
}
function cross(x,y){return line(x-1.5,y,x+1.5,y)+line(x,y-1.5,x,y+1.5);}
function calibration(height,revision){
 return "0.15 0.2 0.27 RG 0.15 0.2 0.27 rg\n"+text(10,10,`STREETSTREAM / CHILD T-SHIRT ${height} / DRAFT 1:1`,14)+
 text(10,22,"CALIBRATION PAGE - print A4 at 100% / actual size; never fit to page.",10)+
 text(10,29,"Measure both sides of this square. Must be exactly 100 x 100 mm.",10)+
 "0.55 w [] 0 d\n"+rect(55,48,100,100)+"S\n"+text(78,102,"100 x 100 mm",12)+
 text(10,166,"Solid: cut outline. Dashed: seam. Grey frame/crosses: assembly marks.")+
 text(10,174,"Trim page margins. Align matching row/column marks; overlap 10 mm.")+
 text(10,182,"FRONT x1 / BACK x1 / SLEEVE x2 (mirror pair) / COLLAR x1.")+
 text(10,190,"Trial sewing only. Check fit, fabric shrinkage and seam allowances.")+
 (height==="122"?text(10,198,"122 narrow-sleeve V2 draft - NOT the simulated wide-sleeve V1."):text(10,198,"Draft based on recovered original vector contours."))+
 (revision==="neckline-trim-v3"?text(10,206,"V3 correction: two tiny back-neck cut loops trimmed; seam unchanged."): "")+
 text(10,285,"If calibration fails: stop, disable scaling and print again.");
}
function tileContent(part,plan,tile,height,label,qty){
  const {row,col}=tile;
  let out="0.12 0.18 0.24 rg 0.12 0.18 0.24 RG\n"+text(10,7,`STREETSTREAM / ${height} / ${label} x${qty} / R${row+1}-C${col+1} of ${plan.rows}x${plan.cols}`,11)+
    text(10,12,"DRAFT / A4 actual size 100% / overlap 10 mm",8);
  // Restrict all geometry to the tile frame; add seam and cut from the same exact vectors.
  out+="q\n"+rect(PAGE.left,PAGE.top,PAGE.wTile,PAGE.hTile)+"W n\n0.15 0.2 0.27 RG 0.7 w [] 0 d\n"+pdfPath(part.cut,plan,tile)+"0.35 0.4 0.45 RG 0.5 w [3 2] 0 d\n"+pdfPath(part.seam,plan,tile)+"Q\n";
  out+="0.60 0.65 0.70 RG 0.36 w [] 0 d\n"+rect(PAGE.left,PAGE.top,PAGE.wTile,PAGE.hTile)+"S\n";
  const L=PAGE.left,T=PAGE.top,R=L+PAGE.wTile,B=T+PAGE.hTile;
  if(col>0)out+=cross(L+5,T+4)+cross(L+5,B-4);
  if(col<plan.cols-1)out+=cross(R-5,T+4)+cross(R-5,B-4);
  if(row>0)out+=cross(L+4,T+5)+cross(R-4,T+5);
  if(row<plan.rows-1)out+=cross(L+4,B-5)+cross(R-4,B-5);
  out+="0.15 0.2 0.27 RG 0.15 0.2 0.27 rg 0.65 w\n"+line(10,289,110,289)+line(10,287,10,291)+line(110,287,110,291)+text(114,290,"100 mm",9);
  return out;
}
// Simple uncompressed, deterministic PDF 1.4 writer; ASCII content and exact point coordinates.
// PDF viewer defaults to print scaling None, but physical printer accuracy still requires the calibration page.
function serializePdf(contents){
  const objects=["<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>","", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  const kids=[];
  for(const stream of contents){
    const page=objects.length+1,body=page+1;kids.push(`${page} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pt(PAGE.w)} ${pt(PAGE.h)}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${body} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  }
  objects[1]=`<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${contents.length} >>`;
  let pdf="%PDF-1.4\n",offsets=[0];
  objects.forEach((body,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${body}\nendobj\n`;});
  const xref=pdf.length;pdf+=`xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for(const o of offsets.slice(1))pdf+=String(o).padStart(10,"0")+" 00000 n \n";
  pdf+=`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
export function buildPatternPdf(pattern,height,revision="source-draft"){
  if(!["110","116","122"].includes(height))throw Error("Unknown verified draft height");
  const pages=[calibration(height,revision)],plans={},parts={...pattern,collar:deriveCollar(pattern).part};
  for(const [key,label,,qty] of PDF_PARTS){
    const part=parts[key],plan=tilePlan(part);plans[key]=plan;
    for(const tile of plan.tiles)pages.push(tileContent(part,plan,tile,height,label,qty));
  }
  return {bytes:serializePdf(pages),pageCount:pages.length,plans};
}
