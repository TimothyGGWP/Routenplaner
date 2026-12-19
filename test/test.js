// Logik-Test mit simuliertem BRouter (gerade Linien + Fake-Höhen, Wegtags nach Wunsch)
const assert = require('assert');
const geo = require('../js/geo.js'), phy = require('../js/physics.js'), br = require('../js/brouter.js'), gen = require('../js/generator.js'), pois = require('../js/pois.js');

// Fake-Router: interpoliert zwischen Wegpunkten, Umweg-Faktor 1.3, Messages mit Tags
function fakeRoute(lonlats, profile, spurFn) {
  const coords = [];
  for (let i = 1; i < lonlats.length; i++) {
    const a = lonlats[i - 1], b = lonlats[i], n = 40;
    for (let k = (i === 1 ? 0 : 1); k <= n; k++) {
      const t = k / n, lon = +(a[0] + (b[0] - a[0]) * t).toFixed(6), lat = +(a[1] + (b[1] - a[1]) * t + 0.002 * Math.sin(t * Math.PI) * 1.3).toFixed(6);
      coords.push([lon, lat, 100 + 15 * Math.sin(coords.length / 6)]);
    }
    if (i === 1 && spurFn && spurFn(b)) {          // Sackgasse am ersten Zwischenpunkt: 0.8 km hinein und zurück
      const last = coords[coords.length - 1], out = [];
      for (let k = 1; k <= 16; k++) out.push([last[0], +(last[1] + k * 0.00045).toFixed(6), 100]);
      coords.push(...out, ...out.slice(0, -1).reverse(), [last[0], last[1], 100]);
    }
  }
  const messages = [['Longitude', 'Latitude', 'Elevation', 'Distance', 'CostPerKm', 'ElevCost', 'TurnCost', 'NodeCost', 'InitialCost', 'WayTags', 'NodeTags', 'Time', 'Energy']];
  const tagsets = profile === 'gravel'
    ? ['highway=track tracktype=grade2 surface=compacted', 'highway=residential surface=asphalt', 'highway=track tracktype=grade4 surface=dirt']
    : ['highway=residential surface=asphalt', 'highway=cycleway is_sidepath=yes surface=asphalt', 'highway=secondary surface=asphalt'];
  for (let i = 10; i < coords.length; i += 10) {
    const c = coords[i], prev = coords[i - 10];
    messages.push([String(Math.round(c[0] * 1e6)), String(Math.round(c[1] * 1e6)), '100', String(Math.round(geo.haversine(prev, c) * 1000)), '0', '0', '0', '0', '0', tagsets[(i / 10) % 3 | 0], '', '0', '0']);
  }
  return br.parseGeoJSON({ features: [{ geometry: { coordinates: coords }, properties: { messages } }] });
}

