// POIs entlang der Route über die Overpass API
(function (root) {
  const geo = (root.RP && root.RP.geo) || require('./geo.js');

  const CATS = {
    water:   { label: 'Wasser',        emoji: '🚰', q: ['nwr["amenity"="drinking_water"]', 'nwr["amenity"="water_point"]'] },
    fuel:    { label: 'Tankstelle',    emoji: '⛽', q: ['nwr["amenity"="fuel"]'] },
    cafe:    { label: 'Café / Bäcker', emoji: '☕', q: ['nwr["amenity"="cafe"]', 'nwr["shop"="bakery"]'] },
    shop:    { label: 'Supermarkt',    emoji: '🛒', q: ['nwr["shop"~"^(supermarket|convenience)$"]'] },
    bike:    { label: 'Fahrrad',       emoji: '🔧', q: ['nwr["shop"="bicycle"]', 'nwr["amenity"="bicycle_repair_station"]'] },
    toilets: { label: 'WC',            emoji: '🚻', q: ['nwr["amenity"="toilets"]'] }
  };
  const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

  function buildQuery(coords, cum, cats, radiusM) {
    const lengthKm = cum[cum.length - 1];
    const step = Math.max(0.8, lengthKm / 220);
    const pts = geo.sampleEvery(coords, cum, step).map(s => s.p[1].toFixed(5) + ',' + s.p[0].toFixed(5)).join(',');
    const parts = [];
    cats.forEach(c => CATS[c].q.forEach(q => parts.push(`${q}(around:${radiusM},${pts});`)));
    return `[out:json][timeout:30];(${parts.join('')});out center tags;`;
  }

  function categorize(tags) {
    if (tags.amenity === 'drinking_water' || tags.amenity === 'water_point') return 'water';
    if (tags.amenity === 'fuel') return 'fuel';
    if (tags.amenity === 'cafe' || tags.shop === 'bakery') return 'cafe';
    if (tags.shop === 'supermarket' || tags.shop === 'convenience') return 'shop';
    if (tags.shop === 'bicycle' || tags.amenity === 'bicycle_repair_station') return 'bike';
    if (tags.amenity === 'toilets') return 'toilets';
    return null;
  }

  function place(elements, coords, cum, radiusM) {
    const dense = geo.sampleEvery(coords, cum, 0.15);
    const seen = new Set(), out = [];
    for (const el of elements) {
      const lat = el.lat != null ? el.lat : el.center && el.center.lat, lon = el.lon != null ? el.lon : el.center && el.center.lon;
      if (lat == null) continue;
      const cat = el.cat || categorize(el.tags || {});
      if (!cat) continue;
      const key = cat + lat.toFixed(4) + lon.toFixed(4);
      if (seen.has(key)) continue; seen.add(key);
      let best = null, bd = Infinity;
      for (const s of dense) { const d = geo.haversine([lon, lat], s.p); if (d < bd) { bd = d; best = s; } }
      if (bd * 1000 > radiusM * 1.3) continue;
      const t = el.tags || {};
      out.push({ cat, lat, lon, name: t.name || t.brand || t.operator || CATS[cat].label, km: best.km, offM: Math.round(bd * 1000), tags: t });
    }
    return out.sort((a, b) => a.km - b.km);
  }

  // Längste Strecke ohne Versorgung (Wasser/Laden/Café/Tanke)
  function longestGap(pois, lengthKm, cats) {
    const kms = [0, ...pois.filter(p => cats.includes(p.cat)).map(p => p.km), lengthKm].sort((a, b) => a - b);
    let best = { km: 0, from: 0, to: 0 };
    for (let i = 1; i < kms.length; i++) if (kms[i] - kms[i - 1] > best.km) best = { km: kms[i] - kms[i - 1], from: kms[i - 1], to: kms[i] };
    return best;
  }

  // 1) eigene POI-Kacheln vom Server (/pois/tiles/LAT_LON.json, 0,5°), 2) sonst Overpass (Rechteck-Abfrage)
  let localIndex;   // undefined = unbekannt, null = nicht vorhanden
  const tileCache = new Map();
  async function localElements(coords, f) {
    if (localIndex === undefined) {
      try { const r = await f('pois/index.json', { cache: 'no-cache' }); localIndex = r.ok ? await r.json() : null; } catch (e) { localIndex = null; }
    }
    if (!localIndex) return null;
    const sz = localIndex.size || 0.5, keys = new Set();
    coords.forEach(c => keys.add((Math.floor(c[1] / sz) * sz).toFixed(1) + '_' + (Math.floor(c[0] / sz) * sz).toFixed(1)));
    const els = [];
    await Promise.all([...keys].map(async k => {
      if (!tileCache.has(k)) tileCache.set(k, f('pois/tiles/' + k + '.json').then(r => r.ok ? r.json() : []).catch(() => []));
      (await tileCache.get(k)).forEach(row => {
        const t = { name: row[3] || undefined }; if (row[4] && row[4].h) t.opening_hours = row[4].h;
        els.push({ lat: row[0], lon: row[1], cat: row[2], tags: t });
      });
    }));
    return els;
  }
  function bboxQuery(coords, cats, radiusM) {
    let s = 90, w = 180, n = -90, e = -180;
    coords.forEach(c => { s = Math.min(s, c[1]); n = Math.max(n, c[1]); w = Math.min(w, c[0]); e = Math.max(e, c[0]); });
    const d = radiusM / 111000, dl = d / Math.cos(((s + n) / 2) * Math.PI / 180);
    const bb = [s - d, w - dl, n + d, e + dl].map(x => x.toFixed(4)).join(',');
    const parts = []; cats.forEach(c => CATS[c].q.forEach(q => parts.push(q + ';')));
    return `[out:json][timeout:25][bbox:${bb}];(${parts.join('')});out center tags qt;`;
  }
  async function overpassElements(coords, cats, radiusM, f) {
    const body = 'data=' + encodeURIComponent(bboxQuery(coords, cats, radiusM));
    let lastErr;
    for (const ep of ENDPOINTS) {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, tm = ctl && setTimeout(() => ctl.abort(), 30000);
      try {
        const res = await f(ep, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: ctl && ctl.signal });
        const text = await res.text();
        if (!res.ok || text[0] !== '{') throw new Error(res.status === 429 || /capacity|busy|rate/i.test(text) ? 'Overpass überlastet' : 'Overpass HTTP ' + res.status);
        return JSON.parse(text).elements || [];
      } catch (e) { lastErr = e.name === 'AbortError' ? new Error('Overpass antwortet nicht') : e; }
      finally { tm && clearTimeout(tm); }
    }
    throw lastErr;
  }
  async function fetchPois(coords, cum, cats, radiusM = 400, fetchFn) {
    if (!cats.length) return [];
    const f = fetchFn || fetch;
    const local = await localElements(coords, f);
    const els = local ? local.filter(e => cats.includes(e.cat)) : await overpassElements(coords, cats, radiusM, f);
    const res = place(els, coords, cum, radiusM);
    res.source = local ? 'server' : 'overpass';
    return res;
  }

  const api = { CATS, fetchPois, buildQuery, bboxQuery, place, longestGap };
  root.RP = root.RP || {}; root.RP.pois = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
