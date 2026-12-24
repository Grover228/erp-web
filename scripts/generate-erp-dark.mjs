import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import postcss from "postcss";

const scope = 'html[data-erp-theme="dark"]';
const walk = path => readdirSync(path,{withFileTypes:true}).flatMap(e=> e.isDirectory()?walk(join(path,e.name)):[join(path,e.name)]);
const sources = walk("src").filter(f => /\.(tsx|css)$/.test(f) && !f.includes("/theme/") && !/backup|test1|_07_05/i.test(f));
const hexRE = /#[a-fA-F0-9]{6}\b|#[a-fA-F0-9]{3}\b/g;
function rgb(hex) {
  if(hex === "white") return [255,255,255];
  if(hex === "black") return [0,0,0];
  const s=hex.slice(1); return (s.length===3?s.split("").map(n=>n+n).join(""):s).match(/../g).map(x=>parseInt(x,16));
}
function hsl(hex) {
  let [r,g,b]=rgb(hex).map(n=>n/255), max=Math.max(r,g,b),min=Math.min(r,g,b), d=max-min,l=(max+min)/2;
  if(!d) return [0,0,l];
  const h=(max===r?((g-b)/d+6)%6:max===g?(b-r)/d+2:(r-g)/d+4)*60;
  return [h,d/(1-Math.abs(2*l-1)),l];
}
function hueGroup(h) { return h<18||h>=335?"red":h<65?"orange":h<165?"green":h<255?"blue":h<290?"purple":"pink"; }
const bgTint={red:"#3b242a",orange:"#392d20",green:"#18332b",blue:"#1a3047",purple:"#2c2843",pink:"#36263c"};
const neutralText=new Set(["#0f172a","#111827","#14213a","#172337","#172945","#101828","#334155","#344054","#475569","#475467","#526777","#64748b","#667085","#6b7280","#627583","#607583","#98a2b3","#94a3b8","#17212e","#253d48","#183b49","#374151","#1f2937","#0b1220","#1e293b","#212529","#111","#222","#333","#555","#666","#777","#888"]);
const fgTint={red:"#fda4af",orange:"#f4c47a",green:"#91e5ac",blue:"#9abeff",purple:"#c7b7fc",pink:"#eab6e8"};
const borderTint={red:"#73505a",orange:"#776044",green:"#426b55",blue:"#405a7a",purple:"#605477",pink:"#6a4c6d"};
function mapColor(hex, kind) {
  const [h,s,l]=hsl(hex.toLowerCase()), group=hueGroup(h);
  if(kind==="background") {
    // Preserve established dark surfaces, strong semantic/brand actions and charts.
    if(l<.78) {
      const action={"#16a34a":"#167344","#22c55e":"#177345","#0284c7":"#075d91","#0ea5e9":"#075d91","#f59e0b":"#926018","#ef4444":"#bc303d","#3b82f6":"#245fc5"};
      return action[hex.toLowerCase()]||hex;
    }
    return s<.28 ? (l>.97?"#182332":"#202e3e") : bgTint[group];
  }
  if(kind==="color") {
    if(l>=.67) return hex;
    if(s<.36||neutralText.has(hex.toLowerCase())) return l<.24?"#e4ebf5":"#a8b8cb";
    return fgTint[group];
  }
  if(kind==="border") {
    if(l<.55) return hex;
    return s<.30?"#43556b":borderTint[group];
  }
  return hex;
}
const isColorProp=p=>p==="color"||p==="background"||p==="background-color"||/^(border|outline)(-(top|right|bottom|left))?(-color)?$/.test(p);
const propKind=p=>p==="color"?"color":p.startsWith("background")?"background":"border";
const mapValue=(value,prop)=>value.replace(hexRE,h=>mapColor(h,propKind(prop))).replace(/\b(?:white|black)\b/g,c=>mapColor(c,propKind(prop)));
const rules=new Map();
const add=(selector,prop,value)=>{const key=prop+":"+value; if(!rules.has(key))rules.set(key,new Set());rules.get(key).add(selector);};
const serialColor=h=>h==="white"||h==="black"?[h, "rgb("+rgb(h).join(", ")+")"]:["rgb("+rgb(h).join(", ")+")",h.toLowerCase()];
const literalValues=new Set();
const gradients=new Set();
const borders=new Set();
// Scan source literals, not user data; selectors use CSSOM serialization on Android.
for(const f of sources.filter(f=>f.endsWith(".tsx"))) {
  const code=readFileSync(f,"utf8");
  for(const h of code.match(hexRE)||[])literalValues.add(h.toLowerCase());
  for(const m of code.matchAll(/["'](linear-gradient\([^"'\n]+\))["']/g)) gradients.add(m[1]);
  for(const m of code.matchAll(/["'](\d+(?:\.\d+)?px\s+(?:solid|dashed|dotted)\s+(?:#[a-fA-F0-9]{3,6}|white|black))["']/g)) borders.add(m[1]);
}
literalValues.add("white");literalValues.add("black");
const match=(property, value)=> ["[style^="+JSON.stringify(property+": "+value)+"]","[style*="+JSON.stringify("; "+property+": "+value)+"]"].map(s=>scope+" "+s+":not([data-erp-color-swatch])");
for(const h of literalValues){
  for(const [prop,kind] of [["color","color"],["background","background"],["background-color","background"],["border-color","border"]]) {
    const mapped=mapColor(h,kind); if(mapped===h)continue;
    for(const serial of serialColor(h))for(const sel of match(prop,serial))add(sel,prop==="background"?"background-color":prop,mapped+" !important");
  }
}
for(const b of borders) {
  const h=b.split(/\s+/).at(-1).toLowerCase(), mapped=mapColor(h,"border"); if(mapped===h)continue;
  for(const serial of serialColor(h)) {
    const val=b.replace(/[^\s]+$/,serial);
    for(const property of ["border","border-top","border-right","border-bottom","border-left","outline"]) {
      for(const sel of match(property,val))add(sel,property+"-color",mapped+" !important");
    }
  }
}
for(const grad of gradients) {
  const mapped=mapValue(grad,"background"); if(mapped===grad)continue;
  const normalized=grad.replace(/\s*,\s*/g,", ").replace(hexRE,h=>"rgb("+rgb(h).join(", ")+")");
  // CSSOM drops the default 180deg angle when it serializes gradients.
  for (const variant of new Set([normalized, normalized.replace(/^linear-gradient\(180deg, /,"linear-gradient(")])) {
    for(const sel of match("background",variant))add(sel,"background-image",mapped+" !important");
    for(const sel of match("background-image",variant))add(sel,"background-image",mapped+" !important");
  }
}
// Custom stylesheets also contain color literals. Clone only their color
// declarations into a scoped screen-only override; no layout rules copied.
function scoped(sel) {
  if(sel===":root"||sel==="html")return scope;
  return scope+" "+sel;
}
function cloneCss(node) {
  let out="";
  for(const child of node.nodes||[]) {
    if(child.type==="rule"){
      if(child.selector.includes("::selection"))continue;
      const decls=[];
      for(const d of child.nodes||[])if(d.type==="decl"&&isColorProp(d.prop)) {
        const mapped=mapValue(d.value,d.prop);
        if(mapped!==d.value)decls.push(d.prop+":"+mapped+(d.important?" !important":"")+";");
      }
      if(decls.length)out+=child.selectors.map(scoped).join(",")+"{"+decls.join("")+"}\n";
    }else if(child.type==="atrule"&&child.name==="media"&&!/print/.test(child.params)){
      const body=cloneCss(child);if(body)out+="@media "+child.params+"{\n"+body+"}\n";
    }
  }
  return out;
}
let css="/* Generated by scripts/generate-erp-dark.mjs. Legacy inline and module CSS color overrides. */\n@media screen {\n";
for(const [key,selectors] of rules){const sep=key.indexOf(":");css+=[...selectors].join(",\n")+"{"+key.slice(0,sep)+":"+key.slice(sep+1)+";}\n";}
for(const f of sources.filter(f=>f.endsWith(".css")))css+=cloneCss(postcss.parse(readFileSync(f,"utf8")));
css+="}\n";
writeFileSync("src/theme/legacy-dark.generated.css",css);
console.log("Dark compatibility palette:",literalValues.size,"colors,",gradients.size,"gradients,",borders.size,"borders");
