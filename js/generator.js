// Rundtouren-Generator: Kandidaten erzeugen, routen, bewerten, beste Varianten wählen
(function (root) {
  const geo = (root.RP && root.RP.geo) || require('./geo.js');

  const TERRAIN = {            // Höhenmeter pro km
    flat:  { label: 'flach',  min: 0,  max: 6,  mid: 4 },
    wavy:  { label: 'wellig', min: 6,  max: 12, mid: 9 },
    hilly: { label: 'bergig', min: 12, max: 40, mid: 16 }
  };

  function summarize(route) {
    const total = route.segs.reduce((a, s) => a + s.dist, 0) || 1;
    const sh = { paved: 0, cobble: 0, gravel: 0, unpaved: 0, unknown: 0, main: 0, minor: 0, quiet: 0, track: 0, path: 0, cycleway: 0, sidepath: 0 };
    const diffHist = [0, 0, 0, 0, 0, 0];
    route.segs.forEach(s => {
      const w = s.dist / total;
      sh[s.cls.surf] += w; sh[s.cls.road] += w;
      if (s.cls.sidepath) sh.sidepath += w;
      diffHist[s.cls.diff] += w;
    });
    const asc = geo.ascent(route.coords), bt = geo.backtracks(route.coords, route.cum);
    return {
      km: route.lengthKm, up: asc.up, down: asc.down, apk: asc.up / Math.max(route.lengthKm, 0.1),
      overlap: geo.selfOverlap(route.coords, route.cum), share: sh, diffHist,
      backKm: bt.backKm, spurs: bt.spurs
    };
  }

  // Strafpunkte: kleiner = besser
  function score(m, o) {
    let s = 0;
    if (o.targetHours && m.hours) s += Math.abs(m.hours - o.targetHours) / o.targetHours * 10;
    else s += Math.abs(m.km - o.distanceKm) / o.distanceKm * 10;
    const t = TERRAIN[o.terrain];
    const out = m.apk < t.min ? t.min - m.apk : m.apk > t.max ? m.apk - t.max : 0;
    s += out / 4;
    const spurs = (m.spurs || []).filter(sp => sp.lengthKm >= 0.15 && sp.lengthKm < 4).length;
    s += m.overlap * 8 + m.backKm * 6 + spurs * 4;
    const sh = m.share, p = o.prefs || {};
    if (o.mode === 'road') {
      s += (sh.unpaved + sh.gravel) * 200 + sh.cobble * 4;   // Schotter ist beim Rennrad tabu
      s += sh.main * 6 + sh.minor * (p.traffic >= 2 ? 3 : p.traffic >= 1 ? 1.5 : 0.5);
      if (p.sidepath === 'avoid') s += sh.sidepath * 8;
      else if (p.sidepath === 'prefer') s -= sh.sidepath * 3;
    } else {
      const maxD = p.maxDiff != null ? p.maxDiff : 3;
      let over = 0;
      for (let d = maxD + 1; d <= 5; d++) over += m.diffHist[d];
      s += over * 10;
      const maxAsph = (p.maxAsphalt != null ? p.maxAsphalt : 40) / 100;
      const asph = sh.paved + sh.cobble;
      if (asph > maxAsph) s += (asph - maxAsph) * 8;
      s += sh.main * 6;
      if (p.sidepath === 'avoid') s += sh.sidepath * 4;
    }
    return s;
  }

  function candidateSpecs(o, rng, n) {
    const specs = [];
    for (let i = 0; i < n; i++) {
      let b;
      if (o.bearing != null) b = o.bearing + (i / Math.max(n - 1, 1) - 0.5) * 70 + (rng() - 0.5) * 10;
      else b = (360 / n) * i + (rng() - 0.5) * (360 / n) * 0.6;
      const k = 3 + Math.floor(rng() * 2);               // 3–4 Zwischenpunkte
      specs.push({ bearing: (b + 360) % 360, k, dir: rng() < 0.5 ? 1 : -1, jit: Array.from({ length: k }, () => 0.8 + rng() * 0.4), off: Array.from({ length: k }, () => ({ r: 0, t: 0 })) });
    }
    return specs;
  }

  // Zwischenpunkte auf einem Kreis, auf dessen Rand der Start liegt
  function waypoints(start, D, spec, scale) {
    const r = D / (2 * Math.PI * 1.3) * scale;
    const center = geo.destination(start, spec.bearing, r);
    const startAng = (spec.bearing + 180) % 360;
    const out = [];
    for (let j = 1; j <= spec.k; j++) {
      const ang = startAng + spec.dir * j * 360 / (spec.k + 1);
      const off = (spec.off && spec.off[j - 1]) || { r: 0, t: 0 };
      const rad_ = Math.max(0.3, r * spec.jit[j - 1] + off.r);
      out.push(geo.destination(center, ang + spec.dir * geo.deg(off.t / rad_), rad_));
    }
    return out;
  }

  async function pool(tasks, limit, onDone) {
    const res = new Array(tasks.length);
    let next = 0, done = 0;
    async function worker() {
      while (next < tasks.length) {
        const i = next++;
        try { res[i] = { ok: await tasks[i]() }; } catch (e) { res[i] = { err: e }; }
        done++; if (onDone) onDone(done, tasks.length);
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
    return res;
  }

  /**
   * o: { start:[lon,lat], distanceKm, terrain, bearing|null, mode:'road'|'gravel', profile, prefs, candidates, seed, signal }
   * deps: { route(lonlats, profile, signal) -> {coords, segs, cum, lengthKm}, onProgress(done,total), concurrency }
   */
  async function generate(o, deps) {
    const rng = geo.mulberry32(o.seed != null ? o.seed : (Math.random() * 1e9) | 0);
    const n = o.candidates || 9;
    const specs = candidateSpecs(o, rng, n);
    const finals = []; let learned = 1;                 // Umwegfaktor der Region: spätere Kandidaten starten damit
    const tasks = specs.map(spec => async () => {
      let scale = learned, route = null, fixes = 0, wps = [];
      for (let it = 0; it < 4; it++) {
        if (o.signal && o.signal.aborted) throw new Error('abgebrochen');
        wps = waypoints(o.start, o.distanceKm, spec, scale);
        route = geo.trimRoute(await deps.route([o.start, ...wps, o.start], o.profile, o.signal));   // Sackgassen direkt herausschneiden
        // Sackgassen-Reparatur: Zwischenpunkt, an dem die Route hinein- und wieder herausfährt, verschieben
        const spurs = geo.backtracks(route.coords, route.cum).spurs.filter(sp => sp.lengthKm >= 0.15 && sp.lengthKm < 4);   // lange "Spuren" = gemeinsame Start-/Ziel-Straße, nicht reparierbar
        if (spurs.length && fixes < 2) {
          fixes++;
          for (const sp of spurs) {
            let bi = -1, bd = 0.9;
            wps.forEach((w, i) => { const d = geo.haversine(w, sp.tip); if (d < bd) { bd = d; bi = i; } });
            if (bi >= 0) {
              const sgn = (fixes % 2 ? 1 : -1) * (rng() < 0.5 ? 1 : -1);
              spec.off[bi] = { r: sgn * (0.4 + 0.4 * fixes), t: (rng() - 0.5) * 0.8 * fixes };
            }
          }
          continue;
        }
        const ratio = (o.targetHours && deps.timeFn) ? o.targetHours / deps.timeFn(route).hours : o.distanceKm / route.lengthKm;
        if (Math.abs(ratio - 1) < 0.07) break;
        scale *= Math.pow(ratio, 0.95);
      }
      finals.push(scale); finals.sort((a, b) => a - b); learned = finals[Math.floor(finals.length / 2)];
      const metrics = summarize(route);
      if (deps.timeFn) { const t = deps.timeFn(route); metrics.hours = t.hours; metrics.avgKmh = t.avgKmh; metrics.avgW = t.avgW; metrics.needsW = t.needsW; }
      return { route, metrics, score: score(metrics, o), spec, wps };
    });
    const results = await pool(tasks, deps.concurrency || 3, deps.onProgress);
    const good = results.filter(r => r.ok).map(r => r.ok).sort((a, b) => a.score - b.score);
    if (!good.length) {
      const e = results.find(r => r.err);
      throw new Error('Keine Route berechnet' + (e ? ': ' + e.err.message : ''));
    }
    const picked = [];
    for (const c of good) {
      if (picked.every(p => geo.similarity(c.route.coords, c.route.cum, p.route.coords, p.route.cum) < 0.6)) picked.push(c);
      if (picked.length >= 3) break;
    }
    return { variants: picked, failed: results.filter(r => r.err).length, total: n };
  }

  const api = { generate, summarize, score, waypoints, candidateSpecs, TERRAIN };
  root.RP = root.RP || {}; root.RP.generator = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
