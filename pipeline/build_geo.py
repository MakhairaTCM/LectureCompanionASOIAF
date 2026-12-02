"""Construit site/data/geo.json : côtes canoniques (The Lands of Ice and Fire),
régions politiques de Westeros, provinces Voronoï, relief, rivières, routes, Mur et lieux.

Sources :
- Côtes & repères canoniques : jeffreylancaster/game-of-thrones (lands-of-ice-and-fire.json),
  inspiré de The Lands of Ice and Fire.
- Intérieur de Westeros (régions, rivières, routes, relief, lieux secondaires) :
  « A Song of Ice and Fire Speculative World Map » (cadaei, theMountainGoat, Tear), CC BY-NC-SA 3.0,
  recalé par spline plaque mince (TPS) sur les côtes canoniques.

Usage : python pipeline/build_geo.py
"""
import json, math, random
from pathlib import Path
import numpy as np
from scipy.spatial import Voronoi
from shapely.geometry import shape, Point, Polygon, MultiPolygon, LineString, box
from shapely.ops import unary_union
from shapely.prepared import prep
import shapely

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "site" / "data" / "geo.json"
random.seed(7); np.random.seed(7)

# Fenêtre canonique (Lands of Ice and Fire, ratio ~3:2 fidèle à l'atlas)
LON0, LON1 = -60.5, 132.5
LAT0, LAT1 = -7.5, 73.5
K = 40.0       # pixels par degré en latitude
XSCALE = 0.62  # correction d'aspect longitude/latitude de loiaf.topojson

W = (LON1 - LON0) * K * XSCALE
H = (LAT1 - LAT0) * K

def loiaf_proj(lon, lat):
    return ((lon - LON0) * K * XSCALE, (LAT1 - lat) * K)

# --- Décodage du TopoJSON canonique ---------------------------------------
def decode_topojson(path):
    d = json.load(open(path, encoding="utf-8"))
    sx, sy = d["transform"]["scale"]
    tx, ty = d["transform"]["translate"]
    arcs = []
    for arc in d["arcs"]:
        x = y = 0.0
        pts = []
        for dx, dy in arc:
            x += dx; y += dy
            pts.append((x * sx + tx, y * sy + ty))
        arcs.append(pts)

    def ring_coords(arc_ids):
        pts = []
        for aid in arc_ids:
            a = arcs[aid] if aid >= 0 else list(reversed(arcs[~aid]))
            pts.extend(a if not pts else a[1:])
        return pts

    polys = []
    for g in d["objects"]["countries"]["geometries"]:
        t = g["type"]
        poly_list = [g["arcs"]] if t == "Polygon" else (g["arcs"] if t == "MultiPolygon" else [])
        for p in poly_list:
            ext = ring_coords(p[0])
            if len(ext) < 4: continue
            holes = [ring_coords(h) for h in p[1:] if len(ring_coords(h)) >= 4]
            poly = Polygon(ext, holes).buffer(0)
            if not poly.is_empty:
                polys.append(poly)

    places = {}
    for g in d["objects"]["places"]["geometries"]:
        c = g["coordinates"]
        lon, lat = c[0] * sx + tx, c[1] * sy + ty
        places[g["properties"]["name"]] = dict(
            en=g["properties"]["name"],
            type=g["properties"].get("type", "other").capitalize(),
            lon=lon, lat=lat,
        )
    return unary_union(polys).buffer(0), places

loiaf_land_ll, loiaf_places = decode_topojson(RAW / "lands-of-ice-and-fire.topojson")
loiaf_by_lower = {k.lower(): v for k, v in loiaf_places.items()}

def load_raw(name):
    return json.load(open(RAW / f"got_{name}.geojson", encoding="utf-8"))["features"]

raw_locs = load_raw("locations")
raw_by_lower = {}
for f in raw_locs:
    n = f["properties"].get("name")
    if n:
        raw_by_lower[n.lower()] = tuple(f["geometry"]["coordinates"])

