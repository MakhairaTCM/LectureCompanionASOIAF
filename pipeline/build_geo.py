"""Construit data/geo.json pour le site : terres, provinces Voronoï, relief, rivières, routes, lieux.

Source : « A Song of Ice and Fire Speculative World Map » (cadaei, theMountainGoat, Tear),
CC BY-NC-SA 3.0. Les géométries sont projetées et simplifiées, les provinces sont générées.
Usage : python pipeline/build_geo.py
"""
import json, math, random
from pathlib import Path
import numpy as np
from scipy.spatial import Voronoi
from shapely.geometry import shape, Point, Polygon, MultiPolygon, LineString, box, mapping
from shapely.ops import unary_union
from shapely.prepared import prep

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "site" / "data" / "geo.json"
random.seed(7); np.random.seed(7)

# Fenêtre : Westeros + Essos (on coupe le sud de Sothoryos)
LON0, LON1, LAT0, LAT1 = 0.0, 92.0, -38.0, 49.5
K = 40.0                                   # pixels par degré
COSL = math.cos(math.radians(20))

def proj(lon, lat):
    return ((lon - LON0) * K * COSL, (LAT1 - lat) * K)

def load(name):
    return json.load(open(RAW / f"got_{name}.geojson"))["features"]

def to_xy(geom):
    import shapely
    def f(c):
        x, y = proj(c[:, 0], c[:, 1]); return np.column_stack([x, y])
    return shapely.transform(geom, f)

def d_path(geom, prec=1):
    """Géométrie shapely → attribut d SVG."""
    out = []
    def ring(coords, close=True):
        pts = [f"{x:.{prec}f},{y:.{prec}f}" for x, y in coords]
        return "M" + "L".join(pts) + ("Z" if close else "")
    g = geom
    if g.is_empty: return ""
    if g.geom_type == "Polygon":
        out.append(ring(g.exterior.coords)); out += [ring(i.coords) for i in g.interiors]
    elif g.geom_type in ("MultiPolygon", "GeometryCollection"):
        for p in g.geoms: out.append(d_path(p, prec))
    elif g.geom_type == "LineString":
        out.append(ring(g.coords, False))
    elif g.geom_type == "MultiLineString":
        out += [ring(l.coords, False) for l in g.geoms]
    return "".join(out)

window = to_xy(box(LON0, LAT0, LON1, LAT1))
W, H = proj(LON1, LAT0)

# --- Terres -------------------------------------------------------------
conts = {f["properties"]["name"]: to_xy(shape(f["geometry"])).intersection(window) for f in load("continents")}
islands = [to_xy(shape(f["geometry"])).intersection(window) for f in load("islands")]
lakes = unary_union([to_xy(shape(f["geometry"])) for f in load("lakes")])
land = unary_union(list(conts.values()) + islands).buffer(0)
land_s = land.simplify(0.8)

# --- Régions politiques (Westeros) -------------------------------------
POL_FR = {
    "The North": ("nord", "Le Nord"), "Riverlands": ("conflans", "Le Conflans"),
    "The Iron Islands": ("iles-de-fer", "Les Îles de Fer"), "Dorne": ("dorne", "Dorne"),
    "Stormlands": ("terres-orage", "Les Terres de l'Orage"), "The Vale": ("val", "Le Val"),
    "The Westerlands": ("ouest", "L'Ouest"), "Crownsland": ("terres-couronne", "Les Terres de la Couronne"),
    "The Reach": ("bief", "Le Bief"), "New Gift": ("nouveau-don", "Le Nouveau Don"),
    "Bran's Gift": ("don-brandon", "Le Don de Brandon"), None: ("au-dela-du-mur", "Au-delà du Mur"),
}
regions = []
for f in load("politcal"):
    key, fr = POL_FR[f["properties"].get("name")]
    g = to_xy(shape(f["geometry"])).buffer(0)
    regions.append(dict(id=key, name=fr, geom=g))
# Essos : une région « hors Westeros », sans maison connue
essos_geom = conts["Essos"].buffer(0)
regions.append(dict(id="essos", name="Essos", geom=essos_geom))