let v0;
(async () => {
  const start = [9.7320, 52.3759];
  // 1) classify
  assert.equal(br.classify(br.parseTags('highway=track tracktype=grade4')).surf, 'unpaved');
  assert.equal(br.classify(br.parseTags('highway=residential')).surf, 'paved');
  assert.equal(br.classify(br.parseTags('highway=cycleway is_sidepath=yes surface=asphalt')).sidepath, true);
  assert.equal(br.classify(br.parseTags('highway=path mtb:scale=2')).diff, 5);
  // 2) Geometrie
  const p = geo.destination(start, 90, 10);
  assert(Math.abs(geo.haversine(start, p) - 10) < 0.01);
  // 3) Generator (Rennrad)
  let calls = 0;
  const deps = { route: async (ll, prof) => { calls++; return fakeRoute(ll, prof); }, concurrency: 3 };
  const r = await gen.generate({ start, distanceKm: 60, terrain: 'wavy', bearing: null, mode: 'road', profile: 'fastbike', prefs: { sidepath: 'avoid', traffic: 1 }, seed: 1 }, deps);
  assert(r.variants.length >= 1, 'mind. eine Variante');
  r.variants.forEach(v => assert(Math.abs(v.metrics.km - 60) / 60 < 0.12, 'Länge nahe Ziel: ' + v.metrics.km));
  console.log('Rennrad: ' + r.variants.map(v => v.metrics.km.toFixed(1) + 'km score ' + v.score.toFixed(2)).join(' | '), '| Router-Aufrufe:', calls);
  // 4) Richtung: Zwischenpunkte liegen grob in Wunschrichtung
  const specs = gen.candidateSpecs({ bearing: 90 }, geo.mulberry32(3), 9);
  specs.forEach(s => assert(Math.abs(((s.bearing - 90 + 540) % 360) - 180) <= 45));
  // 5) Gravel + Schwierigkeit
  const g = await gen.generate({ start, distanceKm: 50, terrain: 'flat', bearing: 90, mode: 'gravel', profile: 'gravel', prefs: { maxDiff: 3, maxAsphalt: 40 }, seed: 2 }, deps);
  console.log('Gravel:  ' + g.variants.map(v => v.metrics.km.toFixed(1) + 'km score ' + v.score.toFixed(2)).join(' | '));
  // 6) Zeit -> Distanz
  // 6) Physik: 200 W, 75+9 kg, flach ≈ 30–35 km/h; bergig langsamer; Gravel langsamer; Leistung ↔ Tempo konsistent
  const rid = { kind: 'power', watts: 200, riderKg: 75, bikeKg: 9 };
  const vFlat = phy.typicalKmh(rid, 'road', 0), vHill = phy.typicalKmh(rid, 'road', 16), vGr = phy.typicalKmh({ ...rid, bikeKg: 12 }, 'gravel', 4);
  console.log('Physik 200 W: flach', vFlat.toFixed(1), '| bergig', vHill.toFixed(1), '| gravel', vGr.toFixed(1), 'km/h');
  assert(vFlat > 29 && vFlat < 36 && vHill < vFlat - 3 && vGr < vFlat - 3);
  const tr = phy.rideTime(v0 = r.variants[0].route, { kind: 'speed', kmh: 28, riderKg: 75, bikeKg: 9 }, 'road');
  assert(Math.abs(tr.hours - v0.lengthKm / 28) < 1e-9 && tr.avgW > 80 && tr.avgW < 400, 'W=' + tr.avgW);
  const backT = phy.rideTime(v0, { kind: 'power', watts: tr.avgW, riderKg: 75, bikeKg: 9 }, 'road');
  assert(Math.abs(backT.avgKmh - 28) < 0.4, "Rückrechnung " + backT.avgKmh);
  // Zeitziel: Generator trifft Zielzeit
  const rt = { kind: 'speed', kmh: 28, riderKg: 75, bikeKg: 9 };
  const tg = await gen.generate({ start, distanceKm: 84, targetHours: 3, terrain: 'wavy', bearing: null, mode: 'road', profile: 'fastbike', prefs: {}, seed: 5 }, { route: async (ll, pr) => fakeRoute(ll, pr), timeFn: x => phy.rideTime(x, rt, 'road'), concurrency: 3 });
  tg.variants.forEach(v => assert(Math.abs(v.metrics.hours - 3) / 3 < 0.1, 'Zeit ' + v.metrics.hours));
  console.log('Zeitziel 3 h ->', tg.variants.map(v => v.metrics.hours.toFixed(2) + ' h / ' + v.metrics.km.toFixed(1) + ' km').join(' | '));
  // 7) POIs platzieren + Lücke
  const v = r.variants[0], mid = v.route.coords[Math.floor(v.route.coords.length / 2)];
  const placed = pois.place([{ lat: mid[1], lon: mid[0], tags: { amenity: 'drinking_water' } }, { lat: 0, lon: 0, tags: { amenity: 'fuel' } }], v.route.coords, v.route.cum, 400);
  assert.equal(placed.length, 1);
  const gap = pois.longestGap(placed, v.route.lengthKm, ['water']);
  assert(gap.km > 0 && gap.km < v.route.lengthKm);
  // 8) GPX
  assert(geo.toGPX('x', v.route.coords).includes('<trkpt'));
  // 9) Overlap: Hin-und-zurück erkannt
  const line = []; for (let i = 0; i <= 100; i++) line.push([9.7 + i * 0.001, 52.3, 100]); const back = line.slice(0, -1).reverse();
  const oc = line.concat(back), ocum = geo.cumulative(oc);
  assert(geo.selfOverlap(oc, ocum) > 0.4, 'Overlap hoch bei Hin-und-zurück');
  // 10) Sackgassen: Erkennung
  const lineE = []; for (let i = 0; i <= 80; i++) lineE.push([9.7 + i * 0.001, 52.3, 100]);
  const spurPts = []; for (let k = 1; k <= 16; k++) spurPts.push([9.74, 52.3 + k * 0.00045, 100]);
  const withSpur = lineE.slice(0, 41).concat(spurPts, spurPts.slice(0, -1).reverse(), lineE.slice(40));
  const bt = geo.backtracks(withSpur, geo.cumulative(withSpur));
  assert(bt.spurs.length === 1 && Math.abs(bt.spurs[0].lengthKm - 0.8) < 0.15, 'Spur erkannt: ' + JSON.stringify(bt.spurs.map(x => x.lengthKm)));
  assert(Math.abs(bt.backKm - 0.8) < 0.2, 'backKm ' + bt.backKm);
  const clean = geo.backtracks(lineE, geo.cumulative(lineE)); assert(clean.backKm === 0 && clean.spurs.length === 0);
  // 11) Reparatur: Router baut an ~50 % der Zwischenpunkte eine Sackgasse; Ergebnis soll (fast) frei davon sein
  const bad = w => (Math.round(w[0] * 100) + Math.round(w[1] * 100)) % 2 === 0;
  let calls2 = 0;
  const rep = await gen.generate({ start, distanceKm: 60, terrain: 'wavy', bearing: null, mode: 'road', profile: 'fastbike', prefs: {}, seed: 11 }, { route: async (ll, pr) => { calls2++; return fakeRoute(ll, pr, bad); }, concurrency: 3 });
  console.log('Reparatur: beste Variante backKm', rep.variants[0].metrics.backKm.toFixed(2), '| Spuren', rep.variants.map(v => v.metrics.spurs.length).join(','), '| Router-Aufrufe', calls2);
  assert(rep.variants[0].metrics.backKm < 0.2, 'beste Variante ohne Sackgasse');
  // 12) Sackgasse aus der Geometrie schneiden (mit Segmenten), Wendeschleife am Ende
  const cumS = geo.cumulative(withSpur), segsS = [{ from: 0, to: 40, cls: { surf: 'paved' } }, { from: 40, to: 71, cls: { surf: 'gravel' } }, { from: 71, to: withSpur.length - 1, cls: { surf: 'paved' } }];
  const trm = geo.trimRoute({ coords: withSpur, cum: cumS, segs: segsS, lengthKm: cumS[cumS.length - 1] });
  assert(trm.coords.length === lineE.length, "getrimmt auf Grundlinie: " + trm.coords.length);
  assert(Math.abs(trm.lengthKm - geo.cumulative(lineE)[80]) < 0.01 && trm.trimmedKm > 1.4, 'Länge nach Trim');
  assert(trm.segs.every(sg => sg.cls.surf === "paved") && trm.segs[trm.segs.length - 1].to === trm.coords.length - 1, 'Segmente neu zugeordnet');
  const loopPts = [[9.74, 52.3005, 100], [9.7405, 52.3008, 100], [9.7400, 52.3011, 100], [9.7395, 52.3008, 100], [9.74, 52.3005, 100]];
  const withLoop = lineE.slice(0, 41).concat(loopPts.slice(0, 1), loopPts.slice(1, 4), loopPts.slice(4), [lineE[40]], lineE.slice(41));
  const tl = geo.trimRoute({ coords: withLoop, cum: geo.cumulative(withLoop), segs: [] });
  assert(tl.coords.length === lineE.length, 'Wendeschleife entfernt: ' + tl.coords.length);
  assert(geo.trimRoute({ coords: lineE, cum: geo.cumulative(lineE), segs: [] }).coords === lineE, 'saubere Route unverändert');
  // 13) Wind: Hin- und Rückweg mit Wind ist langsamer als windstill
  const loopP = []; for (let i = 0; i < 400; i++) loopP.push({ dx: 100, g: 0, surf: 'paved', brg: i < 200 ? 270 : 90, z: 50 });
  const ridWind = { kind: 'power', watts: 200, riderKg: 80, bikeKg: 8 };
  const wx = { t: [0, 36000], ws: [6, 6], wd: [270, 270], temp: [10, 10] };
  const tw = phy.timeForProfile(loopP, 40, ridWind, 'road', { wx, t0: 0 }), tc = phy.timeForProfile(loopP, 40, ridWind, 'road', { tempC: 10 });
  console.log('Wind 6 m/s hin/zurück:', tw.avgKmh.toFixed(1), 'km/h statt', tc.avgKmh.toFixed(1));
  assert(tw.hours > tc.hours * 1.02, 'Wind kostet Zeit');
  console.log('Alle Tests OK');
})().catch(e => { console.error('FEHLER', e); process.exit(1); });
