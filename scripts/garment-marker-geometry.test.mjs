import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {resolve} from "node:path";
import {selfCrossings,prepareTrialPattern,polygonGap,gradeAudit,planMarker,markerSvg,MIN_GAP_CM} from "../src/pages/constructor/markerGeometry.mjs";
import {verifyBundleBytes} from "../src/pages/constructor/constructorData.mjs";
import {buildPatternPdf} from "../src/pages/constructor/patternPrint.mjs";
const square=[[0,0],[1,0],[1,1],[0,1]],bow=[[0,0],[1,1],[0,1],[1,0]];
test("crossing and clearance geometry rejects overlap, containment and touching",()=>{assert.equal(selfCrossings(square).length,0);assert.equal(selfCrossings(bow).length,1);assert.equal(polygonGap(square,square.map(([x,y])=>[x+1,y])),0);assert.equal(polygonGap(square,square.map(([x,y])=>[x+.5,y+.5])),0);assert.equal(polygonGap(square,square.map(([x,y])=>[x*0.5+.25,y*.5+.25])),0);assert.ok(Math.abs(polygonGap(square,square.map(([x,y])=>[x+1.6,y]))-.6)<1e-8);});
test("unexpected cut or seam crossing is never repaired silently",()=>{const p={front:{cut:bow,seam:square},back:{cut:square,seam:square},sleeve:{cut:square,seam:square}};assert.throws(()=>prepareTrialPattern(p),/Unexpected cut crossing/);assert.throws(()=>prepareTrialPattern({...p,front:{cut:square,seam:square},back:{cut:bow,seam:square}}),/Unrecognized/);assert.throws(()=>prepareTrialPattern({...p,front:{cut:square,seam:bow}}),/Seam crosses/);});
if(process.env.GARMENT_BUNDLE_TEST_PATH)test("exact original curves, V3 repair, graded seams, complete marker and 1:1 artifacts",async()=>{
 const bundle=await verifyBundleBytes(Uint8Array.from(readFileSync(process.env.GARMENT_BUNDLE_TEST_PATH)).buffer);
 const out=process.env.GARMENT_LAYOUT_OUTPUT_DIR;if(out)mkdirSync(out,{recursive:true,mode:0o700});
 for(const [h,p] of Object.entries(bundle.patterns)){
  const raw=JSON.stringify(p),checked=prepareTrialPattern(p),g=gradeAudit(p);
  assert.equal(checked.repairs.length,2);assert.equal(checked.revision,"neckline-trim-v3");assert.equal(selfCrossings(checked.pattern.back.cut).length,0);assert.equal(JSON.stringify(p),raw);
  assert.equal(checked.pattern.back.seam,p.back.seam);assert.equal(checked.pattern.front,p.front);assert.equal(checked.pattern.sleeve,p.sleeve);
  for(const q of checked.repairs){assert.ok(q.maxDeviation<.13);assert.ok(Math.abs(q.allowance-.7)<1e-6);}
  assert.ok(Math.max(g.armMismatch,g.shoulderMismatch,g.sideMismatch,g.sleeveSideMismatch)<1e-8);
  const marker=planMarker(p,h,100);assert.equal(marker.status,"verified-draft");assert.equal(marker.count,8);assert.equal(marker.used,{"110":208,"116":216,"122":228}[h]);assert.ok(marker.minimumGap>=MIN_GAP_CM-1e-8);assert.ok(marker.edgeGap>=MIN_GAP_CM-1e-8);assert.equal(marker.pieces.length,4);assert.equal(marker.blocks,4);
  const svg=markerSvg(marker);assert.match(svg,/width="230cm" height="112cm" viewBox="0 0 230 112"/);assert.match(svg,/width="10" height="10"/);assert.equal((svg.match(/<polygon /g)||[]).length,16);
  if(h==="122"){assert.equal(planMarker(p,h,99).status,"blocked");assert.throws(()=>markerSvg(planMarker(p,h,99)),/Unverified/);}
  if(h==="116"){assert.equal(planMarker(p,h,98).status,"verified-draft");assert.equal(planMarker(p,h,97).status,"blocked");}
  if(out){const pdf=buildPatternPdf(checked.pattern,h,checked.revision);writeFileSync(resolve(out,`trial-${h}-v3.pdf`),pdf.bytes,{mode:0o600});writeFileSync(resolve(out,`marker-${h}-v3.svg`),svg,{mode:0o600});writeFileSync(resolve(out,`audit-${h}.json`),JSON.stringify({height:h,grade:g,marker,repairs:checked.repairs,corrected:checked.pattern}),{mode:0o600});}
 }
});