# --- Spline plaque mince (TPS) : ancien repère (got_*) -> repère canonique (LOIAF) ---
def fit_tps(src_pts, dst_pts, lam=0.25):
    """Résout une TPS 2D : f(x,y) = sum_i w_i * U(||p - c_i||) + a0 + a1*x + a2*y."""
    src = np.asarray(src_pts, dtype=float)
    dst = np.asarray(dst_pts, dtype=float)
    n = len(src)
    diff = src[:, None, :] - src[None, :, :]
    r2 = np.sum(diff ** 2, axis=-1)
    with np.errstate(divide="ignore", invalid="ignore"):
        Kmat = np.where(r2 > 0, 0.5 * r2 * np.log(r2), 0.0)
    Kmat += np.eye(n) * lam
    P = np.hstack([np.ones((n, 1)), src])
    A = np.block([[Kmat, P], [P.T, np.zeros((3, 3))]])
    rhs = np.vstack([dst, np.zeros((3, 2))])
    sol = np.linalg.solve(A, rhs)
    return dict(
        pts=[[round(float(x), 4), round(float(y), 4)] for x, y in src],
        wx=[round(float(v), 6) for v in sol[:n, 0]],
        wy=[round(float(v), 6) for v in sol[:n, 1]],
        ax=[round(float(v), 6) for v in sol[n:, 0]],
        ay=[round(float(v), 6) for v in sol[n:, 1]],
    )

def eval_tps_array(tps, arr):
    pts = np.asarray(tps["pts"], dtype=float)
    wx = np.asarray(tps["wx"], dtype=float)
    wy = np.asarray(tps["wy"], dtype=float)
    ax = np.asarray(tps["ax"], dtype=float)
    ay = np.asarray(tps["ay"], dtype=float)
    diff = arr[:, None, :] - pts[None, :, :]
    r2 = np.sum(diff ** 2, axis=-1)
    with np.errstate(divide="ignore", invalid="ignore"):
        U = np.where(r2 > 0, 0.5 * r2 * np.log(r2), 0.0)
    lx = U @ wx + ax[0] + ax[1] * arr[:, 0] + ax[2] * arr[:, 1]
    ly = U @ wy + ay[0] + ay[1] * arr[:, 0] + ay[2] * arr[:, 1]
    return np.column_stack([lx, ly])

# Points de calage Westeros + Cités Libres (pour géométries intérieures Westeros)
w_src, w_dst = [], []
for name in sorted(set(loiaf_by_lower) & set(raw_by_lower)):
    rx, ry = raw_by_lower[name]
    if rx > 46 or name == "tall trees town": continue
    lp = loiaf_by_lower[name]
    w_src.append([rx, ry]); w_dst.append([lp["lon"], lp["lat"]])
tps_westeros = fit_tps(w_src, w_dst, lam=0.15)

# Points de calage globaux (Westeros + tout Essos + Îles d'Été) pour projeter les lonlat de places.json
g_src, g_dst = list(w_src), list(w_dst)
for name in sorted(set(loiaf_by_lower) & set(raw_by_lower)):
    rx, ry = raw_by_lower[name]
    if rx <= 46 or name == "tall trees town": continue
    lp = loiaf_by_lower[name]
    g_src.append([rx, ry]); g_dst.append([lp["lon"], lp["lat"]])
# Ancres supplémentaires Essos oriental & Îles d'Été alignées sur les conventions de places.json
EXTRA_ANCHORS = [
    ([10.0, -16.0], [loiaf_places["Lotus Port"]["lon"], loiaf_places["Lotus Port"]["lat"]]),      # Îles d'Été
    ([78.0, -22.0], [loiaf_places["Vaes Tolorro"]["lon"], loiaf_places["Vaes Tolorro"]["lat"]]),  # Vaes Tolorro
    ([92.0, -25.0], [loiaf_places["Asshai"]["lon"], loiaf_places["Asshai"]["lat"]]),              # Asshai
    ([100.0, -30.0], [118.0, -1.5]),                                                              # Contrées de l'Ombre
    ([105.0, -10.0], [loiaf_places["Yin"]["lon"], loiaf_places["Yin"]["lat"] + 4.0]),             # Yi Ti
]
for s, d in EXTRA_ANCHORS:
    g_src.append(s); g_dst.append(d)
tps_global = fit_tps(g_src, g_dst, lam=0.35)

def loiaf_to_xy(geom):
    def f(c):
        x, y = loiaf_proj(c[:, 0], c[:, 1])
        return np.round(np.column_stack([x, y]), 4)
    return shapely.transform(geom, f)

def raw_to_xy(geom, tps=tps_westeros):
    def f(c):
        ll = eval_tps_array(tps, c)
        x, y = loiaf_proj(ll[:, 0], ll[:, 1])
        return np.round(np.column_stack([x, y]), 4)
    return shapely.transform(geom, f)

