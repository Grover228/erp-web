import argparse,json,base64,hashlib,io
from pathlib import Path
from PIL import Image
import numpy as np
parser=argparse.ArgumentParser(description='Compare CDN-rehosted JPEG slides with the original uploaded files; outputs JSON evidence only.')
parser.add_argument('--metadata',required=True,type=Path,help='JSON list of captures: brand, id, position, url, sha256, path to base64 bytes')
parser.add_argument('--source-root',required=True,type=Path,help='Root containing brand/brand-01.jpg etc.')
args=parser.parse_args()
meta=json.loads(args.metadata.read_text())
def grid(raw):
 im=Image.open(io.BytesIO(raw)).convert('RGB'); w,h=im.size
 if min(w,h)<100 or w*h>25000000:raise ValueError('invalid dimensions')
 ar=np.asarray(im,dtype=np.float32)
 xs=np.floor((np.arange(32)[:,None]+(np.arange(3)+.5)/3)*w/32).astype(int)
 ys=np.floor((np.arange(48)[:,None]+(np.arange(3)+.5)/3)*h/48).astype(int)
 out=ar[ys[:,None,:,None],xs[None,:,None,:],:].mean(axis=(2,3)).ravel()
 return w/h,out,im.size
def diff(a,b):
 if abs(a[0]/b[0]-1)>.015:return (255.,1.)
 d=np.abs(a[1]-b[1])
 return (float(d.mean()),float((d>25).mean()))
results=[]
for brand in sorted({x['brand'] for x in meta}):
 rows=sorted([v for v in meta if v['brand']==brand],key=lambda v:v['position'])
 if not rows or [r['position'] for r in rows]!=list(range(1,len(rows)+1)):raise ValueError('non-contiguous positions')
 source_bytes=[(args.source_root/brand/f'{brand}-{i:02d}.jpg').read_bytes() for i in range(1,len(rows)+1)]
 src=[grid(raw) for raw in source_bytes]
 actual=[]
 for r in rows:
  raw=base64.b64decode(Path(r['path']).read_text())
  assert hashlib.sha256(raw).hexdigest()==r['sha256']
  actual.append(grid(raw))
 scores=[]
 for i,a in enumerate(actual):
  mean,large=diff(src[i],a)
  other=min([255.]+[diff(src[j],a)[0] for j in range(len(src)) if j!=i])
  scores.append({'position':i+1,'mean':round(mean,4),'largeFraction':round(large,6),'other':round(other,4),'match':mean<=5 and large<=.05 and other-mean>=3,'source_size':src[i][2],'remote_size':a[2],'remote_sha256':rows[i]['sha256'],'source_sha256':hashlib.sha256(source_bytes[i]).hexdigest()})
 results.append({'brand':brand,'request_id':rows[0]['id'],'matches':all(s['match'] for s in scores),'scores':scores,'urls':[r['url'] for r in rows]})
print(json.dumps(results))
