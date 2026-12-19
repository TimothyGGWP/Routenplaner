// Geometrie-Helfer (Koordinaten immer als [lon, lat, ele?])
(function (root) {
  const R = 6371.0088;
  const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;

  function haversine(a, b) {
    const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function destination(p, bearingDeg, distKm) {
    const br = rad(bearingDeg), d = distKm / R, lat1 = rad(p[1]), lon1 = rad(p[0]);
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
    const lon2 = lon1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
    return [deg(lon2), deg(lat2)];
  }
  function bearing(a, b) {
    const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
    const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
    return (deg(Math.atan2(y, x)) + 360) % 360;
  }
  function cumulative(coords) {
    const c = [0];
    for (let i = 1; i < coords.length; i++) c.push(c[i - 1] + haversine(coords[i - 1], coords[i]));
    return c;
  }
  // Höhenmeter mit Hysterese (filtert Rauschen)
  function ascent(coords, thr = 2.5) {
    let ref = null, up = 0, down = 0;
    for (const c of coords) {
      const z = c[2];
      if (z == null || isNaN(z)) continue;
      if (ref == null) { ref = z; continue; }
      if (z - ref > thr) { up += z - ref; ref = z; }
      else if (ref - z > thr) { down += ref - z; ref = z; }
    }
    return { up, down };
  }
  // Punkte im festen Abstand entlang der Linie
  function sampleEvery(coords, cum, stepKm) {
    const out = [];
    let next = 0;
    for (let i = 0; i < coords.length; i++) {
      if (cum[i] >= next) { out.push({ i, km: cum[i], p: coords[i] }); next = cum[i] + stepKm; }
    }
    const last = coords.length - 1;
    if (!out.length || out[out.length - 1].i !== last) out.push({ i: last, km: cum[last], p: coords[last] });
    return out;
  }
  function cellKey(p, cellDeg, cosLat) {
    return Math.floor(p[1] / cellDeg) + ':' + Math.floor(p[0] * cosLat / cellDeg);
  }
  // Anteil der Strecke, die auf bereits befahrenen Wegen (> minGapKm vorher) liegt
  function selfOverlap(coords, cum, cellM = 150, minGapKm = 0.6) {
    const samples = sampleEvery(coords, cum, 0.1);
    const cellDeg = cellM / 111320, cosLat = Math.cos(rad(coords[0][1]));
    const seen = new Map();
    let over = 0;
    const total = cum[cum.length - 1];
    samples.forEach((s, idx) => {
      const seg = idx ? s.km - samples[idx - 1].km : 0;
      const ky = Math.floor(s.p[1] / cellDeg), kx = Math.floor(s.p[0] * cosLat / cellDeg);
      let hit = false;
      for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1 && !hit; dx++) {
        const km = seen.get((ky + dy) + ':' + (kx + dx));
        if (km != null && s.km - km > minGapKm && km > 0.4 && s.km < total - 0.4) hit = true;
      }
      if (hit) over += seg;
      const k = ky + ':' + kx;
      if (!seen.has(k)) seen.set(k, s.km);
    });
    return Math.min(1, over / Math.max(total, 0.1));
  }
  // Anteil von A, der nahe an B liegt (für Varianten-Diversität)

  // Sackgassen/Wendeschleifen aus einer Route schneiden: Punkt-Folgen, die exakt wieder zurückführen
  // (A-B-C-B-A) oder kleine Schleifen (< loopKm) zum selben Knoten werden entfernt. route: {coords, segs, cum}
  function trimRoute(route, loopKm = 0.6) {
    const c = route.coords, n = c.length;
    if (n < 4) return route;
    const segOf = new Array(n).fill(0);
    (route.segs || []).forEach((s, si) => { for (let i = s.from + 1; i <= s.to; i++) segOf[i] = si; });
    const key = p => Math.round(p[0] * 1e6) + ',' + Math.round(p[1] * 1e6);
    const st = [], km = [];       // Stapel mit Originalindizes, kumulierte km auf dem Stapel
    let removed = 0;
    for (let i = 0; i < n; i++) {
      const k = key(c[i]);
      if (st.length >= 2 && key(c[st[st.length - 2]]) === k) { st.pop(); km.pop(); removed++; continue; }   // Umkehr
      let cut = -1;
      for (let j = st.length - 3; j >= Math.max(0, st.length - 80); j--) {
        if (km[km.length - 1] - km[j] > loopKm) break;
        if (key(c[st[j]]) === k) { cut = j; break; }
      }
      if (cut >= 0) { removed += st.length - 1 - cut; st.length = cut + 1; km.length = cut + 1; continue; }
      km.push(st.length ? km[km.length - 1] + haversine(c[st[st.length - 1]], c[i]) : 0);
      st.push(i);
    }
    if (!removed) return route;
    const coords = st.map(i => c[i]), cum = cumulative(coords), segs = [];
    if (route.segs && route.segs.length) {
      for (let k = 1; k < st.length; k++) {
        const si = segOf[st[k]], last = segs[segs.length - 1];
        if (last && last.si === si && last.to === k - 1) last.to = k;
        else segs.push({ si, from: k - 1, to: k });
      }
      segs.forEach(s => { const o = route.segs[s.si]; s.tags = o.tags; s.cls = o.cls; s.dist = (cum[s.to] - cum[s.from]) * 1000; delete s.si; });
    }
    return { coords, segs, cum, lengthKm: cum[cum.length - 1], trimmedKm: route.cum[n - 1] - cum[cum.length - 1] };
  }

  function similarity(a, cumA, b, cumB, cellM = 200) {
    const cellDeg = cellM / 111320, cosLat = Math.cos(rad(a[0][1]));
    const set = new Set();
    sampleEvery(b, cumB, 0.15).forEach(s => set.add(cellKey(s.p, cellDeg, cosLat)));
    const sa = sampleEvery(a, cumA, 0.15);
    let hit = 0;
    for (const s of sa) {
      const ky = Math.floor(s.p[1] / cellDeg), kx = Math.floor(s.p[0] * cosLat / cellDeg);
      let h = false;
      for (let dy = -1; dy <= 1 && !h; dy++) for (let dx = -1; dx <= 1 && !h; dx++) if (set.has((ky + dy) + ':' + (kx + dx))) h = true;
      if (h) hit++;
    }
    return hit / sa.length;
  }
  // gleichmäßig neu abtasten (interpoliert), damit auch grobe Geometrie sauber verglichen wird
  function resample(coords, cum, stepKm) {
    const total = cum[cum.length - 1], out = [];
    let p = 0;
    for (let km = 0; km <= total + 1e-9; km += stepKm) {
      while (p < coords.length - 2 && cum[p + 1] < km) p++;
      const span = (cum[p + 1] - cum[p]) || 1e-9, t = Math.min(1, Math.max(0, (km - cum[p]) / span));
      out.push({ km, p: [coords[p][0] + (coords[p + 1][0] - coords[p][0]) * t, coords[p][1] + (coords[p + 1][1] - coords[p][1]) * t] });
    }
    return out;
  }
  /**
   * Hin-und-zurück-Strecken: Stellen, die in Gegenrichtung ein zweites Mal befahren werden.
   * Liefert backKm (Länge der doppelt befahrenen Stücke, einfach gezählt) und spurs (Sackgassen/Stichfahrten mit Spitze).
   */
  function backtracks(coords, cum, o) {
    o = o || {};
    const step = 0.02, maxDist = o.maxDistKm || 0.022, minGap = 0.12, edge = 0.25;
    const total = cum[cum.length - 1];
    const S = resample(coords, cum, step);
    if (S.length < 10) return { backKm: 0, spurs: [] };
    const br = S.map((s, i) => i < S.length - 1 ? bearing(s.p, S[i + 1].p) : bearing(S[i - 1].p, s.p));
    const cellDeg = 0.025 / 111.32, cosLat = Math.cos(rad(coords[0][1])), grid = new Map();
    const cell = p => [Math.floor(p[1] / cellDeg), Math.floor(p[0] * cosLat / cellDeg)];
    S.forEach((s, i) => { const [y, x] = cell(s.p), k = y + ':' + x; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
    const partner = new Array(S.length).fill(-1), best = new Array(S.length).fill(Infinity), flag = new Array(S.length).fill(false);
    for (let i = 0; i < S.length; i++) {
      if (S[i].km < edge || S[i].km > total - edge) continue;
      const [y, x] = cell(S[i].p);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const list = grid.get((y + dy) + ':' + (x + dx)); if (!list) continue;
        for (const j of list) {
          if (j <= i || S[j].km - S[i].km < minGap || S[j].km > total - edge) continue;
          const d = haversine(S[i].p, S[j].p); if (d > maxDist) continue;
          const diff = Math.abs(((br[i] - br[j] + 540) % 360) - 180);
          if (diff < 130) continue;                      // nur Gegenrichtung (≈180°)
          flag[i] = flag[j] = true;
          if (d < best[i]) { best[i] = d; partner[i] = j; }
        }
      }
    }
    let flaggedKm = 0;
    for (let i = 0; i < S.length - 1; i++) if (flag[i]) flaggedKm += S[i + 1].km - S[i].km;
    // zusammenhängende Läufe -> Spitzen
    const spurs = []; let run = null;
    for (let i = 0; i < S.length; i++) {
      if (flag[i] && partner[i] > i) {
        if (run && i - run.last <= 3) { run.last = i; if (S[partner[i]].km - S[i].km > run.span) { run.span = S[partner[i]].km - S[i].km; run.a = i; run.b = partner[i]; } }
        else { if (run) spurs.push(run); run = { first: i, last: i, span: S[partner[i]].km - S[i].km, a: i, b: partner[i] }; }
      }
    }
    if (run) spurs.push(run);
    const out = spurs.map(r => {
      const tipKm = (S[r.a].km + S[r.b].km) / 2;
      return { tipKm, lengthKm: (S[r.b].km - S[r.a].km) / 2, tip: S[Math.round((r.a + r.b) / 2)].p };
    });
    return { backKm: flaggedKm / 2, spurs: out };
  }
  function toGPX(name, coords) {
    const esc = s => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
    const pts = coords.map(c => `<trkpt lat="${c[1].toFixed(6)}" lon="${c[0].toFixed(6)}">${c[2] != null ? `<ele>${(+c[2]).toFixed(1)}</ele>` : ''}</trkpt>`).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Rundtouren-Planer" xmlns="http://www.topografix.com/GPX/1/1">\n<trk><name>${esc(name)}</name><trkseg>\n${pts}\n</trkseg></trk>\n</gpx>\n`;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  const api = { haversine, destination, bearing, cumulative, ascent, sampleEvery, selfOverlap, resample, backtracks, similarity, trimRoute, toGPX, mulberry32, rad, deg };
  root.RP = root.RP || {}; root.RP.geo = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
