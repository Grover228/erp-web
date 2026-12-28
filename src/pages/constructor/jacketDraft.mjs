// Original parameter-driven sewing draft, all coordinates and allowances in centimetres.
// No imported production patterns, grading, physical simulation, or stock mutation.
import {polygonBounds,polygonGap,selfCrossings} from './markerGeometry.mjs';
export const JACKET_DEFAULTS=Object.freeze({chest:100,hip:104,chestEase:18,hipEase:14,length:76,shoulder:46,armDepth:26,sleeveLength:65,upperArm:34,armEase:8,cuff:30,hoodHeight:36,hoodDepth:34,pocketWidth:19.5,pocketHeight:20.5,flapHeight:7});
export const JACKET_LIMITS=Object.freeze({chest:[84,140],hip:[82,148],chestEase:[12,30],hipEase:[10,28],length:[65,90],shoulder:[39,61],armDepth:[22,35],sleeveLength:[55,75],upperArm:[27,48],armEase:[7,16],cuff:[24,38],hoodHeight:[32,42],hoodDepth:[29,40],pocketWidth:[15,24],pocketHeight:[16,25],flapHeight:[5,9]});
export const STANDARD_ALLOWANCE=1.2,MARKER_GAP_CM=.7,MARKER_EDGE_CM=1;
const EPS=1e-7,dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),cross=(a,b)=>a[0]*b[1]-a[1]*b[0],sub=(a,b)=>[a[0]-b[0],a[1]-b[1]],plus=(a,b)=>[a[0]+b[0],a[1]+b[1]],scale=(a,s)=>[a[0]*s,a[1]*s];
const signedArea=p=>p.reduce((s,a,i)=>s+cross(a,p[(i+1)%p.length]),0)/2;
export const polygonArea=p=>Math.abs(signedArea(p));
const length=p=>p.slice(1).reduce((sum,b,i)=>sum+dist(p[i],b),0),mirror=p=>[-p[0],p[1]];
function pointAtFraction(path,f){const target=length(path)*f;let done=0;for(let i=1;i<path.length;i++){const a=path[i-1],b=path[i],l=dist(a,b);if(done+l>=target-EPS)return plus(a,scale(sub(b,a),Math.max(0,Math.min(1,(target-done)/l))));done+=l;}return path.at(-1);}
const fail=m=>{throw Error(m)};
function cubic(a,b,c,d,n=24){const pts=[a];for(let i=1;i<=n;i++){const t=i/n,u=1-t;pts.push([u*u*u*a[0]+3*u*u*t*b[0]+3*u*t*t*c[0]+t*t*t*d[0],u*u*u*a[1]+3*u*u*t*b[1]+3*u*t*t*c[1]+t*t*t*d[1]])}return pts;}
function contour(start){
 let pts=[start],edges=[];const lengths={};
 function append(p,sa,tag){const l=dist(pts.at(-1),p);if(l<EPS)return;edges.push(sa);pts.push(p);lengths[tag]=(lengths[tag]??0)+l;}
 return {line(p,sa=STANDARD_ALLOWANCE,tag='seam'){append(p,sa,tag);return this},curve(b,c,d,sa=STANDARD_ALLOWANCE,tag='seam'){for(const p of cubic(pts.at(-1),b,c,d).slice(1))append(p,sa,tag);return this},finish(sa=STANDARD_ALLOWANCE,tag='seam'){if(dist(pts.at(-1),start)>EPS)append(start,sa,tag);pts.pop();if(pts.length!==edges.length||pts.length<3)fail('Неполный контур');return {seam:pts,allowances:edges,lengths}}};
}
function pointInside(p,poly){let inside=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside}return inside;}
function offsetContour(seam,allowances){
 if(seam.length!==allowances.length||polygonArea(seam)<1||selfCrossings(seam).length)fail('Некорректная линия шва');
 const sign=Math.sign(signedArea(seam)),n=seam.length,out=[];
 const edge=(a,b,sa)=>{const v=sub(b,a),l=Math.hypot(...v);if(l<EPS)fail('Нулевой отрезок');const d=scale(v,1/l);return {d,normal:[sign*d[1]*sa,-sign*d[0]*sa]}};
 const push=p=>{if(!out.length||dist(out.at(-1),p)>EPS)out.push(p)};
 for(let i=0;i<n;i++){
  const p=seam[i],prev=(i+n-1)%n,a=edge(seam[prev],p,allowances[prev]),b=edge(p,seam[(i+1)%n],allowances[i]);
  const o1=plus(p,a.normal),o2=plus(p,b.normal),den=cross(a.d,b.d);
  if(Math.abs(den)<EPS){push(o1);push(o2);continue}
  const q=plus(o1,scale(a.d,cross(sub(o2,o1),b.d)/den)),limit=Math.max(allowances[prev],allowances[i])*4;
  if(dist(p,q)>limit){push(o1);push(o2)}else push(q);
 }
 if(dist(out[0],out.at(-1))<EPS)out.pop();
 if(out.length<3||selfCrossings(out).length||polygonArea(out)<=polygonArea(seam)||seam.some(p=>!pointInside(p,out)))fail('Не удалось построить непрерывный внешний припуск; измените мерки');
 return out;
}
const markLine=(label,points)=>({type:'line',label,points});
const markPoint=(label,p)=>({type:'point',label,point:p});
function part(id,label,material,quantity,mirrored,geometry,grain,marks=[],allowanceNote='1,2 см'){
 const cut=offsetContour(geometry.seam,geometry.allowances),p={id,label,material,quantity,mirrored,seam:geometry.seam,cut,grain,marks,allowanceNote,edgeLengths:geometry.lengths};
 if(!grain.every(v=>pointInside(v,p.seam)))fail('Долевая вне детали: '+label);
 return p;
}
function fixedPatch(){const cut=[[0,0],[4,0],[4,4],[0,4]];return {id:'eyelet-reinforce',label:'Усилитель люверса',material:'shell',quantity:2,mirrored:false,seam:cut,cut,grain:[[2,.5],[2,3.5]],marks:[markPoint('центр люверса',[2,2])],allowanceNote:'4 × 4 см, без припуска; локальное усиление',edgeLengths:{}};}
function assertParams(input){const p={};for(const [k,[min,max]] of Object.entries(JACKET_LIMITS)){const v=input[k];if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail('Мерка вне диапазона: '+k);p[k]=v;}return p;}
function armShape(w,sh,slope,depth,front){return {start:[sh,slope],c1:[sh-(front?2.3:.5),slope+(depth-slope)*.38],c2:[w-(front?5:3.2),depth-0.8],end:[w,depth]};}
function neckShape(n,d){return {start:[0,d],c1:[n*.52,d],c2:[n*.91,d*.38],end:[n,0]};}
function frontContour(w,sh,slope,depth,n,drop,l,hemSA){const a=armShape(w,sh,slope,depth,true),neck=neckShape(n,drop);return contour(neck.start).curve(neck.c1,neck.c2,neck.end,1.2,'neck').line(a.start,1.2,'shoulder').curve(a.c1,a.c2,a.end,1.2,'arm').line([w,l],1.2,'side').line([0,l],hemSA,'hem').finish(1.5,'zip');}
function backContour(w,sh,slope,depth,n,drop,l,hemSA){const a=armShape(w,sh,slope,depth,false),neck=neckShape(n,drop);return contour(neck.start).curve(neck.c1,neck.c2,neck.end,1.2,'neckR').line(a.start,1.2,'shoulderR').curve(a.c1,a.c2,a.end,1.2,'armR').line([w,l],1.2,'sideR').line([-w,l],hemSA,'hem').line(mirror(a.end),1.2,'sideL').curve(mirror(a.c2),mirror(a.c1),mirror(a.start),1.2,'armL').line(mirror(neck.end),1.2,'shoulderL').curve(mirror(neck.c2),mirror(neck.c1),neck.start,1.2,'neckL').finish();}
const capPoints=(w,h,front)=>cubic([0,0],[.60*w,0],[(front?.52:.66)*w,h],[w,h]);
function widthForCap(target,h,front){if(h>=target)return null;let lo=0,hi=target;for(let i=0;i<60;i++){const mid=(lo+hi)/2;if(length(capPoints(mid,h,front))>target)hi=mid;else lo=mid;}return (lo+hi)/2;}
function sleeveDimensions(bicep,frontArm,backArm){
 // Approx. 0.4 cm cap ease per half for a trial woven/fleece outer layer.
 const frontTarget=frontArm+.4,backTarget=backArm+.4,loH=5,hiH=Math.min(frontTarget,backTarget)-.3;
 const widthAt=h=>{const f=widthForCap(frontTarget,h,true),b=widthForCap(backTarget,h,false);return f===null||b===null?null:{f,b,total:f+b}};
 const low=widthAt(loH),high=widthAt(hiH);if(!low||!high||bicep>=low.total||bicep<=high.total)fail('Окат не согласуется с бицепсом и проймой. Уточните ширину рукава или глубину проймы.');
 let lo=loH,hi=hiH;for(let i=0;i<60;i++){const mid=(lo+hi)/2;if(widthAt(mid).total>bicep)lo=mid;else hi=mid;}
 const h=(lo+hi)/2,{f,b}=widthAt(h);if(h<8||h>24)fail('Высота оката вне рабочего чернового диапазона 8–24 см. Скорректируйте бицепс/пройму.');return {h,front:f,back:b,frontTarget,backTarget};
}
function sleeveContour(sd,bicep,cuff,l,hemSA){const {h,front:f,back:b}=sd,d=(bicep-cuff)/2,cl=b-d,cr=f-d;if(cl<=0||cr<=0||l<h+20)fail('Низ рукава не согласуется с шириной/длиной');return contour([0,0]).curve([.60*f,0],[.52*f,h],[f,h],1.2,'capFront').line([cr,l],1.2,'sideFront').line([-cl,l],hemSA,'cuff').line([-b,h],1.2,'sideBack').curve([-.66*b,h],[-.60*b,0],[0,0],1.2,'capBack').finish();}
function hoodBase(w,h){return cubic([w,h-1],[w*.66,h+1.5],[w*.33,h+.8],[0,h]);}
function hoodContour(halfNeck,h,d,faceSA){let lo=1,hi=halfNeck;for(let i=0;i<60;i++){const mid=(lo+hi)/2;if(length(hoodBase(mid,h))>halfNeck)hi=mid;else lo=mid;}const base=(lo+hi)/2;if(base>d-3||base<12)fail('Основание капюшона не помещается при выбранной глубине. Измените глубину капюшона/ширину горловины.');return {base,geometry:contour([0,h]).curve([.9,h*.55],[2.5,h*.16],[6,0],faceSA,'face').curve([d*.55,-2],[d,-1],[d,h*.38],1.2,'crown').curve([d+1,h*.63],[base+5,h*.93],[base,h-1],1.2,'back').curve([base*.66,h+1.5],[base*.33,h+.8],[0,h],1.2,'neck').finish()};}
function pocketContour(w,h){const r=1.4;return contour([0,0]).line([w,0],3,'fold').line([w,h-r],1.2,'sideR').curve([w,h-.45*r],[w-.45*r,h],[w-r,h],1.2,'cornerR').line([r,h],1.2,'bottom').curve([.45*r,h],[0,h-.45*r],[0,h-r],1.2,'cornerL').finish(1.2,'sideL');}
function flapContour(w,h){const r=1;return contour([0,0]).line([w,0],1.2,'attach').line([w,h-r],1.2,'sideR').curve([w,h-.45*r],[w-.45*r,h],[w-r,h],1.2,'cornerR').line([r,h],1.2,'bottom').curve([.45*r,h],[0,h-.45*r],[0,h-r],1.2,'cornerL').finish(1.2,'sideL');}
export function buildJacketDraft(input=JACKET_DEFAULTS){
 const p=assertParams(input),girth=Math.max(p.chest+p.chestEase,p.hip+p.hipEase),w=girth/4,sh=p.shoulder/2,n=p.chest*.09,slope=3.8,fd=8.5,bd=2.6,bicep=p.upperArm+p.armEase,l=p.length;
 if(w-sh<1.2||sh-n<8||p.armDepth-slope<15||p.cuff>=bicep||p.pocketWidth>w-7||p.pocketHeight+p.flapHeight+8>=l-p.armDepth)fail('Проверьте ширину корпуса, плечо, низ рукава и размеры кармана: детали должны помещаться с запасом.');
 const shellFront=frontContour(w,sh,slope,p.armDepth,n,fd,l,3),shellBack=backContour(w,sh,slope,p.armDepth,n,bd,l,3),liningFront=frontContour(w,sh,slope,p.armDepth,n,fd,l-2.5,1.2),liningBack=backContour(w,sh,slope,p.armDepth,n,bd,l-2.5,1.2);
 const frontArm=shellFront.lengths.arm,backArm=shellBack.lengths.armR,halfNeck=shellFront.lengths.neck+shellBack.lengths.neckR,sd=sleeveDimensions(bicep,frontArm,backArm),ss=sleeveContour(sd,bicep,p.cuff,p.sleeveLength,3),ls=sleeveContour(sd,bicep,p.cuff,p.sleeveLength-1.5,1.2);
 const hs=hoodContour(halfNeck,p.hoodHeight,p.hoodDepth,1.5),hl=hoodContour(halfNeck,p.hoodHeight,p.hoodDepth,1.2),pocketX=(w-p.pocketWidth)/2,pocketY=l-p.pocketHeight-8,flapW=p.pocketWidth+.5,flapY=pocketY-1.2,snapOffset=flapY+p.flapHeight-2-pocketY;
 const fArm=armShape(w,sh,slope,p.armDepth,true),bArm=armShape(w,sh,slope,p.armDepth,false),frontNotch=pointAtFraction(cubic(fArm.start,fArm.c1,fArm.c2,fArm.end),.5),backNotch=pointAtFraction(cubic(bArm.start,bArm.c1,bArm.c2,bArm.end),.5),hoodShoulder=pointAtFraction(hoodBase(hs.base,p.hoodHeight).reverse(),shellFront.lengths.neck/halfNeck);
 const frontMarks=[markLine('место накладного кармана',[[pocketX,pocketY],[pocketX+p.pocketWidth,pocketY],[pocketX+p.pocketWidth,pocketY+p.pocketHeight],[pocketX,pocketY+p.pocketHeight],[pocketX,pocketY]]),markLine('притачать клапан',[[pocketX-.25,flapY],[pocketX+p.pocketWidth+.25,flapY]]),markPoint('ориентир совмещения кнопки кармана',[w/2,pocketY+snapOffset]),markLine('сгиб низа',[[0,l],[w,l]]),markPoint('F · сборочная метка проймы',frontNotch)];
 const backMarks=[markPoint('середина горловины',[0,bd]),markLine('сгиб низа',[[-w,l],[w,l]]),markPoint('B · сборочная метка проймы',backNotch),markPoint('B · сборочная метка проймы',mirror(backNotch))];
 const sleeveMarks=[markPoint('плечо · окат',[0,0]),markPoint('F · перед оката',pointAtFraction(capPoints(sd.front,sd.h,true),.5)),markPoint('B · спинка оката',mirror(pointAtFraction(capPoints(sd.back,sd.h,false),.5))),markLine('сгиб низа',[[-(sd.back-(bicep-p.cuff)/2),p.sleeveLength],[sd.front-(bicep-p.cuff)/2,p.sleeveLength]])];
 const hoodMarks=[markPoint('стык с молнией',[0,p.hoodHeight]),markPoint('середина спинки',[hs.base,p.hoodHeight-1]),markPoint('плечевой шов горловины',hoodShoulder),markPoint('люверс, усилить',[3.5,p.hoodHeight-5]),markLine('кулиска, ориентир',cubic([2.3,p.hoodHeight-1],[3,p.hoodHeight*.55],[4.5,p.hoodHeight*.16],[8,1],16))];
 const grainFront=[[w*.55,p.armDepth+3],[w*.55,l-5]],grainBack=[[0,12],[0,l-5]],grainSleeve=[[0,sd.h+3],[0,p.sleeveLength-5]],grainHood=[[Math.min(hs.base/2,p.hoodDepth*.40),6],[Math.min(hs.base/2,p.hoodDepth*.40),p.hoodHeight-5]];
 const shell=[part('front','Перед', 'shell',2,true,shellFront,grainFront,frontMarks,'швы 1,2 · молния 1,5 · низ 3 см'),part('back','Спинка цельная','shell',1,false,shellBack,grainBack,backMarks,'швы 1,2 · низ 3 см'),part('sleeve','Рукав втачной','shell',2,true,ss,grainSleeve,sleeveMarks,'швы 1,2 · низ 3 см'),part('hood','Капюшон боковина','shell',2,true,hs.geometry,grainHood,hoodMarks,'швы 1,2 · край лица 1,5 см'),part('pocket','Накладной карман','shell',2,false,pocketContour(p.pocketWidth,p.pocketHeight),[[p.pocketWidth/2,2],[p.pocketWidth/2,p.pocketHeight-2]],[markLine('верхний подгиб',[[0,0],[p.pocketWidth,0]]),markPoint('кнопка',[p.pocketWidth/2,snapOffset])],'бок/низ 1,2 · верх 3 см'),part('flap','Клапан (лицо + обтачка)','shell',4,false,flapContour(flapW,p.flapHeight),[[flapW/2,1],[flapW/2,p.flapHeight-1]],[markPoint('кнопка',[flapW/2,p.flapHeight-2])],'1,2 см; по 2 детали на карман'),fixedPatch()];
 const liner=[part('lining-front','Перед подкладки','lining',2,true,liningFront,grainFront,[],'1,2 · край молнии 1,5; короче верха на 2,5 см'),part('lining-back','Спинка подкладки','lining',1,false,liningBack,grainBack,[],'1,2 см; короче верха на 2,5 см'),part('lining-sleeve','Рукав подкладки','lining',2,true,ls,grainSleeve,[],'1,2 см; короче верха на 1,5 см'),part('lining-hood','Капюшон подкладки','lining',2,true,hl.geometry,grainHood,[markPoint('стык с молнией',[0,p.hoodHeight]),markPoint('середина спинки',[hl.base,p.hoodHeight-1])],'1,2 см')];
 const audit={frontArm,backArm,armholeTotal:frontArm+backArm,sleeveCapFront:ss.lengths.capFront,sleeveCapBack:ss.lengths.capBack,capEase:(ss.lengths.capFront+ss.lengths.capBack)-(frontArm+backArm),capFrontError:Math.abs(ss.lengths.capFront-sd.frontTarget),capBackError:Math.abs(ss.lengths.capBack-sd.backTarget),shoulderMismatch:Math.abs(shellFront.lengths.shoulder-shellBack.lengths.shoulderR),sideMismatch:Math.abs(shellFront.lengths.side-shellBack.lengths.sideR),sleeveSideMismatch:Math.abs(ss.lengths.sideFront-ss.lengths.sideBack),neckHalf:halfNeck,hoodNeckMismatch:Math.abs(hs.geometry.lengths.neck-halfNeck),liningHoodNeckMismatch:Math.abs(hl.geometry.lengths.neck-halfNeck),linerArmMismatch:Math.abs(liningFront.lengths.arm+liningBack.lengths.armR-(ls.lengths.capFront+ls.lengths.capBack)+.8)};
 if(['capFrontError','capBackError','shoulderMismatch','sideMismatch','sleeveSideMismatch','hoodNeckMismatch','liningHoodNeckMismatch','linerArmMismatch'].some(k=>audit[k]>.05))fail('Сопряжение швов не подтверждено цифровым контуром');
 return {version:'adult-jacket-draft-v1',params:p,girth,actualChestEase:girth-p.chest,actualHipEase:girth-p.hip,zipOpening:l-fd,capHeight:sd.h,pocketPosition:{x:pocketX,y:pocketY},shell,liner,audit,draftOnly:true,physicalFitVerified:false,productionReady:false};
}
function orientPart(p,flip=false){const map=q=>[q[1],flip?-q[0]:q[0]],cut=p.cut.map(map),b=polygonBounds(cut),norm=q=>[q[0]-b.minX,q[1]-b.minY],transform=q=>norm(map(q));return {cut:cut.map(norm),seam:p.seam.map(transform),grain:p.grain.map(transform),marks:p.marks.map(m=>m.type==='line'?{...m,points:m.points.map(transform)}:{...m,point:transform(m.point)}),length:b.maxX-b.minX,width:b.maxY-b.minY,area:polygonArea(p.cut)};}
function instances(parts){return parts.flatMap(p=>Array.from({length:p.quantity},(_,i)=>{const flip=p.mirrored&&i%2===1;return {...orientPart(p,flip),id:p.id+'-'+(i+1),partId:p.id,label:p.label+' '+(i+1)+'/'+p.quantity,flip}}));}
function rectanglePlacement(list,width){const placed=[];for(const item of list){const xs=[MARKER_EDGE_CM,...placed.map(o=>o.x+o.length+MARKER_GAP_CM)],ys=[MARKER_EDGE_CM,...placed.map(o=>o.y+o.width+MARKER_GAP_CM)];let best=null;for(const x of xs)for(const y of ys){if(y+item.width+MARKER_EDGE_CM>width+EPS)continue;const clashes=placed.some(o=>x<o.x+o.length+MARKER_GAP_CM-EPS&&x+item.length+MARKER_GAP_CM>o.x+EPS&&y<o.y+o.width+MARKER_GAP_CM-EPS&&y+item.width+MARKER_GAP_CM>o.y+EPS);if(clashes)continue;const end=Math.max(x+item.length,...placed.map(o=>o.x+o.length));const score=[end,x,y];if(!best||score[0]<best.score[0]-EPS||(Math.abs(score[0]-best.score[0])<EPS&&(score[1]<best.score[1]-EPS||(Math.abs(score[1]-best.score[1])<EPS&&score[2]<best.score[2]))))best={x,y,score};}if(!best)return null;placed.push({...item,x:best.x,y:best.y});}return placed;}
export function planJacketMarker(parts,widthCm,tableWidthCm=180){
 if(!Number.isFinite(widthCm)||widthCm<75||widthCm>tableWidthCm||tableWidthCm>180||!Array.isArray(parts)||!parts.length)fail('Рабочая ширина полотна должна быть 75–180 см и не больше ширины стола.');
 const input=instances(parts);if(input.some(p=>p.width+2*MARKER_EDGE_CM>widthCm+EPS))fail('Деталь не помещается по ширине с отступом 1 см.');
 const orders=[input,[...input].sort((a,b)=>b.length-a.length||b.width-a.width),[...input].sort((a,b)=>b.width-a.width||b.length-a.length),[...input].sort((a,b)=>b.length*b.width-a.length*a.width),[...input].sort((a,b)=>b.area-a.area)];
 const solutions=orders.map(o=>rectanglePlacement(o,widthCm)).filter(Boolean);if(!solutions.length)fail('Раскладка не построена');const end=o=>Math.max(...o.map(p=>p.x+p.length))+MARKER_EDGE_CM;solutions.sort((a,b)=>end(a)-end(b));
 const lengthCm=Math.ceil(end(solutions[0])*10-EPS)/10;
 const placed=solutions[0].map(o=>{const at=q=>[q[0]+o.x,q[1]+o.y];return {...o,cut:o.cut.map(at),seam:o.seam.map(at),grain:o.grain.map(at),marks:o.marks.map(m=>m.type==='line'?{...m,points:m.points.map(at)}:{...m,point:at(m.point)})}});
 let minimumGap=Infinity,edgeGap=Infinity;for(let i=0;i<placed.length;i++){const a=placed[i],b=polygonBounds(a.cut);if(selfCrossings(a.cut).length)fail('Контур пересекается');edgeGap=Math.min(edgeGap,b.minX,b.minY,lengthCm-b.maxX,widthCm-b.maxY);for(let j=0;j<i;j++)minimumGap=Math.min(minimumGap,polygonGap(a.cut,placed[j].cut));}
 if(minimumGap<MARKER_GAP_CM-EPS||edgeGap<MARKER_EDGE_CM-EPS)fail('Проверка зазоров раскладки не прошла');const areaCm2=placed.reduce((s,p)=>s+p.area,0),fabricAreaM2=widthCm*lengthCm/10000;
 return {status:'checked-draft',widthCm,lengthCm,fabricAreaM2,cutAreaM2:areaCm2/10000,utilization:areaCm2/(lengthCm*widthCm),pieces:placed,minimumGap,edgeGap,oneLayer:true,grainDirection:'all-forward',draftOnly:true,productionReady:false};
}
const xml=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const points=p=>p.map(([a,b])=>`${a.toFixed(4)},${b.toFixed(4)}`).join(' ');
export function jacketMarkerSvg(marker,material){if(marker.status!=='checked-draft')fail('Раскладка не проверена');const {widthCm:w,lengthCm:l}=marker,lines=[`<svg xmlns="http://www.w3.org/2000/svg" width="${l}cm" height="${w+14}cm" viewBox="0 0 ${l} ${w+14}"><title>${xml(material)} — черновик куртки, 1:1</title><rect x="0" y="0" width="${l}" height="${w}" fill="white" stroke="#333" stroke-width=".08"/>`];
 for(const p of marker.pieces){const mid=[(p.grain[0][0]+p.grain[1][0])/2,(p.grain[0][1]+p.grain[1][1])/2],size=Math.min(1.5,p.width*.25);lines.push(`<polygon points="${points(p.cut)}" fill="none" stroke="#111" stroke-width=".09"/><polygon points="${points(p.seam)}" fill="none" stroke="#555" stroke-width=".06" stroke-dasharray=".4 .3"/><polyline points="${points(p.grain)}" stroke="#18697e" fill="none" stroke-width=".1"/><text x="${mid[0]}" y="${mid[1]-1}" font-size="${size}" text-anchor="middle">${xml(p.label)}</text>`);for(const m of p.marks){if(m.type==='line')lines.push(`<polyline points="${points(m.points)}" fill="none" stroke="#777" stroke-width=".08" stroke-dasharray=".25 .25"/>`);else lines.push(`<circle cx="${m.point[0]}" cy="${m.point[1]}" r=".22" fill="none" stroke="#333" stroke-width=".07"/>`);}}
 lines.push(`<rect x="1" y="${w+1}" width="10" height="10" fill="none" stroke="#111" stroke-width=".07"/><text x="13" y="${w+4}" font-size="1.5">100 x 100 mm · печать 100% · черновик</text><text x="13" y="${w+7}" font-size="1.3">Долевая вдоль длины, линия реза сплошная, линия шва пунктир.</text><text x="13" y="${w+10}" font-size="1.3">Примерка и усадка не проверены. Не запускать серию.</text></svg>`);return lines.join('');}
