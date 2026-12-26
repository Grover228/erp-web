// Computational checks and generic grain-preserving layout recipes.
// Runtime input is the private verified bundle; no production pattern coordinates are embedded.
const EPS=1e-8;
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
const area=p=>Math.abs(p.reduce((s,a,i)=>s+cross(a,p[(i+1)%p.length]),0))/2;
export function polygonBounds(p){return {minX:Math.min(...p.map(q=>q[0])),minY:Math.min(...p.map(q=>q[1])),maxX:Math.max(...p.map(q=>q[0])),maxY:Math.max(...p.map(q=>q[1]))};}
function properCross(a,b,c,d){const r=sub(b,a),s=sub(d,c),den=cross(r,s);if(Math.abs(den)<EPS)return null;const ca=sub(c,a),t=cross(ca,s)/den,u=cross(ca,r)/den;if(t<=EPS||t>=1-EPS||u<=EPS||u>=1-EPS)return null;return [a[0]+t*r[0],a[1]+t*r[1]];}
function pointSegment(p,a,b){const v=sub(b,a),w=sub(p,a),l=v[0]*v[0]+v[1]*v[1];if(l<EPS)return distance(p,a);const t=Math.max(0,Math.min(1,(w[0]*v[0]+w[1]*v[1])/l));return distance(p,[a[0]+t*v[0],a[1]+t*v[1]]);}
function perimeterDistance(p,points){return Math.min(...points.map((q,i)=>pointSegment(p,q,points[(i+1)%points.length])));}
export function selfCrossings(points){
 const out=[];for(let i=0;i<points.length;i++)for(let j=i+2;j<points.length;j++){if(i===0&&j===points.length-1)continue;const q=properCross(points[i],points[(i+1)%points.length],points[j],points[(j+1)%points.length]);if(q)out.push({i,j,point:q});}return out;
}
const almost=(a,b,tol=1e-7)=>Math.abs(a-b)<=tol;
export function prepareTrialPattern(pattern){
 for(const key of ["front","back","sleeve"]){if(!pattern?.[key]?.cut||!pattern[key].seam)throw Error("Missing exact draft contour");if(selfCrossings(pattern[key].seam).length)throw Error("Seam crosses itself");}
 if(selfCrossings(pattern.front.cut).length||selfCrossings(pattern.sleeve.cut).length)throw Error("Unexpected cut crossing");
 const raw=pattern.back.cut,found=selfCrossings(raw);
 if(found.length===0)return {pattern,repairs:[],revision:"original-no-crossings"};
 // Only the two proven mirrored tiny neckline offset loops may be shortened.
 // Refuse any different topology, seam or large change; preserve the original object and all other vertices.
 if(raw.length!==122||found.length!==2||found[0].i!==23||found[0].j!==28||found[1].i!==93||found[1].j!==98||!almost(found[0].point[0],-found[1].point[0])||!almost(found[0].point[1],found[1].point[1]))throw Error("Unrecognized cut crossing");
 const repairs=found.map(q=>{const loop=[q.point,...raw.slice(q.i+1,q.j+1)],maxDeviation=Math.max(...loop.map(p=>distance(p,q.point))),loopArea=area(loop),allowance=perimeterDistance(q.point,pattern.back.seam);
  if(loopArea>.005||maxDeviation>.13||Math.abs(allowance-.7)>.01)throw Error("Neckline repair outside verified tolerance");
  return {...q,loopArea,maxDeviation,allowance};});
 const cut=[];let k=0;for(let i=0;i<raw.length;i++){cut.push(raw[i]);if(k<repairs.length&&i===repairs[k].i){cut.push(repairs[k].point);i=repairs[k].j;k++;}}
 if(selfCrossings(cut).length)throw Error("Remaining cut crossing");
 const old=polygonBounds(raw),now=polygonBounds(cut);if(Object.keys(old).some(key=>!almost(old[key],now[key])))throw Error("Cut bounds changed");
 return {pattern:{...pattern,back:{...pattern.back,cut}},repairs,revision:"neckline-trim-v3"};
}
function inside(p,poly){let inside=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if(((a[1]>p[1])!==(b[1]>p[1]))&&(p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0]))inside=!inside;}return inside;}
function segmentGap(a,b,c,d){if(properCross(a,b,c,d))return 0;return Math.min(pointSegment(a,c,d),pointSegment(b,c,d),pointSegment(c,a,b),pointSegment(d,a,b));}
export function polygonGap(a,b){
 if(inside(a[0],b)||inside(b[0],a))return 0;
 let min=Infinity;
 for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++){const v=segmentGap(a[i],a[(i+1)%a.length],b[j],b[(j+1)%b.length]);if(v<min)min=v;if(min<EPS)return 0;}
 return min;
}
function orientation(points,halfTurn=false){
 // Raw vertical axis follows the grain; fabric length is the horizontal marker axis.
 const p=points.map(([x,y])=>halfTurn?[-y,-x]:[y,x]),b=polygonBounds(p);
 return {points:p.map(([x,y])=>[x-b.minX,y-b.minY]),length:b.maxX-b.minX,width:b.maxY-b.minY,halfTurn};
}
const place=(key,o,x,y)=>({key,halfTurn:o.halfTurn,points:o.points.map(([a,b])=>[a+x,b+y])});
export function gradeAudit(pattern){
 const len=p=>p.slice(1).reduce((sum,q,i)=>sum+distance(p[i],q),0);
 const f=pattern.front.seam,b=pattern.back.seam,s=pattern.sleeve.seam;
 if(f.length!==122||b.length!==122||s.length!==61)throw Error("Unrecognized grading topology");
 const armFront=len(f.slice(30,60)),armBack=len(b.slice(30,60));
 const capR=len(s.slice(0,30)),capL=len([...s.slice(32),s[0]]);
 return {armFront,armBack,capR,capL,armMismatch:Math.abs(armFront+armBack-capR-capL),shoulderMismatch:Math.abs(distance(f[29],f[30])-distance(b[29],b[30])),sideMismatch:Math.abs(distance(f[59],f[60])-distance(b[59],b[60])),sleeveSideMismatch:Math.abs(distance(s[29],s[30])-distance(s[31],s[32]))};
}
export const TABLE_LENGTH_CM=230, MIN_GAP_CM=.6, TUBE_LAYERS=2;
const stripByHeight={"110":52,"116":54,"122":57};
export function planMarker(input,height,widthCm=100){
 if(!Object.hasOwn(stripByHeight,height)||!Number.isFinite(widthCm)||widthCm<90||widthCm>100)throw Error("Invalid marker dimensions");
 const corrected=prepareTrialPattern(input),p=corrected.pattern,strip=stripByHeight[height],front=orientation(p.front.cut),back=orientation(p.back.cut,height!=="110"),sleeve=orientation(p.sleeve.cut),sleeveTurn=orientation(p.sleeve.cut,true);
 let pieces;
 if(height==="110"){
  const frontY=.6,backY=frontY+front.width+MIN_GAP_CM,sleeveY=backY+back.width+MIN_GAP_CM;
  pieces=[place("front",front,1,frontY),place("back",back,1,backY),place("sleeve",sleeve,1,sleeveY),place("sleeve",sleeve,1+sleeve.length+MIN_GAP_CM,sleeveY)];
 }else{
  // General two-edge nesting recipe based on actual contour bounds, not stored private positions.
  const y=.6,edge=front.width+y;
  pieces=[place("front",front,1.6,y),place("back",back,strip-back.length-2.5,widthCm-back.width-.8),place("sleeve",sleeve,strip-sleeve.length-5,edge+1.2),place("sleeve",sleeveTurn,1.8,edge-2.9)];
 }
 const bounds=pieces.map(x=>polygonBounds(x.points)),edgeGap=Math.min(...bounds.flatMap(b=>[b.minX,b.minY,strip-b.maxX,widthCm-b.maxY]));
 let pairGap=Infinity;for(let i=0;i<pieces.length;i++)for(let j=i+1;j<pieces.length;j++)pairGap=Math.min(pairGap,polygonGap(pieces[i].points,pieces[j].points));
 const safe=edgeGap>=MIN_GAP_CM-EPS&&pairGap>=MIN_GAP_CM-EPS,blocks=Math.floor(TABLE_LENGTH_CM/strip),used=blocks*strip;
 const areaPerStrip=pieces.reduce((sum,x)=>sum+area(x.points),0);
 return {status:safe?"verified-draft":"blocked",height,tableLength:TABLE_LENGTH_CM,widthCm,strip,blocks,used,remainder:TABLE_LENGTH_CM-used,count:blocks*TUBE_LAYERS,perShirt:strip/TUBE_LAYERS,minimumGap:Math.max(0,pairGap),edgeGap,utilization:areaPerStrip/(strip*widthCm),pieces,repairs:corrected.repairs};
}
export function markerSvg(marker){
 if(marker.status!=="verified-draft")throw Error("Unverified marker");
 const {tableLength,widthCm,strip,blocks,pieces,height}=marker;
 const colors={front:"#d9e8ef",back:"#dcebdd",sleeve:"#f4d9b3"};
 const pointString=points=>points.map(([x,y])=>`${x.toFixed(5)},${y.toFixed(5)}`).join(" ");
 const out=[`<svg xmlns="http://www.w3.org/2000/svg" width="${tableLength}cm" height="${widthCm+12}cm" viewBox="0 0 ${tableLength} ${widthCm+12}"><title>STREETSTREAM trial marker ${height} - 1:1</title><rect x="0" y="0" width="${tableLength}" height="${widthCm}" fill="white" stroke="#222" stroke-width=".08"/>`];
 for(let i=0;i<blocks;i++){
  if(i>0)out.push(`<path d="M${i*strip} 0V${widthCm}" stroke="#666" stroke-width=".08" stroke-dasharray=".6 .5"/>`);
  for(const piece of pieces){const pts=piece.points.map(([x,y])=>[x+i*strip,y]),b=polygonBounds(pts);out.push(`<polygon points="${pointString(pts)}" fill="${colors[piece.key]}" fill-opacity=".25" stroke="#222" stroke-width=".09"/><text x="${((b.minX+b.maxX)/2).toFixed(5)}" y="${((b.minY+b.maxY)/2).toFixed(5)}" text-anchor="middle" font-size="1.4" fill="#333">${piece.key.toUpperCase()}</text>`);}
 }
 out.push(`<rect x="1" y="${widthCm+1}" width="10" height="10" fill="none" stroke="#111" stroke-width=".07"/><text x="13" y="${widthCm+4}" font-size="1.6">100 x 100 mm - print actual size 100%</text><text x="13" y="${widthCm+7}" font-size="1.4">Trial marker - two tube layers - not approved production</text></svg>`);
 return out.join("");
}