def fmt_num(v, prec):
    if prec <= 0:
        return str(int(round(v)))
    s = f"{v:.{prec}f}"
    return s[:-2] if s.endswith(".0") else s

def d_path(geom, prec=1):
    out = []
    def ring(coords, close=True):
        pts = [f"{fmt_num(x, prec)},{fmt_num(y, prec)}" for x, y in coords]
        return "M" + "L".join(pts) + ("Z" if close else "")
    g = geom
    if g.is_empty: return ""
    if g.geom_type == "Polygon":
        if g.area < 1.2: return ""
        out.append(ring(g.exterior.coords))
        out += [ring(i.coords) for i in g.interiors if Polygon(i).area >= 2.0]
    elif g.geom_type in ("MultiPolygon", "GeometryCollection"):
        for p in g.geoms: out.append(d_path(p, prec))
    elif g.geom_type == "LineString":
        if len(g.coords) >= 2: out.append(ring(g.coords, False))
    elif g.geom_type == "MultiLineString":
        out += [ring(l.coords, False) for l in g.geoms if len(l.coords) >= 2]
    return "".join(out)

window = loiaf_to_xy(box(LON0, LAT0, LON1, LAT1))
land_raw = loiaf_to_xy(loiaf_land_ll).intersection(window).buffer(0)

# Îles absentes du tracé canonique (Peyredragon, les Trois Sœurs, Estermont, Îles d'Été…) :
# on reprend celles de l'ancienne carte, recalées, quand elles ne recouvrent presque pas les terres.
MISSING_ISLANDS_GLOBAL = {"Summer Islands"}
for f in load_raw("islands"):
    name = f["properties"].get("name")
    if name == "Isle of Faces":
        continue
    tps_i = tps_global if name in MISSING_ISLANDS_GLOBAL else tps_westeros
    isl = raw_to_xy(shape(f["geometry"]).buffer(0), tps_i).buffer(0)
    if isl.is_empty or isl.area < 40:
        continue
    if isl.intersection(land_raw).area / isl.area < 0.1:
        land_raw = land_raw.union(isl.intersection(window)).buffer(0)

# Œil-Dieu : le tracé canonique contient déjà le lac (un trou dans les terres).
# On y pose l'Île-aux-Faces, au centre du trou.
gods_eye_hole = None
_hx, _hy = loiaf_proj(loiaf_places["Harrenhal"]["lon"], loiaf_places["Harrenhal"]["lat"])
for _poly in (land_raw.geoms if hasattr(land_raw, "geoms") else [land_raw]):
    for _ring in _poly.interiors:
        _h = Polygon(_ring)
        if _h.distance(Point(_hx, _hy)) < 40 and _h.area > 500:
            gods_eye_hole = _h
if gods_eye_hole is not None:
    _c = gods_eye_hole.representative_point()
    land_raw = land_raw.union(Point(_c.x, _c.y).buffer(5.5, 8)).buffer(0)
land = land_raw.simplify(1.35, preserve_topology=True).buffer(0)
land_s = land

# Ligne de séparation Mer Étroite / Mer d'Été entre Westeros et Essos / Îles d'Été
# En coordonnées LOIAF lon/lat : Westeros est à l'ouest de lon=-13 (nord) / -15 (centre) / -16 (sud) et au nord de lat=14
narrow_sea_west = loiaf_to_xy(Polygon([
    (-62, 75), (-11, 75), (-12, 46), (-14.5, 36), (-15.5, 25), (-15.0, 15.5), (-62, 15.5)
]))
westeros_land = land.intersection(narrow_sea_west).buffer(0)
essos_land = land.difference(narrow_sea_west).buffer(0)

# --- Régions politiques (Westeros + Essos) ---------------------------------
POL_FR = {
    "The North": ("nord", "Le Nord"),
    "Riverlands": ("conflans", "Le Conflans"),
    "The Iron Islands": ("iles-de-fer", "Les Îles de Fer"),
    "Dorne": ("dorne", "Dorne"),
    "Stormlands": ("terres-orage", "Les Terres de l'Orage"),
    "The Vale": ("val", "Le Val"),
    "The Westerlands": ("ouest", "L'Ouest"),
    "Crownsland": ("terres-couronne", "Les Terres de la Couronne"),
    "The Reach": ("bief", "Le Bief"),
    "New Gift": ("nouveau-don", "Le Nouveau Don"),
    "Bran's Gift": ("don-brandon", "Le Don de Brandon"),
    None: ("au-dela-du-mur", "Au-delà du Mur"),
}

