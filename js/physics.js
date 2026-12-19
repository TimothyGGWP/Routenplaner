// Fahrzeit-Modell: Ø-Geschwindigkeit ODER Leistung + Gewicht (Physik je 100-m-Abschnitt)
(function (root) {
  const G = 9.81, RHO = 1.2, EFF = 0.975, CORNER = 0.96; // Antriebsverlust, Kurven/Kreuzungen
  const BIKE = {
    road:   { cda: 0.36, vmax: 15.3, crr: { paved: 0.0040, cobble: 0.0090, gravel: 0.0100, unpaved: 0.0150, unknown: 0.0050 } },
    gravel: { cda: 0.42, vmax: 12.5, crr: { paved: 0.0055, cobble: 0.0085, gravel: 0.0080, unpaved: 0.0120, unknown: 0.0065 } }
  };
  const SURF_VMAX = { gravel: 8.3, unpaved: 6.9, cobble: 8.3 }; // m/s ≈ 30 / 25 / 30 km/h

  function idxAt(cum, t) { let lo = 0, hi = cum.length - 1; while (lo < hi - 1) { const m = (lo + hi) >> 1; if (cum[m] <= t) lo = m; else hi = m; } return lo; }

  // Route -> Abschnitte {dx (m), g (Steigung, 0.05=5 %), surf}
  function profileFromRoute(route, stepKm = 0.1) {
    const { coords, cum, segs } = route, L = cum[cum.length - 1];
    const surfAt = new Array(coords.length).fill('unknown');
    segs.forEach(s => { for (let i = s.from; i <= s.to; i++) surfAt[i] = s.cls.surf; });
    const n = Math.max(1, Math.round(L / stepKm)), dx = L / n, z = [];
    for (let j = 0; j <= n; j++) {
      const t = j * dx, p = Math.min(idxAt(cum, t), coords.length - 2), span = (cum[p + 1] - cum[p]) || 1e-9;
      const a = coords[p][2], b = coords[p + 1][2];
      z.push(a == null || b == null ? 0 : a + (b - a) * Math.min(1, Math.max(0, (t - cum[p]) / span)));
    }
    const zs = z.map((v, j) => (z[Math.max(0, j - 1)] + v + z[Math.min(n, j + 1)]) / 3);
    const out = [];
    for (let j = 0; j < n; j++) {
      const g = Math.max(-0.2, Math.min(0.2, (zs[j + 1] - zs[j]) / (dx * 1000)));
      out.push({ dx: dx * 1000, g, surf: surfAt[Math.min(idxAt(cum, (j + 0.5) * dx), coords.length - 1)] });
    }
    return out;
  }
  function syntheticProfile(apk, bike) {
    const f = Math.min(0.45, apk / 60), up = Math.round(20 * f), out = [];
    for (let b = 0; b < 10; b++) for (let i = 0; i < 20; i++) {
      out.push({ dx: 100, g: i < up ? 0.06 : i < 2 * up ? -0.06 : 0, surf: bike === 'gravel' && i % 2 ? 'gravel' : 'paved' });
    }
    return out;
  }

  // Simulation bei konstanter Tretleistung Pp (bergab: Rollen) -> Zeit & Ø-Leistung
  function simulate(profile, rider, bike, Pp) {
    const B = BIKE[bike], m = rider.riderKg + rider.bikeKg;
    let t = 0, E = 0, dist = 0;
    for (const s of profile) {
      const th = Math.atan(s.g), fr = m * G * (Math.sin(th) + B.crr[s.surf] * Math.cos(th));
      const vmax = Math.min(B.vmax, SURF_VMAX[s.surf] || 99), k = 0.5 * RHO * B.cda;
      const solve = P => {
        const f = v => v * (fr + k * v * v) - P;
        if (f(vmax) <= 0) return vmax;
        let lo = 0.8, hi = vmax; if (f(lo) >= 0) return lo;
        for (let i = 0; i < 28; i++) { const mid = (lo + hi) / 2; if (f(mid) < 0) lo = mid; else hi = mid; }
        return (lo + hi) / 2;
      };
      let v, pw;
      if (s.g < -0.025) { v = solve(0); pw = 0; } else { v = solve(Pp * EFF); pw = Pp; }
      const dt = s.dx / v; t += dt; E += pw * dt; dist += s.dx;
    }
    const sec = t / CORNER;
    return { hours: sec / 3600, avgW: E / sec, avgKmh: dist / 1000 / (sec / 3600) };
  }

  function bisect(fn, lo, hi, target, increasing) {
    for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2, v = fn(mid); if ((v < target) === increasing) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }

  // rider: { kind:'speed', kmh, riderKg, bikeKg } | { kind:'power', watts, riderKg, bikeKg }
  function timeForProfile(profile, km, rider, bike) {
    if (rider.kind === 'power') {
      const Pp = bisect(p => simulate(profile, rider, bike, p).avgW, rider.watts * 0.5, rider.watts * 3, rider.watts, true);
      return simulate(profile, rider, bike, Pp);
    }
    const hours = km / rider.kmh;
    const Pp = bisect(p => simulate(profile, rider, bike, p).hours, 20, 1500, hours, false);
    const r = simulate(profile, rider, bike, Pp);
    return { hours, avgKmh: rider.kmh, avgW: r.avgW, needsW: Pp };
  }
  function rideTime(route, rider, bike) { return timeForProfile(profileFromRoute(route), route.lengthKm, rider, bike); }
  // typische Ø-Geschwindigkeit (km/h) für Zeit→Distanz-Umrechnung vor der Routenberechnung
  function typicalKmh(rider, bike, apk) {
    if (rider.kind === 'speed') return rider.kmh;
    return timeForProfile(syntheticProfile(apk, bike), 20, rider, bike).avgKmh;
  }

  const api = { rideTime, typicalKmh, simulate, profileFromRoute, syntheticProfile, timeForProfile };
  root.RP = root.RP || {}; root.RP.physics = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
