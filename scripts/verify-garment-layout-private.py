"""Independent private geometry audit with PyMuPDF and Shapely; no data or files embedded."""
import argparse,json,math,xml.etree.ElementTree as ET
from pathlib import Path
from itertools import combinations
import fitz
from shapely.geometry import Polygon,box
from shapely.affinity import translate
MM=72/25.4
parser=argparse.ArgumentParser()
parser.add_argument("--bundle",required=True,type=Path)
parser.add_argument("--sources",required=True,type=Path)
parser.add_argument("--generated",required=True,type=Path)
a=parser.parse_args()
raw=json.loads(a.bundle.read_text())["patterns"]
def paths(page):
    drawings=sorted(page.get_drawings(),key=lambda z:len(z["items"]),reverse=True)[:2]
    return sorted(drawings,key=lambda z:z["dashes"]!="[] 0")
def coords(path):
    return [(p[1].x/MM,p[1].y/MM) for p in path["items"]]
def err(actual,source):
    assert len(actual)==len(source)
    dx=actual[0][0]-source[0][0]*10;dy=actual[0][1]-source[0][1]*10
    return max(math.hypot(x*10+dx-u,y*10+dy-v) for (x,y),(u,v) in zip(source,actual))
for h in ["110","116","122"]:
    item=json.loads((a.generated/f"audit-{h}.json").read_text());p=item["corrected"];m=item["marker"]
    orig=raw[h]
    assert p["back"]["seam"]==orig["back"]["seam"] and p["front"]==orig["front"] and p["sleeve"]==orig["sleeve"]
    assert not Polygon(orig["back"]["cut"]).is_valid
    for key in ("front","back","sleeve"):
        assert Polygon(p[key]["cut"]).is_valid
        assert Polygon(p[key]["seam"]).is_valid
        assert Polygon(p[key]["cut"]).covers(Polygon(p[key]["seam"]))
    keep=[q for i,q in enumerate(orig["back"]["cut"]) if not (24<=i<=28 or 94<=i<=98)]
    for q in keep:assert q in p["back"]["cut"]
    for q in item["repairs"]:
        assert q["point"] in p["back"]["cut"]
        assert abs(Polygon(p["back"]["seam"]).boundary.distance(__import__("shapely").geometry.Point(q["point"]))-.7)<1e-6
    assert len(p["back"]["cut"])==len(keep)+2
    assert Polygon(p["back"]["cut"]).bounds==Polygon(orig["back"]["cut"]).bounds
    pieces=[translate(Polygon(q["points"]),i*m["strip"],0) for i in range(m["blocks"]) for q in m["pieces"]]
    table=box(0,0,m["tableLength"],m["widthCm"])
    assert all(q.is_valid and table.covers(q) for q in pieces)
    assert all(x.intersection(y).area<1e-8 for x,y in combinations(pieces,2))
    realgap=min(x.distance(y) for x,y in combinations(pieces,2))
    assert realgap>=.6-1e-7
    xml=ET.parse(a.generated/f"marker-{h}-v3.svg").getroot()
    assert xml.attrib["width"]=="230cm" and xml.attrib["height"]=="112cm"
    assert len(xml.findall("{*}polygon"))==16
    assert any(r.attrib.get("width")=="10" and r.attrib.get("height")=="10" for r in xml.findall("{*}rect"))
    generated=fitz.open(a.generated/f"trial-{h}-v3.pdf")
    assert len(generated)==(17 if h=="122" else 13)
    assert "V3 correction" in generated[0].get_text()
    assert all(abs(pg.rect.width/MM-210)<.001 and abs(pg.rect.height/MM-297)<.001 for pg in generated)
    square=generated[0].get_drawings()[0]["rect"]
    assert abs(square.width/MM-100)<.001 and abs(square.height/MM-100)<.001
    old=fitz.open(a.sources/(f"streetstream_tshirt_{h}"+("_v2" if h=="122" else "")+"_A4_1to1.pdf"))
    eold=enew=0
    for key,ru,en in [("front","Перед","FRONT"),("back","Спинка","BACK"),("sleeve","Рукав","SLEEVE")]:
        pg=next(pg for pg in old if ru in pg.get_text().splitlines()[0])
        for dr,t in zip(paths(pg),["cut","seam"]):eold=max(eold,err(coords(dr),orig[key][t]))
        for pg in generated:
            if en not in pg.get_text().splitlines()[0]:continue
            for dr,t in zip(paths(pg),["cut","seam"]):enew=max(enew,err(coords(dr),p[key][t]))
    assert eold<.001 and enew<.001
    print(f"PASS {h}: source vectors {eold:.6f} mm, corrected PDF {enew:.6f} mm, all 16 polygons valid, min marker gap {realgap*10:.3f} mm, true-scale SVG/PDF")
