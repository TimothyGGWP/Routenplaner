#!/usr/bin/env python3
"""Zerlegt POIs (GeoJSON-Sequenzen aus osmium export) in Kacheln à 0,5° für den Routenplaner."""
import json, os, sys, shutil, math, time

def cat(t):
    a, s = t.get('amenity'), t.get('shop')
    if a in ('drinking_water', 'water_point') or t.get('drinking_water') == 'yes' and a not in ('toilets', 'cafe', 'fuel'): return 'water'
    if a == 'fuel': return 'fuel'
    if a == 'cafe' or s == 'bakery': return 'cafe'
    if s in ('supermarket', 'convenience', 'kiosk'): return 'shop'
    if s == 'bicycle' or a == 'bicycle_repair_station': return 'bike'
    if a == 'toilets': return 'toilets'
    return None

def center(g):
    pts = []
    def walk(c):
        if isinstance(c[0], (int, float)): pts.append(c)
        else:
            for x in c: walk(x)
    walk(g['coordinates'])
    return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)

out, files = sys.argv[1], sys.argv[2:]
tiles, n = {}, 0
for fn in files:
    with open(fn, encoding='utf-8') as f:
        for line in f:
            line = line.strip().lstrip('\x1e')
            if not line: continue
            try: ft = json.loads(line)
            except ValueError: continue
            t = ft.get('properties') or {}
            c = cat(t)
            if not c or not ft.get('geometry'): continue
            lon, lat = center(ft['geometry'])
            name = t.get('name') or t.get('brand') or t.get('operator') or ''
            extra = {}
            if t.get('opening_hours'): extra['h'] = t['opening_hours'][:80]
            if c == 'water' and t.get('seasonal'): extra['s'] = t['seasonal'][:20]
            key = f"{math.floor(lat * 2) / 2:.1f}_{math.floor(lon * 2) / 2:.1f}"
            row = [round(lat, 5), round(lon, 5), c, name[:60]]
            if extra: row.append(extra)
            tiles.setdefault(key, []).append(row); n += 1
tmp = os.path.join(out, 'tiles.new')
shutil.rmtree(tmp, ignore_errors=True); os.makedirs(tmp)
for k, rows in tiles.items():
    with open(os.path.join(tmp, k + '.json'), 'w', encoding='utf-8') as f: json.dump(rows, f, ensure_ascii=False, separators=(',', ':'))
old = os.path.join(out, 'tiles')
if os.path.exists(old): os.rename(old, old + '.old')
os.rename(tmp, old)
shutil.rmtree(old + '.old', ignore_errors=True)
with open(os.path.join(out, 'index.json'), 'w') as f: json.dump({'built': time.strftime('%Y-%m-%d'), 'count': n, 'tiles': len(tiles), 'size': 0.5}, f)
print(f'{n} POIs in {len(tiles)} Kacheln')
