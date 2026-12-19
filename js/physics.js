// Fahrzeit-Modell: Ø-Geschwindigkeit ODER Leistung + Gewicht (Physik je 100-m-Abschnitt)
// optional mit Wetter: Wind (Gegen-/Rückenwind je Abschnitt, zeitabhängig) und Luftdichte aus Temperatur/Höhe
(function (root) {
  const G = 9.81, EFF = 0.975;                         // Antriebsverlust (Kette, Lager)
  const CORNER = { road: 0.955, gravel: 0.94 };         // Kurven, Kreuzungen, Ampeln, Anfahren
  // CdA je Sitzposition (m²); Gravel: breitere Reifen/Lenker, aufrechter
  const CDA = { road: { hoods: 0.35, drops: 0.31, upright: 0.42 }, gravel: { hoods: 0.39, drops: 0.35, upright: 0.46 } }; // für 75 kg Fahrer
  const VMAX = { road: 16.0, gravel: 13.0 };            // m/s ≈ 58 / 47 km/h (Abfahrt, gebremst)
  const CRR = {
    road:   { paved: 0.0050, cobble: 0.0120, gravel: 0.0150, unpaved: 0.0200, unknown: 0.0060 },
    gravel: { paved: 0.0060, cobble: 0.0110, gravel: 0.0120, unpaved: 0.0170, unknown: 0.0080 }
  };
  const SURF_VMAX = { gravel: 9.0, unpaved: 7.5, cobble: 8.3 }; // m/s ≈ 32 / 27 / 30 km/h
  const WIND_HEIGHT = 0.6;  // Wind in 10 m Höhe -> auf Fahrerhöhe (~1 m, Felder/Hecken) ca. 60 %

  function idxAt(cum, t) { let lo = 0, hi = cum.length - 1; while (lo < hi - 1) { const m = (lo + hi) >> 1; if (cum[m] <= t) lo = m; else hi = m; } return lo; }
  const rad = d => d * Math.PI / 180;
  function bearing(a, b) {
    const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1])),
      x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  // Route -> Abschnitte {dx (m), g (Steigung), surf, brg (Fahrtrichtung °), z (Höhe m)}
  function profileFromRoute(route, stepKm = 0.1) {
    const { coords, cum, segs } = route, L = cum[cum.length - 1];
    const surfAt = new Array(coords.length).fill('unknown');
    segs.forEach(s => { for (let i = s.from; i <= s.to; i++) surfAt[i] = s.cls.surf; });
    const n = Math.max(1, Math.round(L / stepKm)), dx = L / n, z = [], pos = [];
    for (let j = 0; j <= n; j++) {
      const t = j * dx, p = Math.min(idxAt(cum, t), coords.length - 2), span = (cum[p + 1] - cum[p]) || 1e-9;
      const f = Math.min(1, Math.max(0, (t - cum[p]) / span)), a = coords[p], b = coords[p + 1];
      z.push(a[2] == null || b[2] == null ? 0 : a[2] + (b[2] - a[2]) * f);
      pos.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
    const zs = z.map((v, j) => (z[Math.max(0, j - 1)] + v + z[Math.min(n, j + 1)]) / 3);
    const out = [];
    for (let j = 0; j < n; j++) {
      const g = Math.max(-0.2, Math.min(0.2, (zs[j + 1] - zs[j]) / (dx * 1000)));
      out.push({ dx: dx * 1000, g, surf: surfAt[Math.min(idxAt(cum, (j + 0.5) * dx), coords.length - 1)], brg: bearing(pos[j], pos[j + 1]), z: zs[j] });
    }
    return out;
  }
  function syntheticProfile(apk, bike) {
    const f = Math.min(0.45, apk / 60), up = Math.round(20 * f), out = [];
    for (let b = 0; b < 10; b++) for (let i = 0; i < 20; i++) {
      out.push({ dx: 100, g: i < up ? 0.06 : i < 2 * up ? -0.06 : 0, surf: bike === 'gravel' && i % 2 ? 'gravel' : 'paved', brg: 0, z: 50 });
    }
    return out;
  }

  // Wetter: { t:[unix s], ws:[m/s in 10 m], wd:[° woher], temp:[°C] } -> Werte zur Zeit tt (lineare Interpolation)
  function wxAt(wx, tt) {
    const T = wx.t; let i = 0;
    if (tt <= T[0]) i = 0; else if (tt >= T[T.length - 1]) i = T.length - 2; else while (T[i + 1] < tt) i++;
    const f = Math.min(1, Math.max(0, (tt - T[i]) / ((T[i + 1] - T[i]) || 1)));
    const lerp = k => wx[k][i] + (wx[k][i + 1] - wx[k][i]) * f;
    // Windrichtung als Vektor interpolieren
    const u = lerp2(wx, i, f, 'u'), v = lerp2(wx, i, f, 'v');
    return { ws: Math.hypot(u, v), wd: (Math.atan2(u, v) * 180 / Math.PI + 360) % 360, temp: lerp('temp') };
  }
  function lerp2(wx, i, f, k) {
    if (!wx._u) { wx._u = wx.ws.map((s, j) => s * Math.sin(rad(wx.wd[j]))); wx._v = wx.ws.map((s, j) => s * Math.cos(rad(wx.wd[j]))); }
    const a = k === 'u' ? wx._u : wx._v; return a[i] + (a[i + 1] - a[i]) * f;
  }
  const airDensity = (tempC, z) => 1.225 * (288.15 / (273.15 + tempC)) * Math.exp(-(z || 0) / 8500);

  // Simulation bei Tretleistung Pp (bergab abnehmend bis Rollen) -> Zeit & Ø-Leistung
  // env: { cda, wx?, t0? (unix s), shelter? }
  function simulate(profile, rider, bike, Pp, env) {
    env = env || {};
    const crr = CRR[bike], m = rider.riderKg + rider.bikeKg + 1.5, cda = env.cda || CDA[bike].hoods, corner = CORNER[bike];
    const wf = WIND_HEIGHT * (env.shelter == null ? 1 : env.shelter);
    let t = 0, E = 0, dist = 0, headSum = 0;
    for (const s of profile) {
      let rho = 1.225 * Math.exp(-(s.z || 0) / 8500), hw = 0;
      if (env.wx) {
        const w = wxAt(env.wx, env.t0 + t / corner);
        rho = airDensity(w.temp, s.z);
        hw = w.ws * wf * Math.cos(rad(w.wd - s.brg));      // + Gegenwind, − Rückenwind
      } else if (env.tempC != null) rho = airDensity(env.tempC, s.z);
      const th = Math.atan(s.g), fr = m * G * (Math.sin(th) + crr[s.surf] * Math.cos(th));
      const vmax = Math.min(VMAX[bike], SURF_VMAX[s.surf] || 99), k = 0.5 * rho * cda;
      const solve = P => {
        const f = v => v * (fr + k * (v + hw) * Math.abs(v + hw)) - P;
        if (f(vmax) <= 0) return vmax;
        let lo = 0.8, hi = vmax; if (f(lo) >= 0) return lo;
        for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (f(mid) < 0) lo = mid; else hi = mid; }
        return (lo + hi) / 2;
      };
      // bergab: Tretleistung fällt von 100 % bei −1,5 % auf 0 bei −5 %
      const pf = s.g >= -0.015 ? 1 : Math.max(0, 1 - (-0.015 - s.g) / 0.035);
      const pw = Pp * pf, v = solve(pw * EFF);
      const dt = s.dx / v; t += dt; E += pw * dt; dist += s.dx; headSum += hw * s.dx;
    }
    const sec = t / corner;
    return { hours: sec / 3600, avgW: E / sec, avgKmh: dist / 1000 / (sec / 3600), headwind: dist ? headSum / dist : 0 };
  }

  function bisect(fn, lo, hi, target, increasing) {
    for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2, v = fn(mid); if ((v < target) === increasing) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }

  // rider: { kind:'speed', kmh, riderKg, bikeKg, pos } | { kind:'power', watts, riderKg, bikeKg, pos }
  // Stirnfläche wächst mit dem Körpergewicht (≈ Masse^0,4)
  function envFor(rider, bike, env) { return Object.assign({ cda: CDA[bike][rider.pos || 'hoods'] * Math.pow((rider.riderKg || 75) / 75, 0.4) }, env || {}); }
  function timeForProfile(profile, km, rider, bike, env) {
    const e = envFor(rider, bike, env);
    if (rider.kind === 'power') {
      const Pp = bisect(p => simulate(profile, rider, bike, p, e).avgW, rider.watts * 0.5, rider.watts * 3, rider.watts, true);
      return simulate(profile, rider, bike, Pp, e);
    }
    // Ø-Tempo-Modus: das Tempo gilt bei Windstille; mit Wetter wird bei gleicher Leistung neu gerechnet
    const hours = km / rider.kmh, calm = Object.assign({}, e, { wx: null });
    const Pp = bisect(p => simulate(profile, rider, bike, p, calm).hours, 20, 1500, hours, false);
    if (!e.wx) { const r = simulate(profile, rider, bike, Pp, e); return { hours, avgKmh: rider.kmh, avgW: r.avgW, needsW: Pp, headwind: 0 }; }
    const r = simulate(profile, rider, bike, Pp, e);
    return { hours: r.hours, avgKmh: r.avgKmh, avgW: r.avgW, needsW: Pp, headwind: r.headwind, calmHours: hours };
  }
  function rideTime(route, rider, bike, env) { return timeForProfile(profileFromRoute(route), route.lengthKm, rider, bike, env); }
  function typicalKmh(rider, bike, apk) {
    if (rider.kind === 'speed') return rider.kmh;
    return timeForProfile(syntheticProfile(apk, bike), 20, rider, bike).avgKmh;
  }

  const api = { rideTime, typicalKmh, simulate, profileFromRoute, syntheticProfile, timeForProfile, wxAt, airDensity, CDA };
  root.RP = root.RP || {}; root.RP.physics = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
