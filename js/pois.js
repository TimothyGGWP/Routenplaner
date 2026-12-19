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
  const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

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
      const cat = categorize(el.tags || {});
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

  async function fetchPois(coords, cum, cats, radiusM = 400, fetchFn) {
    if (!cats.length) return [];
    const f = fetchFn || fetch;
    const body = 'data=' + encodeURIComponent(buildQuery(coords, cum, cats, radiusM));
    let lastErr;
    for (const ep of ENDPOINTS) {
      try {
        const res = await f(ep, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
        if (!res.ok) throw new Error('Overpass HTTP ' + res.status);
        const json = await res.json();
        return place(json.elements || [], coords, cum, radiusM);
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  }

  const api = { CATS, fetchPois, buildQuery, place, longestGap };
  root.RP = root.RP || {}; root.RP.pois = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