raw_pols = []
for f in load_raw("politcal"):
    key, fr = POL_FR[f["properties"].get("name")]
    g = raw_to_xy(shape(f["geometry"]), tps_westeros).buffer(0)
    raw_pols.append((key, fr, g))

# Assigner chaque parcelle de westeros_land à sa région politique sans laisser de frange côtière non assignée
# 1) intersection directe, 2) pour les bordures/îles côtières non couvertes, attribuer à la région la plus proche
assigned = {}
covered = unary_union([g for _, _, g in raw_pols]).buffer(0)
leftover = westeros_land.difference(covered).buffer(0)

for key, fr, g in raw_pols:
    assigned[key] = [fr, westeros_land.intersection(g).buffer(0)]

# Pour les morceaux côtiers/îles non couverts par les polygones recalés, on les rattache à la région la plus proche
if not leftover.is_empty:
    pieces = list(leftover.geoms) if hasattr(leftover, "geoms") else [leftover]
    for pc in pieces:
        if pc.area < 0.5: continue
        # Si le morceau est très grand (> 2000 px²), on le découpe par proximité des régions tamponnées
        if pc.area > 2000:
            # Expansion progressive par anneaux
            rem = pc
            for buf in (15, 45, 120, 300):
                if rem.is_empty: break
                for key, fr, g in raw_pols:
                    hit = rem.intersection(g.buffer(buf))
                    if not hit.is_empty:
                        assigned[key][1] = unary_union([assigned[key][1], hit]).buffer(0)
                        rem = rem.difference(hit).buffer(0)
            if not rem.is_empty:
                pt = rem.representative_point()
                best_k = min(raw_pols, key=lambda x: x[2].distance(pt))[0]
                assigned[best_k][1] = unary_union([assigned[best_k][1], rem]).buffer(0)
        else:
            pt = pc.representative_point()
            best_k = min(raw_pols, key=lambda x: x[2].distance(pt))[0]
            assigned[best_k][1] = unary_union([assigned[best_k][1], pc]).buffer(0)

regions = [dict(id=k, name=v[0], geom=v[1].buffer(0)) for k, v in assigned.items()]
regions.append(dict(id="essos", name="Essos", geom=essos_land))

# --- Provinces Voronoï -----------------------------------------------------
def poisson(poly, r, n_try=25, cap=3000):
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
    g = reg["geom"]
    if g.is_empty: continue
    r = 52 if reg["id"] != "essos" else 96
    pts = poisson(g, r)
    if len(pts) < 4:
        provinces.append(dict(region=reg["id"], geom=g)); continue
    minx, miny, maxx, maxy = g.bounds
    far = [(minx-3000, miny-3000), (maxx+3000, miny-3000), (minx-3000, maxy+3000), (maxx+3000, maxy+3000)]
    vor = Voronoi(np.array(pts + far))
    for i in range(len(pts)):
        reg_idx = vor.point_region[i]; verts = vor.regions[reg_idx]
        if -1 in verts or not verts: continue
        cell = Polygon(vor.vertices[verts]).intersection(g)
        if not cell.is_empty and cell.area > 45:
            provinces.append(dict(region=reg["id"], geom=cell))

# --- Relief : sprites dans les polygones de paysage ------------------------
sprites = []
def scatter(poly, kind, step, jitter=0.45, keep=1.0):
    if poly.is_empty: return
    P = prep(poly); minx, miny, maxx, maxy = poly.bounds
    y = miny; row = 0
    while y < maxy:
        x = minx + (step / 2 if row % 2 else 0)
        while x < maxx:
            px, py = x + random.uniform(-jitter, jitter) * step, y + random.uniform(-jitter, jitter) * step
            if random.random() < keep and P.contains(Point(px, py)):
                sprites.append([kind, round(px, 1), round(py, 1), round(random.uniform(0.72, 1.08), 2)])
            x += step
        y += step * 0.82; row += 1

for f in load_raw("landscape"):
    t = f["properties"]["type"]
    g = raw_to_xy(shape(f["geometry"]), tps_global).intersection(land)
    if g.is_empty: continue
    if t == "forest": scatter(g, "tree", 22, keep=0.78)
    elif t == "mountain": scatter(g, "mount", 36, keep=0.82)
    elif t == "swamp": scatter(g, "reed", 20, keep=0.85)
    elif t == "stepp": scatter(g, "grass", 34, keep=0.55)