# --- Provinces : Voronoï sur échantillonnage de Poisson ----------------
def poisson(poly, r, n_try=30, cap=4000):
    P = prep(poly); minx, miny, maxx, maxy = poly.bounds
    pts = []
    cell = r / math.sqrt(2); grid = {}
    def ok(p):
        gx, gy = int(p[0] // cell), int(p[1] // cell)
        for i in range(gx - 2, gx + 3):
            for j in range(gy - 2, gy + 3):
                q = grid.get((i, j))
                if q and (q[0]-p[0])**2 + (q[1]-p[1])**2 < r*r: return False
        return True
    tries = 0
    while len(pts) < cap and tries < cap * n_try:
        p = (random.uniform(minx, maxx), random.uniform(miny, maxy)); tries += 1
        if P.contains(Point(p)) and ok(p):
            pts.append(p); grid[(int(p[0] // cell), int(p[1] // cell))] = p
    return pts

provinces = []
for reg in regions:
    g = reg["geom"].intersection(land)
    if g.is_empty: continue
    r = 34 if reg["id"] != "essos" else 46
    pts = poisson(g, r)
    if len(pts) < 4:
        provinces.append(dict(region=reg["id"], geom=g)); continue
    minx, miny, maxx, maxy = g.bounds
    far = [(minx-2000, miny-2000), (maxx+2000, miny-2000), (minx-2000, maxy+2000), (maxx+2000, maxy+2000)]
    vor = Voronoi(np.array(pts + far))
    for i in range(len(pts)):
        reg_idx = vor.point_region[i]; verts = vor.regions[reg_idx]
        if -1 in verts or not verts: continue
        cell = Polygon(vor.vertices[verts]).intersection(g)
        if not cell.is_empty and cell.area > 30:
            provinces.append(dict(region=reg["id"], geom=cell))

# --- Relief : sprites dans les polygones de paysage --------------------
sprites = []
def scatter(poly, kind, step, jitter=0.45, keep=1.0):
    P = prep(poly); minx, miny, maxx, maxy = poly.bounds
    y = miny; row = 0
    while y < maxy:
        x = minx + (step / 2 if row % 2 else 0)
        while x < maxx:
            px, py = x + random.uniform(-jitter, jitter) * step, y + random.uniform(-jitter, jitter) * step
            if random.random() < keep and P.contains(Point(px, py)):
                sprites.append([kind, round(px, 1), round(py, 1), round(random.uniform(0.7, 1.05), 2)])
            x += step
        y += step * 0.8; row += 1

for f in load("landscape"):
    t = f["properties"]["type"]
    g = to_xy(shape(f["geometry"])).intersection(window).intersection(land)
    if g.is_empty: continue
    if t == "forest": scatter(g, "tree", 19, keep=0.8)
    elif t == "mountain": scatter(g, "mount", 32, keep=0.85)
    elif t == "swamp": scatter(g, "reed", 18)
    elif t == "stepp": scatter(g, "grass", 30, keep=0.6)
# arbres épars sur le reste des terres, pour l'aspect « peint »
scatter(land, "tree", 60, jitter=0.5, keep=0.3)
sprites.sort(key=lambda s: s[2])  # tri par y pour le chevauchement

# --- Lignes ---------------------------------------------------------------
def lines(name, simp=0.6):
    gs = [to_xy(shape(f["geometry"])).intersection(window) for f in load(name)]
    return d_path(unary_union([g for g in gs if not g.is_empty]).simplify(simp))

wall = to_xy(shape(load("wall")[0]["geometry"]))

# --- Lieux ------------------------------------------------------------------
locs = []
for f in load("locations"):
    p = f["properties"]; lon, lat = f["geometry"]["coordinates"]
    if not (LON0 <= lon <= LON1 and LAT0 <= lat <= LAT1): continue
    x, y = proj(lon, lat)
    locs.append(dict(en=p["name"], type=p["type"], size=p["size"], x=round(float(x), 1), y=round(float(y), 1)))

# lieux absents du fichier source, positionnés à la main
x, y = proj(7.05, 5.35); locs.append(dict(en="Casterly Rock", type="Castle", size=4, x=round(float(x), 1), y=round(float(y), 1)))
gods_eye = [to_xy(shape(f["geometry"])) for f in load("lakes") if f["properties"].get("name") == "God's Eye"][0]
c = gods_eye.centroid; locs.append(dict(en="Isle of Faces", type="Other", size=2, x=round(c.x, 1), y=round(c.y, 1)))

def label_anchor(g):
    """Point intérieur + largeur utile pour le libellé courbe."""
    big = max(g.geoms, key=lambda p: p.area) if g.geom_type == "MultiPolygon" else g
    c = big.representative_point(); minx, miny, maxx, maxy = big.bounds
    return dict(x=round(c.x, 1), y=round(c.y, 1), w=round(min(maxx - minx, 2.2 * (maxy - miny)) * 0.7, 1))

out = dict(
    width=round(W), height=round(H), proj=dict(lon0=LON0, lat1=LAT1, k=K, cosl=COSL),
    attribution="Géographie : A Song of Ice and Fire Speculative World Map, par cadaei, theMountainGoat et Tear (CC BY-NC-SA 3.0), modifiée.",
    land=d_path(land_s), lakes=d_path(lakes.simplify(0.6)),
    snow=d_path([r for r in regions if r["id"] == "au-dela-du-mur"][0]["geom"].intersection(land).simplify(0.8)),
    rivers=lines("rivers"), roads=lines("roads", 0.8), wall=d_path(wall),
    regions=[dict(id=r["id"], name=r["name"], d=d_path(r["geom"].intersection(land).simplify(0.8)),
                  **label_anchor(r["geom"].intersection(land))) for r in regions],
    provinces=[dict(r=p["region"], d=d_path(p["geom"].simplify(0.6), 0)) for p in provinces],
    sprites=sprites, locations=locs,
)
OUT.parent.mkdir(parents=True, exist_ok=True)
json.dump(out, open(OUT, "w"), ensure_ascii=False, separators=(",", ":"))
print(f"{OUT.name}: {OUT.stat().st_size/1e6:.2f} Mo, {len(provinces)} provinces, {len(sprites)} sprites, {len(locs)} lieux, {W:.0f}x{H:.0f}")
