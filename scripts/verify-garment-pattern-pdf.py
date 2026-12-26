"""Optional independent vector check (PyMuPDF). Private source/output paths are supplied by the caller."""
import argparse,json,math
from pathlib import Path
import fitz
MM=72/25.4
parser=argparse.ArgumentParser()
parser.add_argument("--bundle",required=True,type=Path)
parser.add_argument("--sources",required=True,type=Path)
parser.add_argument("--generated",required=True,type=Path)
a=parser.parse_args()
data=json.loads(a.bundle.read_text())["patterns"]
def coord_error(actual,source):
    assert len(actual)==len(source)
    dx=actual[0][0]-source[0][0]*10;dy=actual[0][1]-source[0][1]*10
    return max(math.hypot(x*10+dx-u,y*10+dy-v) for (x,y),(u,v) in zip(source,actual))
def paths(page):
    return sorted(page.get_drawings(),key=lambda z:len(z["items"]),reverse=True)[:2]
def coords(path):
    return [(p[1].x/MM,p[1].y/MM) for p in path["items"]]
def calibration_line(page):
    assert any(abs(d["rect"].width/MM-100)<0.001 and abs(d["rect"].height/MM)<0.001 for d in page.get_drawings())
for h in ("110","116","122"):
    source_name=f"streetstream_tshirt_{h}"+("_v2" if h=="122" else "")+"_A4_1to1.pdf"
    original=fitz.open(a.sources/source_name)
    generated=fitz.open(a.generated/f"generated-{h}.pdf")
    assert len(generated)==(17 if h=="122" else 13)
    assert all(abs(p.rect.width/MM-210)<0.001 and abs(p.rect.height/MM-297)<0.001 for p in generated)
    square=generated[0].get_drawings()[0]["rect"]
    assert abs(square.width/MM-100)<0.001 and abs(square.height/MM-100)<0.001
    e_source=e_generated=0;seen=0
    for k,ru,en in (("front","Перед","FRONT"),("back","Спинка","BACK"),("sleeve","Рукав","SLEEVE")):
        oldpage=next(pg for pg in original if ru in pg.get_text().splitlines()[0])
        calibration_line(oldpage)
        for dr,t in zip(paths(oldpage),("cut","seam")):
            e_source=max(e_source,coord_error(coords(dr),data[h][k][t]))
        for pg in generated:
            if en not in pg.get_text().splitlines()[0]:continue
            seen+=1;calibration_line(pg)
            for dr,t in zip(paths(pg),("cut","seam")):
                e_generated=max(e_generated,coord_error(coords(dr),data[h][k][t]))
    collar_old=next(pg for pg in original if "Рибана" in pg.get_text().splitlines()[0])
    collar_rects=[d["rect"] for d in collar_old.get_drawings() if d["rect"].width/MM>150 and 30<d["rect"].height/MM<60]
    assert len(collar_rects)==2
    expected=sorted([(r.width/MM,r.height/MM) for r in collar_rects],reverse=True)
    collar_error=0
    for pg in generated:
        if "COLLAR" not in pg.get_text().splitlines()[0]:continue
        seen+=1;calibration_line(pg)
        generated_rects=sorted([(d["rect"].width/MM,d["rect"].height/MM) for d in paths(pg)],reverse=True)
        collar_error=max(collar_error,max(abs(a-b) for pair1,pair2 in zip(expected,generated_rects) for a,b in zip(pair1,pair2)))
    assert collar_error<0.001
    assert seen==len(generated)-1
    assert e_source<0.001 and e_generated<0.001
    print(f"PASS {h}: {len(generated)} A4 pages, 100 mm square and rulers; source error {e_source:.6f} mm; generated max vector error {e_generated:.6f} mm; collar dimensions error {collar_error:.6f} mm")