# Relief complémentaire sur l'Essos oriental canonique (chaîne des Os, désert rouge, mer Dothrak)
EXTRA_RELIEF = [
    ("mount", [(75, 45), (84, 44), (86, 15), (77, 16)], 44, 0.72),   # Montagnes des Os
    ("mount", [(104, 34), (125, 34), (125, 16), (104, 16)], 46, 0.6), # Montagnes orientales
    ("grass", [(18, 42), (72, 42), (72, 26), (18, 26)], 42, 0.55),   # Mer Dothrak
    ("tree",  [(4, 42), (18, 42), (18, 30), (4, 30)], 28, 0.55),     # Forêt de Qohor
]
for kind, poly_ll, step, keep in EXTRA_RELIEF:
    g = loiaf_to_xy(Polygon(poly_ll)).intersection(essos_land)
    scatter(g, kind, step, keep=keep)

scatter(land, "tree", 75, jitter=0.5, keep=0.22)
sprites.sort(key=lambda s: s[2])

# --- Lacs, rivières, routes, Mur -------------------------------------------
lakes_w = unary_union([raw_to_xy(shape(f["geometry"]), tps_westeros) for f in load_raw("lakes")
                         if not (gods_eye_hole is not None and f["properties"].get("name") == "God's Eye")]).intersection(westeros_land)
rivers_w = unary_union([raw_to_xy(shape(f["geometry"]), tps_westeros) for f in load_raw("rivers")]).intersection(land)
roads_w = unary_union([raw_to_xy(shape(f["geometry"]), tps_westeros) for f in load_raw("roads")]).intersection(land)
wall = raw_to_xy(shape(load_raw("wall")[0]["geometry"]), tps_westeros)

# --- Lieux : priorité aux coordonnées canoniques LOIAF, sinon recalage TPS --
locs = []
seen_en = set()
for f in raw_locs:
    p = f["properties"]
    en = p.get("name")
    if not en: continue
    seen_en.add(en.lower())
    if en.lower() in loiaf_by_lower:
        lp = loiaf_by_lower[en.lower()]
        x, y = loiaf_proj(lp["lon"], lp["lat"])
    else:
        lon, lat = f["geometry"]["coordinates"]
        tps = tps_westeros if lon < 46 else tps_global
        ll = eval_tps_array(tps, np.array([[lon, lat]]))[0]
        x, y = loiaf_proj(ll[0], ll[1])
    if 0 <= x <= W and 0 <= y <= H:
        locs.append(dict(en=en, type=p["type"], size=p["size"], x=round(float(x), 1), y=round(float(y), 1)))

# Ajouter les lieux canoniques LOIAF absents de got_locations (ex: Asshai, Vaes Tolorro, Yin, Hardhome, Karhold...)
for en, lp in loiaf_places.items():
    if en.lower() in seen_en: continue
    x, y = loiaf_proj(lp["lon"], lp["lat"])
    if 0 <= x <= W and 0 <= y <= H:
        locs.append(dict(en=en, type=lp["type"], size=4 if lp["type"] == "City" else 3,
                         x=round(float(x), 1), y=round(float(y), 1)))

# Casterly Rock & Isle of Faces (absents de got_locations.geojson)
ll_cr = eval_tps_array(tps_westeros, np.array([[7.05, 5.35]]))[0]
x_cr, y_cr = loiaf_proj(ll_cr[0], ll_cr[1])
locs.append(dict(en="Casterly Rock", type="Castle", size=5, x=round(float(x_cr), 1), y=round(float(y_cr), 1)))

if gods_eye_hole is not None:
    c = gods_eye_hole.representative_point()
    locs.append(dict(en="Isle of Faces", type="Other", size=2, x=round(c.x, 1), y=round(c.y, 1)))

# Lieux côtiers tombés dans l'eau à cause de la simplification du tracé : on les ramène sur la côte.
# Harrenhal est posée sur la rive nord de l'Œil-Dieu. Les ruines d'Essos englouties restent en mer.
def snap_to_land(x, y, max_d=40, inset=3.0):
    pt = Point(x, y)
    if land.contains(pt): return x, y
    if land.distance(pt) > max_d: return x, y
    from shapely.ops import nearest_points
    q = nearest_points(land, pt)[0]
    inner = land.buffer(-inset)
    if not inner.is_empty:
        q2 = nearest_points(inner, q)[0]
        if q2.distance(q) < inset * 3: q = q2
    return q.x, q.y
