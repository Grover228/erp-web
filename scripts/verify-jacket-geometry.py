"""Independent optional Shapely audit (pip install shapely locally). Reads generated data only; no ERP calls."""
import json,subprocess,math
from pathlib import Path
from shapely.geometry import Polygon,box,LineString,Point
root=Path(__file__).resolve().parents[1]
script='''import {buildJacketDraft,planJacketMarker,JACKET_DEFAULTS} from './src/pages/constructor/jacketDraft.mjs';
const variants=[['default',JACKET_DEFAULTS],['chest-102',{...JACKET_DEFAULTS,chest:102}]];
const results=variants.map(([name,input])=>{const d=buildJacketDraft(input);const markers=[120,150,180].flatMap(w=>[['shell',d.shell],['lining',d.liner]].map(([material,parts])=>({material,...planJacketMarker(parts,w)})));return {name,d,markers};});console.log(JSON.stringify(results));'''
data=json.loads(subprocess.check_output(['node','--input-type=module','-e',script],cwd=root,text=True))
summary=[]
for v in data:
 for p in v['d']['shell']+v['d']['liner']:
  cut,seam=Polygon(p['cut']),Polygon(p['seam']);assert cut.is_valid and seam.is_valid and cut.buffer(1e-7).covers(seam),p['id']
  assert cut.area+1e-7>=seam.area
  assert seam.buffer(1e-7).covers(LineString(p['grain'])),p['id']
  for m in p['marks']:
   shape=LineString(m['points']) if m['type']=='line' else Point(m['point'])
   assert cut.buffer(1e-6).covers(shape),(v['name'],p['id'],m['label'])
 for m in v['markers']:
  p=[Polygon(x['cut']) for x in m['pieces']];boundary=box(0,0,m['lengthCm'],m['widthCm']);g=min(a.distance(b) for i,a in enumerate(p) for b in p[:i]);e=min(a.distance(boundary.boundary) for a in p)
  assert len(p)==(15 if m['material']=='shell' else 7)
  assert all(a.is_valid and boundary.covers(a) for a in p)
  assert all(a.intersection(b).area<1e-8 for i,a in enumerate(p) for b in p[:i]);assert g>=.7-1e-6 and e>=1-1e-6
  assert math.isclose(sum(a.area for a in p)/10000,m['cutAreaM2'],abs_tol=1e-9)
  summary.append({'variant':v['name'],'material':m['material'],'width_cm':m['widthCm'],'length_cm':m['lengthCm'],'pieces':len(p),'gap_cm':g,'edge_cm':e,'cut_area_m2':m['cutAreaM2'],'fabric_area_m2':m['fabricAreaM2']})
print(json.dumps(summary,ensure_ascii=False,indent=2))