for l in locs:
    if l["type"] == "Ruin" and l["x"] > 1150: continue
    if l["en"] == "Harrenhal" and gods_eye_hole is not None:
        from shapely.ops import nearest_points
        hp = Point(l["x"], l["y"])
        b = nearest_points(gods_eye_hole.exterior, Point(hp.x, gods_eye_hole.bounds[1] - 50))[0]
        l["x"], l["y"] = round(b.x, 1), round(b.y - 6, 1)
        continue
    nx, ny = snap_to_land(l["x"], l["y"])
    l["x"], l["y"] = round(nx, 1), round(ny, 1)

def label_anchor(g):
    if g.is_empty:
        return dict(x=0, y=0, w=80)
    big = max(g.geoms, key=lambda p: p.area) if hasattr(g, "geoms") else g
    c = big.representative_point(); minx, miny, maxx, maxy = big.bounds
    return dict(x=round(c.x, 1), y=round(c.y, 1), w=round(min(maxx - minx, 2.2 * (maxy - miny)) * 0.72, 1))

# Noms des mers (purement géographiques, sans spoiler)
seas = [
    dict(name="MER ÉTROITE", x=round(loiaf_proj(-12.8, 30.5)[0], 1), y=round(loiaf_proj(-12.8, 30.5)[1], 1), size=28, rot=-82),
    dict(name="MER DU CRÉPUSCULE", x=round(loiaf_proj(-54.5, 34.0)[0], 1), y=round(loiaf_proj(-54.5, 34.0)[1], 1), size=34, rot=-88),
    dict(name="MER D'ÉTÉ", x=round(loiaf_proj(12.0, 5.0)[0], 1), y=round(loiaf_proj(12.0, 5.0)[1], 1), size=38, rot=0),
    dict(name="MER FRISSONNANTE", x=round(loiaf_proj(34.0, 58.0)[0], 1), y=round(loiaf_proj(34.0, 58.0)[1], 1), size=36, rot=0),
]

def prov_entry(p):
    gs = p["geom"].simplify(1.2, preserve_topology=True)
    d = d_path(gs, 0)
    if not d: return None
    bx0, by0, bx1, by1 = gs.bounds
    return dict(r=p["region"], b=[int(math.floor(bx0)), int(math.floor(by0)), int(math.ceil(bx1)), int(math.ceil(by1))], d=d)

prov_out = [x for x in (prov_entry(p) for p in provinces) if x]

def reg_entry(r):
    gs = r["geom"].simplify(1.4, preserve_topology=True)
    bx0, by0, bx1, by1 = (0, 0, 0, 0) if gs.is_empty else gs.bounds
    return dict(
        id=r["id"], name=r["name"], d=d_path(gs),
        b=[int(math.floor(bx0)), int(math.floor(by0)), int(math.ceil(bx1)), int(math.ceil(by1))],
        **label_anchor(r["geom"]),
    )

out = dict(
    width=round(W), height=round(H),
    proj=dict(lon0=LON0, lat1=LAT1, k=K, cosl=XSCALE, tps=tps_global, tps_w=tps_westeros),
    attribution="Côtes : Lands of Ice and Fire (jeffreylancaster/game-of-thrones) · Intérieur Westeros : Speculative World Map (cadaei, theMountainGoat, Tear, CC BY-NC-SA 3.0).",
    land=d_path(land_s),
    lakes=d_path(lakes_w.simplify(0.8, preserve_topology=True)),
    snow=d_path([r for r in regions if r["id"] == "au-dela-du-mur"][0]["geom"].simplify(1.4, preserve_topology=True)),
    rivers=d_path(rivers_w.simplify(0.9)),
    roads=d_path(roads_w.simplify(1.1)),
    wall=d_path(wall),
    seas=seas,
    regions=[reg_entry(r) for r in regions],
    provinces=prov_out,
    sprites=sprites,
    locations=locs,
)
OUT.parent.mkdir(parents=True, exist_ok=True)
json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(f"{OUT.name}: {OUT.stat().st_size/1e6:.2f} Mo, {len(prov_out)} provinces, {len(sprites)} sprites, {len(locs)} lieux, {W:.0f}x{H:.0f}")
