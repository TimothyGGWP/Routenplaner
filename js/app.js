(function () {
  const { geo, brouter, generator, pois, physics } = window.RP;
  const $ = id => document.getElementById(id);

  const COLORS = {
    surf: { paved: ['Asphalt', '#2f6fe0'], cobble: ['Pflaster', '#8b5cf6'], gravel: ['Schotter', '#e0a100'], unpaved: ['Naturweg', '#b4531a'], unknown: ['unbekannt', '#888888'] },
    road: { main: ['Hauptstraße', '#d62828'], minor: ['Nebenstraße', '#f08c00'], quiet: ['ruhige Straße', '#2f9e44'], track: ['Wirtschaftsweg', '#8a5a2b'], path: ['Pfad', '#5b4b8a'], cycleway: ['Radweg', '#1c7ed6'] }
  };
  const DIFF_HINT = ['', '1 – nur Asphalt', '2 – fester Schotter / Feinsplitt', '3 – Schotter, Waldwege (typisch Gravel)', '4 – grob, Erde, holprig', '5 – sehr schwer: Sand, Matsch, Trail'];

  const CFG = Object.assign({ brouter: 'https://brouter.de/brouter', concurrency: 2, candidates: 6 }, window.RP_CONFIG || {});
  // eigene Profile (server/brouter-profiles); Standardprofile als Ersatz, falls der Server sie (noch) nicht hat
  const LEGACY = { road: ['fastbike', 'fastbike-verylowtraffic', 'fastbike-verylowtraffic'], gravel: 'gravel' };
  const setUrl = () => { $('brouterUrl').value = CFG.brouter; $('profInfo').textContent = 'Profile: Rennrad „rennrad“ (kein Schotter) · Gravel „gravel-plus“' + (S && S.legacy ? ' – Server hat sie noch nicht, Ersatz: fastbike / gravel' : ''); };
  window.addEventListener('pageshow', setUrl); window.addEventListener('load', () => setTimeout(setUrl, 50));
  var S; S = { legacy: false, mode: 'road', pace: 'speed', goal: 'km', terrain: 'wavy', color: 'surf', start: null, variants: [], sel: 0, poiCats: new Set(['water', 'fuel']), poiMarkers: [], abort: null, hover: null };
  setUrl();

  // ---------- Einstellungen speichern ----------
  const FIELDS = ['km', 'hh', 'mm', 'bearing', 'traffic', 'sidepathRoad', 'maxDiff', 'maxAsphalt', 'sidepathGravel', 'speedRoad', 'speedGravel', 'watts', 'riderKg', 'bikeKg'];
  function save() {
    try {
      const o = { mode: S.mode, pace: S.pace, goal: S.goal, terrain: S.terrain, poi: [...S.poiCats], start: S.start, wx: $('useWeather').checked, f: {} };
      FIELDS.forEach(id => o.f[id] = $(id).value);
      localStorage.setItem('rp-settings-v2', JSON.stringify(o));
    } catch (e) {}
  }
  function load() {
    try {
      const o = JSON.parse(localStorage.getItem('rp-settings-v2') || 'null'); if (!o) return;
      S.mode = o.mode || S.mode; S.pace = o.pace || S.pace; S.goal = o.goal || S.goal; S.terrain = o.terrain || S.terrain; S.poiCats = new Set(o.poi || [...S.poiCats]);
      Object.entries(o.f || {}).forEach(([k, v]) => { if ($(k)) $(k).value = v; });
      if (o.start) S.start = o.start;
      if (o.wx === false) $('useWeather').checked = false;
    } catch (e) {}
  }

  // ---------- Segment-Buttons ----------
  function bindSeg(id, key, cb) {
    const el = $(id);
    el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S[key] = b.dataset.v; sync(); cb && cb(); save(); });
  }
  function syncSeg(id, val) { $(id).querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === val)); }

  function sync() {
    syncSeg('modeSeg', S.mode); syncSeg('paceSeg', S.pace); syncSeg('goalSeg', S.goal); syncSeg('terrainSeg', S.terrain); syncSeg('colorSeg', S.color);
    $('roadOpts').classList.toggle('hidden', S.mode !== 'road');
    $('gravelOpts').classList.toggle('hidden', S.mode !== 'gravel');
    $('goalKm').classList.toggle('hidden', S.goal !== 'km');
    $('goalTime').classList.toggle('hidden', S.goal !== 'time');
    const t = generator.TERRAIN[S.terrain];
    $('terrainHint').textContent = `≈ ${t.min}–${t.max > 30 ? '20+' : t.max} Höhenmeter pro km`;
    $('diffVal').textContent = $('maxDiff').value; $('asphVal').textContent = $('maxAsphalt').value;
    $('diffHint').textContent = DIFF_HINT[+$('maxDiff').value];
    $('go').disabled = !S.start;
    document.querySelectorAll('#poiChips .chip, #poiChips2 .chip').forEach(c => c.classList.toggle('on', S.poiCats.has(c.dataset.c)));
    $('paceSpeed').classList.toggle('hidden', S.pace !== 'speed');
    $('pacePower').classList.toggle('hidden', S.pace !== 'power');
    $('speedRoad').classList.toggle('hidden', S.mode !== 'road');
    $('speedGravel').classList.toggle('hidden', S.mode !== 'gravel');
    const r = getRider(), vt = physics.typicalKmh(r, S.mode, generator.TERRAIN[S.terrain].mid);
    $('paceHint').textContent = S.pace === 'power' ? `≈ ${vt.toFixed(1)} km/h im ${generator.TERRAIN[S.terrain].label}en Gelände (flach ca. ${physics.typicalKmh(r, S.mode, 0).toFixed(1)} km/h)` : 'Ø-Geschwindigkeit ohne Pausen, bei Windstille (Wind wird mit der Startzeit eingerechnet)';
    $('goalHint').textContent = S.goal === 'time' ? `≈ ${targetKm().toFixed(0)} km Zielstrecke` : '';
  }
  function getRider(mode) {
    mode = mode || S.mode;
    const num = (id, d) => (+$(id).value > 0 ? +$(id).value : d);
    const base = { riderKg: num('riderKg', 75), bikeKg: num('bikeKg', 9) };
    return S.pace === 'power'
      ? Object.assign({ kind: 'power', watts: num('watts', 180) }, base)
      : Object.assign({ kind: 'speed', kmh: num(mode === 'road' ? 'speedRoad' : 'speedGravel', 25) }, base);
  }
  const targetHours = () => Math.max(0.5, (+$('hh').value || 0) + (+$('mm').value || 0) / 60);
  function targetKm() {
    if (S.goal === 'km') return Math.max(10, +$('km').value || 50);
    return targetHours() * physics.typicalKmh(getRider(), S.mode, generator.TERRAIN[S.terrain].mid);
  }

  // ---------- Karte ----------
  const map = new maplibregl.Map({ container: 'map', style: 'https://tiles.openfreemap.org/styles/liberty', center: [10.0, 51.2], zoom: 5.2, attributionControl: { compact: true } });
  window.RP.map = map;
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }));
  let startMarker = null, ready = false;
  const empty = { type: 'FeatureCollection', features: [] };

  map.on('load', () => {
    map.addSource('alts', { type: 'geojson', data: empty });
    map.addSource('route', { type: 'geojson', data: empty });
    map.addLayer({ id: 'alts', type: 'line', source: 'alts', paint: { 'line-color': '#7a8794', 'line-width': 3, 'line-opacity': 0.6 }, layout: { 'line-cap': 'round' } });
    map.addLayer({ id: 'route-case', type: 'line', source: 'route', paint: { 'line-color': '#fff', 'line-width': 8 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
    map.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': ['get', 'c'], 'line-width': 5 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
    map.addLayer({ id: 'route-hit', type: 'line', source: 'route', paint: { 'line-color': 'rgba(0,0,0,0.01)', 'line-width': 24 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });   // breite, unsichtbare Greiffläche
    // Fahrtrichtung: Pfeile entlang der Route (Bild nach rechts = Linienrichtung)
    const ac = document.createElement('canvas'); ac.width = ac.height = 48; const g = ac.getContext('2d');
    g.lineCap = 'round'; g.lineJoin = 'round';
    [['rgba(28,37,48,.9)', 11], ['#fff', 5.5]].forEach(([col, w]) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(16, 11); g.lineTo(31, 24); g.lineTo(16, 37); g.stroke(); });
    map.addImage('route-arrow', g.getImageData(0, 0, 48, 48), { pixelRatio: 1.6 });
    map.addLayer({ id: 'route-arrows', type: 'symbol', source: 'route', layout: { 'symbol-placement': 'line', 'symbol-spacing': 110, 'icon-image': 'route-arrow', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-keep-upright': false } });
    ready = true;
    if (S.start) setStart(S.start, true);
    if (S.variants.length) draw();
  });
  map.on('click', e => {
    const ll = [e.lngLat.lng, e.lngLat.lat];
    if (!S.variants.length) return setStart(ll);
    if (S.dragged) { S.dragged = false; return; }
    if (map.queryRenderedFeatures(e.point, { layers: ['route-hit', 'route', 'route-case'] }).length) return;
    placePopup(ll, '📍 Markierter Ort', `${ll[1].toFixed(5)}, ${ll[0].toFixed(5)}`);
  });

  function setStart(ll, fly) {
    S.start = ll;
    if (!startMarker) {
      startMarker = new maplibregl.Marker({ color: '#1f7a4d', draggable: true }).setLngLat(ll).addTo(map);
      startMarker.on('dragend', () => { const p = startMarker.getLngLat(); setStart([p.lng, p.lat]); });
    } else startMarker.setLngLat(ll);
    $('startInfo').textContent = `Start: ${ll[1].toFixed(4)}, ${ll[0].toFixed(4)} (Marker ist verschiebbar)`;
    if (fly) map.flyTo({ center: ll, zoom: Math.max(map.getZoom(), 10) });
    sync(); save();
  }

  $('gps').onclick = () => {
    if (!navigator.geolocation) return alert('Standort nicht verfügbar');
    navigator.geolocation.getCurrentPosition(p => setStart([p.coords.longitude, p.coords.latitude], true), err => alert('Standort nicht ermittelt: ' + err.message));
  };
  $('search').addEventListener('keydown', async e => {
    if (e.key !== 'Enter') return;
    const q = e.target.value.trim(); if (!q) return;
    try {
      const r = await (await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q))).json();
      if (!r.length) return ($('startInfo').textContent = 'Nichts gefunden.');
      const ll = [+r[0].lon, +r[0].lat];
      if (!S.variants.length) return setStart(ll, true);
      map.flyTo({ center: ll, zoom: Math.max(map.getZoom(), 12) });
      placePopup(ll, '📍 ' + r[0].display_name.split(',')[0], r[0].display_name.split(',').slice(1, 3).join(','));
    } catch (err) { $('startInfo').textContent = 'Suche fehlgeschlagen: ' + err.message; }
  });

  function clearResults() {
    S.variants = []; S.sel = 0; clearPois(); clearVia();
    if (ready) { map.getSource('route').setData(empty); map.getSource('alts').setData(empty); }
    $('results').classList.add('hidden'); $('legend').style.display = 'none'; $('progress').textContent = '';
  }

  // ---------- Generieren ----------
  function profileName() {
    if (S.mode === 'gravel') {
      const af = 1 + (100 - +$('maxAsphalt').value) / 100 * 2, sp = $('sidepathGravel').value === 'avoid' ? 1 : 0;
      return `plus/gravel-plus?asphalt_factor=${af.toFixed(2)}&sidepath_penalty=${sp}`;
    }
    const tr = [0.1, 0.5, 1][+$('traffic').value] ?? 0.5, sp = { avoid: 1.5, neutral: 0, prefer: -0.2 }[$('sidepathRoad').value] ?? 1;
    return `plus/rennrad?consider_traffic=${tr}&sidepath_penalty=${sp}`;
  }
  const legacyOf = prof => prof.includes('gravel') ? LEGACY.gravel : LEGACY.road[+$('traffic').value] || 'fastbike';
  async function routeWithFallback(base, ll, prof, signal) {
    if (S.legacy) return brouter.route(base, ll, legacyOf(prof), signal);
    try { return await brouter.route(base, ll, prof, signal); }
    catch (e) {
      if (signal && signal.aborted) throw e;
      if (!/nicht vorhanden|ParseException|profile|HTTP 500/i.test(e.message)) throw e;
      S.legacy = true; setUrl();
      return brouter.route(base, ll, legacyOf(prof), signal);
    }
  }

  // ---------- Startzeit & Wetter (Open-Meteo) ----------
  const pad = n => String(n).padStart(2, '0');
  const localInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  function defaultStart() {
    const v = $('startTime').value, d = v ? new Date(v) : null;
    if (d && d.getTime() > Date.now() - 3600e3) return;
    const n = new Date(); n.setMinutes(0, 0, 0); n.setHours(n.getHours() + 1); $('startTime').value = localInput(n);
    if ($('daySeg')) renderStartPicker();
  }
  const startUnix = () => Math.floor(new Date($('startTime').value || Date.now()).getTime() / 1000);

  // Startzeit-Auswahl: Tag-Knöpfe (heute + 6 Tage, Kalender für später) und Uhrzeit-Regler in 15-min-Schritten
  const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'], WDL = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const dayStart = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const isoDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const getStart = () => new Date($('startTime').value || Date.now());
  function setStartTime(d) {
    $('startTime').value = localInput(d);
    renderStartPicker(); save(); recalcSoon();
  }
  function renderStartPicker() {
    const d = getStart(), today = dayStart(new Date()), diff = Math.round((dayStart(d) - today) / 864e5);
    let html = '';
    for (let i = 0; i < 7; i++) {
      const x = new Date(today); x.setDate(today.getDate() + i);
      const top = i === 0 ? 'heute' : i === 1 ? 'morgen' : WD[x.getDay()];
      html += `<button type="button" data-d="${i}" class="${i === diff ? 'on' : ''}">${top}<b>${x.getDate()}.</b></button>`;
    }
    const later = diff < 0 || diff > 6;
    html += `<button type="button" class="cal${later ? ' on' : ''}${later && diff > 15 ? ' nowx' : ''}" title="anderes Datum">${later ? WD[d.getDay()] + '<b>' + d.getDate() + '.</b>' : '📅<b>…</b>'}<input type="date" id="startDate" min="${isoDay(today)}" value="${isoDay(d)}"></button>`;
    $('daySeg').innerHTML = html;
    const min = d.getHours() * 60 + d.getMinutes();
    $('timeRange').value = min; $('timeVal').textContent = pad(d.getHours()) + ':' + pad(d.getMinutes());
    $('startSummary').textContent = `${WDL[d.getDay()]}, ${d.getDate()}. ${MON[d.getMonth()]}, ${pad(d.getHours())}:${pad(d.getMinutes())} Uhr` + (diff > 15 ? ' – noch keine Wettervorhersage' : '');
  }
  function setMinutes(m) { const d = getStart(); m = Math.max(0, Math.min(1439, m)); d.setHours(Math.floor(m / 60), m % 60, 0, 0); setStartTime(d); }
  $('daySeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-d]'); if (!b) return;
    const d = getStart(), t = new Date(); t.setDate(t.getDate() + +b.dataset.d); d.setFullYear(t.getFullYear(), t.getMonth(), t.getDate()); setStartTime(d);
  });
  $('daySeg').addEventListener('change', e => {
    if (e.target.id !== 'startDate' || !e.target.value) return;
    const [y, mo, da] = e.target.value.split('-').map(Number), d = getStart(); d.setFullYear(y, mo - 1, da); setStartTime(d);
  });
  $('timeRange').addEventListener('input', () => { const m = +$('timeRange').value; $('timeVal').textContent = pad(Math.floor(m / 60)) + ':' + pad(m % 60); });
  $('timeRange').addEventListener('change', () => setMinutes(+$('timeRange').value));
  const stepMin = s => { const d = getStart(), m = d.getHours() * 60 + d.getMinutes(); setMinutes(Math.round((m + s) / 15) * 15); };
  $('tMinus').addEventListener('click', () => stepMin(-15)); $('tPlus').addEventListener('click', () => stepMin(15));
  $('timeChips').addEventListener('click', e => {
    const c = e.target.closest('.chip'); if (!c) return;
    if (c.dataset.t === 'now') { const n = new Date(); n.setSeconds(0, 0); n.setMinutes(Math.ceil(n.getMinutes() / 15) * 15); setStartTime(n); }
    else setMinutes(+c.dataset.t);
  });
  const wxCache = new Map();
  async function getWeather(ll) {
    const key = ll[1].toFixed(1) + ',' + ll[0].toFixed(1), hit = wxCache.get(key);
    if (hit && Date.now() - hit.at < 30 * 60e3) return hit.wx;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${ll[1].toFixed(3)}&longitude=${ll[0].toFixed(3)}` +
      '&hourly=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation_probability&daily=sunrise,sunset' +
      '&wind_speed_unit=ms&timeformat=unixtime&timezone=auto&past_days=1&forecast_days=16';
    const j = await (await fetch(url)).json();
    if (!j.hourly) throw new Error(j.reason || 'keine Daten');
    const h = j.hourly;
    const wx = { t: h.time, ws: h.wind_speed_10m, wd: h.wind_direction_10m, gust: h.wind_gusts_10m, temp: h.temperature_2m, pp: h.precipitation_probability, sunrise: j.daily.sunrise, sunset: j.daily.sunset };
    wxCache.set(key, { at: Date.now(), wx });
    return wx;
  }
  async function weatherEnv(ll) {
    if (!$('useWeather').checked || !ll) return { env: {}, note: '' };
    try {
      const wx = await getWeather(ll), t0 = startUnix();
      if (t0 < wx.t[0] || t0 > wx.t[wx.t.length - 1] - 3600) return { env: {}, note: 'Für diese Startzeit gibt es noch keine Vorhersage (max. 16 Tage) – gerechnet ohne Wind.' };
      return { env: { wx, t0 }, note: '' };
    } catch (e) { return { env: {}, note: 'Wetter nicht verfügbar (' + e.message + ') – gerechnet ohne Wind.' }; }
  }
  const DIRS = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
  const dirName = d => DIRS[Math.round(((d % 360) + 360) % 360 / 45) % 8];
  const clock = u => { const d = new Date(u * 1000); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  function reverseRoute(rt) {
    const n = rt.coords.length, coords = rt.coords.slice().reverse(), cum = geo.cumulative(coords);
    const segs = rt.segs.map(sg => Object.assign({}, sg, { from: n - 1 - sg.to, to: n - 1 - sg.from })).reverse();
    return { coords, segs, cum, lengthKm: cum[n - 1] };
  }
  function applyTimes(v, env) {
    const t = physics.rideTime(v.route, v.rider, v.mode, env);
    Object.assign(v.metrics, { hours: t.hours, avgKmh: t.avgKmh, avgW: t.avgW, needsW: t.needsW, headwind: t.headwind || 0, calmHours: t.calmHours });
    v.env = env; v.revGain = 0;
    if (env.wx) v.revGain = t.hours - physics.rideTime(reverseRoute(v.route), v.rider, v.mode, env).hours;
  }
  async function recalc() {
    defaultStart();
    const { env, note } = await weatherEnv(S.start);
    $('weatherHint').textContent = note || (env.wx ? 'Wind, Temperatur und Ankunftszeit werden aus der Vorhersage berechnet.' : '');
    if (!S.variants.length) return;
    S.variants.forEach(v => { v.rider = getRider(v.mode); applyTimes(v, env); });
    renderResults();
  }
  let recalcT = null;
  const recalcSoon = () => { clearTimeout(recalcT); recalcT = setTimeout(recalc, 300); };
  async function go() {
    if (S.abort) { S.abort.abort(); return; }
    if (!S.start) return;
    S.abort = new AbortController();
    $('go').textContent = 'Abbrechen'; $('go').disabled = false;
    $('progress').style.color = ''; $('progress').textContent = 'Berechne …';
    const base = CFG.brouter.replace(/\/$/, '');
    defaultStart();
    const mode = S.mode, rider = getRider(mode), profile = profileName();
    const { env, note } = await weatherEnv(S.start); $('weatherHint').textContent = note;
    const opts = {
      start: S.start, distanceKm: targetKm(), targetHours: S.goal === 'time' ? targetHours() : null, terrain: S.terrain, mode, profile,
      bearing: $('bearing').value === '' ? null : +$('bearing').value, signal: S.abort.signal, candidates: CFG.candidates,
      prefs: S.mode === 'road'
        ? { traffic: +$('traffic').value, sidepath: $('sidepathRoad').value }
        : { maxDiff: +$('maxDiff').value, maxAsphalt: +$('maxAsphalt').value, sidepath: $('sidepathGravel').value }
    };
    try {
      const res = await generator.generate(opts, {
        route: (ll, prof, signal) => routeWithFallback(base, ll, prof, signal),
        timeFn: r => physics.rideTime(r, rider, mode, env),
        onProgress: (d, t) => $('progress').textContent = `Berechne Kandidaten ${d}/${t} …`, concurrency: CFG.concurrency
      });
      S.variants = res.variants.map(v => ({ ...v, pois: null, mode, profile: S.legacy ? legacyOf(profile) : profile, rider, start: opts.start, via: snapVia(v.route, v.wps || []), hist: [] })); S.sel = 0;
      S.variants.forEach(v => applyTimes(v, env));
      $('progress').textContent = `${res.variants.length} Variante(n) gefunden` + (res.failed ? ` (${res.failed} von ${res.total} Kandidaten nicht routbar)` : '');
      draw(true);
    } catch (e) {
      $('progress').style.color = '#d62828';
      $('progress').textContent = S.abort.signal.aborted ? 'Abgebrochen.' : 'Fehler: ' + e.message;
    } finally { S.abort = null; $('go').textContent = 'Touren generieren'; sync(); }
  }
  $('go').onclick = go;

  // ---------- Anzeige ----------
  const fmtH = h => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} h`; };

  function featuresFor(v) {
    const pal = COLORS[S.color], key = S.color === 'surf' ? 'surf' : 'road', feats = [];
    let cur = null;
    v.route.segs.forEach(s => {
      const c = (pal[s.cls[key]] || ['', '#888'])[1];
      const part = v.route.coords.slice(s.from, s.to + 1).map(p => [p[0], p[1]]);
      if (cur && cur.c === c) cur.coords.push(...part.slice(1));
      else { cur = { c, coords: part }; feats.push(cur); }
    });
    return feats.map(f => ({ type: 'Feature', properties: { c: f.c }, geometry: { type: 'LineString', coordinates: f.coords } }));
  }
  function draw(fit) {
    if (!ready) return;
    const v = S.variants[S.sel]; if (!v) return;
    map.getSource('route').setData({ type: 'FeatureCollection', features: featuresFor(v) });
    map.getSource('alts').setData({ type: 'FeatureCollection', features: S.variants.filter((_, i) => i !== S.sel).map(o => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: o.route.coords.map(p => [p[0], p[1]]) } })) });
    const lg = $('legend'); lg.style.display = 'block';
    lg.innerHTML = Object.values(COLORS[S.color]).map(([n, c]) => `<i style="background:${c}"></i>${n}`).join('');
    if (fit) {
      const b = new maplibregl.LngLatBounds(); v.route.coords.forEach(p => b.extend([p[0], p[1]]));
      map.fitBounds(b, { padding: { top: 40, left: 40, right: 40, bottom: 40 }, maxZoom: 14, duration: 600 });
    }
    renderResults(); drawChart(); loadPois(); drawVia();
  }

  function renderResults() {
    $('results').classList.remove('hidden');
    $('variants').innerHTML = '';
    S.variants.forEach((v, i) => {
      const b = document.createElement('button'); b.textContent = `Variante ${i + 1} · ${v.metrics.km.toFixed(0)} km`; b.className = i === S.sel ? 'on' : '';
      b.onclick = () => { S.sel = i; draw(true); }; $('variants').appendChild(b);
    });
    const m = S.variants[S.sel].metrics, sh = m.share, pc = x => Math.round(x * 100) + ' %';
    const v = S.variants[S.sel];
    $('meta').textContent = `${v.mode === 'road' ? 'Rennrad' : 'Gravel'} · BRouter-Profil „${v.profile.split('?')[0].replace('plus/', '')}“ · ` + (v.rider.kind === 'power' ? `${v.rider.watts} W, ${v.rider.riderKg}+${v.rider.bikeKg} kg` : `Ø ${v.rider.kmh} km/h bei Windstille`);
    renderWeather(v);
    const surfItems = v.mode === 'road'
      ? [[pc(sh.cobble), 'Pflaster']].concat(sh.gravel + sh.unpaved > 0.002 ? [[pc(sh.gravel + sh.unpaved), '⚠ unbefestigt']] : [])
      : [[pc(sh.paved + sh.cobble), 'Asphalt/Pflaster'], [pc(sh.gravel + sh.unpaved), 'Schotter/Natur']];
    const items = [
      [m.km.toFixed(1) + ' km', 'Länge'], [Math.round(m.up) + ' m', 'Anstieg'], [m.apk.toFixed(1) + ' m/km', 'Steigung ø'],
      ['≈ ' + fmtH(m.hours), 'Fahrzeit'], [m.avgKmh.toFixed(1) + ' km/h', 'Ø-Tempo'], ['≈ ' + Math.round(m.avgW) + ' W', 'Ø-Leistung'],
      ...surfItems,
      [pc(sh.main), 'Hauptstraße'], [pc(sh.sidepath), 'Radweg an Straße'], [m.backKm.toFixed(1) + ' km', 'Hin & zurück'], [pc(m.overlap), 'Doppelt befahren']
    ];
    $('stats').innerHTML = items.map(([a, b]) => `<div><b>${a}</b><span>${b}</span></div>`).join('');
  }

  function renderWeather(v) {
    const el = $('weatherLine'), env = v.env || {}, box = $('reverseBox'), badge = $('windBadge');
    el.classList.remove('warn');
    if (!env.wx) { el.textContent = ''; box.classList.add('hidden'); badge.classList.add('hidden'); return; }
    const wx = env.wx, t0 = env.t0, t1 = t0 + v.metrics.hours * 3600, w = physics.wxAt(wx, t0);
    let pp = 0, gust = 0;
    wx.t.forEach((t, i) => { if (t >= t0 - 1800 && t <= t1 + 1800) { pp = Math.max(pp, wx.pp[i] || 0); gust = Math.max(gust, wx.gust[i] || 0); } });
    const ss = wx.sunset.find(x => x > t0 - 12 * 3600 && new Date(x * 1000).toDateString() === new Date(t0 * 1000).toDateString());
    const hw = v.metrics.headwind * 3.6, parts = [
      `🌬 Wind ${Math.round(w.ws * 3.6)} km/h aus ${dirName(w.wd)}` + (gust > w.ws * 1.4 ? `, Böen bis ${Math.round(gust * 3.6)}` : ''),
      `${Math.round(w.temp)} °C`, `Regen ${pp} %`,
      `Ø ${hw >= 0 ? 'Gegenwind' : 'Rückenwind'} ${Math.abs(hw).toFixed(0)} km/h`,
      `Ankunft ≈ ${clock(t1)}`
    ];
    if (v.metrics.calmHours) parts.push(`(${v.metrics.hours > v.metrics.calmHours ? '+' : '−'}${Math.abs(Math.round((v.metrics.hours - v.metrics.calmHours) * 60))} min durch Wind)`);
    if (ss) { parts.push(`Sonnenuntergang ${clock(ss)}`); if (t1 > ss) { el.classList.add('warn'); parts.push('⚠ Ankunft nach Sonnenuntergang'); } }
    el.textContent = parts.join(' · ');
    if (v.revGain > 2 / 60) { box.classList.remove('hidden'); $('reverseBtn').textContent = `↻ Andersherum fahren: ca. ${Math.round(v.revGain * 60)} min schneller (Gegenwind zuerst)`; }
    else box.classList.add('hidden');
    badge.classList.remove('hidden'); $('windArrow').style.transform = `rotate(${(w.wd + 180) % 360}deg)`;
    $('windTxt').textContent = `${Math.round(w.ws * 3.6)} km/h aus ${dirName(w.wd)} · ${clock(t0)}`;
  }
  $('reverseBtn').onclick = () => {
    const v = S.variants[S.sel]; if (!v) return;
    v.route = reverseRoute(v.route); v.via = (v.via || []).slice().reverse(); v.pois = null; v.metrics = Object.assign(generator.summarize(v.route), { hours: 0 });
    applyTimes(v, v.env || {}); draw();
  };


  // ---------- Route bearbeiten (Zwischenpunkte ziehen, Orte/POIs hinzufügen) ----------
  // v.via = Zwischenpunkte der Runde (ohne Start/Ziel). Jede Änderung routet Start -> via... -> Start neu.
  function nearestIdx(coords, p, from = 0, to = coords.length - 1) {
    let bi = from, bd = Infinity;
    for (let i = from; i <= to; i++) { const d = geo.haversine(coords[i], p); if (d < bd) { bd = d; bi = i; } }
    return bi;
  }
  function snapVia(route, wps) {   // Zwischenpunkte auf die (bereinigte) Route legen, in Fahrtreihenfolge
    const c = route.coords; let from = 0;
    return wps.map(w => { const i = nearestIdx(c, w, from); from = i; return [c[i][0], c[i][1]]; })
      .filter((p, i, a) => geo.haversine(p, c[0]) > 0.3 && (i === 0 || geo.haversine(p, a[i - 1]) > 0.3));
  }
  function viaIdx(v) { const c = v.route.coords; let from = 0; return v.via.map(p => (from = nearestIdx(c, p, from))); }
  function insertBestLeg(v, p) {   // dort einfügen, wo der Umweg am kleinsten ist
    const pts = [v.start, ...v.via, v.start]; let bi = 0, bd = Infinity;
    for (let i = 0; i < pts.length - 1; i++) { const d = geo.haversine(pts[i], p) + geo.haversine(p, pts[i + 1]) - geo.haversine(pts[i], pts[i + 1]); if (d < bd) { bd = d; bi = i; } }
    const via = v.via.slice(); via.splice(bi, 0, p); return via;
  }
  function btns(list) {
    const d = document.createElement('div'); d.className = 'btns';
    list.forEach(([label, fn, main]) => { const b = document.createElement('button'); b.textContent = label; if (main) b.className = 'main'; b.onclick = fn; d.append(b); });
    return d;
  }
  let placeMarker = null;
  function placePopup(ll, title, subtitle) {
    if (placeMarker) placeMarker.remove();
    const el = document.createElement('div'); el.className = 'mark'; el.textContent = '📍';
    const box = document.createElement('div'); box.className = 'pop';
    const t = document.createElement('b'); t.textContent = title; const sub = document.createElement('div'); sub.className = 'sub'; sub.textContent = subtitle || '';
    const pop = new maplibregl.Popup({ offset: 18, closeOnClick: false });
    box.append(t, sub, btns([
      ['➕ Zur Route hinzufügen', () => { placeMarker.remove(); addPoint(ll); }, true],
      ['🚩 Als neuen Start setzen', () => { placeMarker.remove(); setStart(ll); }],
      ['Markierung entfernen', () => placeMarker.remove()]
    ]));
    pop.setDOMContent(box);
    placeMarker = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(ll).setPopup(pop).addTo(map);
    el.addEventListener('click', ev => ev.stopPropagation());
    placeMarker.togglePopup();
  }
  function addPoint(p) { const v = S.variants[S.sel]; if (v) reroute(v, insertBestLeg(v, p), 'Punkt hinzugefügt'); }
  let editing = false;
  async function reroute(v, via, what) {
    if (editing) return;
    editing = true; $('progress').style.color = ''; $('progress').textContent = 'Route wird angepasst …';
    try {
      const r = await brouter.route(CFG.brouter.replace(/\/$/, ''), [v.start, ...via, v.start], v.profile);
      v.hist.push({ route: v.route, via: v.via, metrics: v.metrics });
      v.route = r; v.via = via; v.pois = null; v.edited = true;
      v.metrics = Object.assign(generator.summarize(r), { hours: 0 });
      applyTimes(v, v.env || {}); draw();
      $('progress').textContent = what + ' – neue Länge ' + v.metrics.km.toFixed(1) + ' km';
    } catch (e) {
      $('progress').style.color = '#d62828'; $('progress').textContent = 'Anpassen nicht möglich: ' + e.message; drawVia();
    } finally { editing = false; $('undoBtn').disabled = !v.hist.length; }
  }
  $('undoBtn').onclick = () => {
    const v = S.variants[S.sel], h = v && v.hist.pop(); if (!h) return;
    Object.assign(v, { route: h.route, via: h.via, metrics: h.metrics, pois: null });
    applyTimes(v, v.env || {}); draw(); $('progress').textContent = 'Rückgängig gemacht';
  };
  let viaMarkers = [];
  function clearVia() { viaMarkers.forEach(m => m.remove()); viaMarkers = []; }
  function drawVia() {
    clearVia();
    const v = S.variants[S.sel]; if (!v || !v.via) return;
    $('undoBtn').disabled = !v.hist.length;
    v.via.forEach((p, i) => {
      const el = document.createElement('div'); el.className = 'via'; el.title = 'Ziehen zum Verschieben, Klick zum Entfernen';
      const m = new maplibregl.Marker({ element: el, draggable: true }).setLngLat(p).addTo(map);
      let moved = false;
      m.on('dragstart', () => { moved = true; });
      m.on('dragend', () => { const q = m.getLngLat(), via = v.via.slice(); via[i] = [q.lng, q.lat]; reroute(v, via, 'Punkt verschoben'); });
      el.addEventListener('click', ev => {
        ev.stopPropagation(); if (moved) { moved = false; return; }
        const box = document.createElement('div'); box.className = 'pop';
        const pop = new maplibregl.Popup({ offset: 10 }).setLngLat(p);
        box.append(btns([['✕ Punkt entfernen', () => { pop.remove(); reroute(v, v.via.filter((_, k) => k !== i), 'Punkt entfernt'); }, true]]));
        pop.setDOMContent(box).addTo(map);
      });
      viaMarkers.push(m);
    });
  }
  // Linie ziehen: neuer Zwischenpunkt an der passenden Stelle der Runde
  function startLineDrag(e, touch) {
    const v = S.variants[S.sel]; if (!v || editing) return;
    if (touch && e.points && e.points.length > 1) return;
    if (e.originalEvent && e.originalEvent.target.closest && e.originalEvent.target.closest('.maplibregl-marker')) return;   // Punkt-Marker haben eigenes Ziehen
    e.preventDefault();
    const p0 = e.point, el = document.createElement('div'); el.className = 'via ghost';
    const ghost = new maplibregl.Marker({ element: el }).setLngLat(e.lngLat).addTo(map);
    let last = e.lngLat, dist = 0;
    const move = ev => { last = ev.lngLat; dist = Math.hypot(ev.point.x - p0.x, ev.point.y - p0.y); ghost.setLngLat(last); };
    const up = () => {
      map.off(touch ? 'touchmove' : 'mousemove', move); ghost.remove();
      if (dist < 6) return;
      S.dragged = true; setTimeout(() => { S.dragged = false; }, 300);
      const k = nearestIdx(v.route.coords, [e.lngLat.lng, e.lngLat.lat]), idx = viaIdx(v), leg = idx.filter(i => i < k).length;
      const via = v.via.slice(); via.splice(leg, 0, [last.lng, last.lat]);
      reroute(v, via, 'Route angepasst');
    };
    map.on(touch ? 'touchmove' : 'mousemove', move);
    map.once(touch ? 'touchend' : 'mouseup', up);
  }
  map.on('mousedown', 'route-hit', e => { hideHover(); startLineDrag(e, false); });
  map.on('touchstart', 'route-hit', e => startLineDrag(e, true));
  // Griffpunkt zeigt beim Überfahren, wo die Route angefasst wird
  let hoverPt = null;
  const hideHover = () => { if (hoverPt) hoverPt.remove(); };
  map.on('mousemove', 'route-hit', e => {
    const v = S.variants[S.sel]; if (!v || editing || (e.originalEvent.buttons & 1)) return;
    if (e.originalEvent.target.closest && e.originalEvent.target.closest('.maplibregl-marker')) return hideHover();
    const c = v.route.coords[nearestIdx(v.route.coords, [e.lngLat.lng, e.lngLat.lat])];
    if (!hoverPt) { const el = document.createElement('div'); el.className = 'via hoverpt'; hoverPt = new maplibregl.Marker({ element: el }); }
    hoverPt.setLngLat([c[0], c[1]]).addTo(map);
    map.getCanvas().style.cursor = 'grab';
  });
  map.on('mouseleave', 'route-hit', () => { map.getCanvas().style.cursor = ''; hideHover(); });
  // Höhenprofil ein-/ausklappen (wird gemerkt)
  function setChartOpen(open) {
    $('chartWrap').classList.toggle('collapsed', !open); $('chartToggle').textContent = (open ? '▾' : '▸') + ' Höhenprofil';
    try { localStorage.setItem('rp-chart', open ? '1' : '0'); } catch (e) {}
    if (open && S.variants.length) drawChart();
  }
  $('chartToggle').onclick = () => setChartOpen($('chartWrap').classList.contains('collapsed'));
  try { if (localStorage.getItem('rp-chart') === '0') setChartOpen(false); } catch (e) {}

  // ---------- Höhenprofil ----------
  function chartData() {
    const v = S.variants[S.sel], c = v.route.coords, cum = v.route.cum, W = $('chart').clientWidth || 600;
    const step = Math.max(1, Math.floor(c.length / W)), pts = [];
    for (let i = 0; i < c.length; i += step) pts.push({ i, km: cum[i], z: c[i][2] == null ? 0 : c[i][2] });
    pts.forEach((p, k) => {
      const a = pts[Math.max(0, k - 2)], b = pts[Math.min(pts.length - 1, k + 2)], dx = (b.km - a.km) * 1000;
      p.s = dx > 0 ? (b.z - a.z) / dx * 100 : 0;
    });
    return pts;
  }
  const slopeColor = s => { s = Math.abs(s); return s < 2 ? '#2f9e44' : s < 5 ? '#c9b200' : s < 8 ? '#f08c00' : '#d62828'; };
  function drawChart() {
    const cv = $('chart'), dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    cv.width = w * dpr; cv.height = h * dpr;
    const g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, w, h);
    const pts = chartData(); if (pts.length < 2) return;
    const zs = pts.map(p => p.z), zmin = Math.min(...zs), zmax = Math.max(...zs), pad = Math.max(10, (zmax - zmin) * 0.1);
    const x = km => 34 + (km / pts[pts.length - 1].km) * (w - 40), y = z => h - 16 - (z - (zmin - pad)) / ((zmax + pad) - (zmin - pad)) * (h - 26);
    const style = getComputedStyle(document.body), mute = style.getPropertyValue('--mute') || '#888';
    g.font = '10px system-ui'; g.fillStyle = mute; g.strokeStyle = 'rgba(128,128,128,.25)'; g.lineWidth = 1;
    [zmin, (zmin + zmax) / 2, zmax].forEach(z => { g.beginPath(); g.moveTo(34, y(z)); g.lineTo(w - 6, y(z)); g.stroke(); g.fillText(Math.round(z) + ' m', 2, y(z) + 3); });
    const total = pts[pts.length - 1].km, tick = total > 120 ? 20 : total > 50 ? 10 : 5;
    for (let k = 0; k <= total; k += tick) g.fillText(k + ' km', x(k) - 8, h - 3);
    for (let k = 1; k < pts.length; k++) {
      g.beginPath(); g.moveTo(x(pts[k - 1].km), y(pts[k - 1].z)); g.lineTo(x(pts[k].km), y(pts[k].z));
      g.lineTo(x(pts[k].km), h - 16); g.lineTo(x(pts[k - 1].km), h - 16); g.closePath();
      g.fillStyle = slopeColor(pts[k].s) + '55'; g.fill();
      g.beginPath(); g.moveTo(x(pts[k - 1].km), y(pts[k - 1].z)); g.lineTo(x(pts[k].km), y(pts[k].z));
      g.strokeStyle = slopeColor(pts[k].s); g.lineWidth = 2; g.stroke();
    }
    cv._pts = pts; cv._x = x;
  }
  $('chart').addEventListener('mousemove', e => {
    const cv = $('chart'), pts = cv._pts; if (!pts) return;
    const r = cv.getBoundingClientRect(), px = e.clientX - r.left;
    let best = pts[0]; pts.forEach(p => { if (Math.abs(cv._x(p.km) - px) < Math.abs(cv._x(best.km) - px)) best = p; });
    $('chartTip').textContent = `km ${best.km.toFixed(1)} · ${Math.round(best.z)} m · ${best.s.toFixed(1)} %`;
    const c = S.variants[S.sel].route.coords[best.i];
    if (!S.hover) { const el = document.createElement('div'); el.style.cssText = 'width:12px;height:12px;border-radius:50%;background:#fff;border:3px solid #1f7a4d'; S.hover = new maplibregl.Marker({ element: el }); }
    S.hover.setLngLat([c[0], c[1]]).addTo(map);
  });
  $('chart').addEventListener('mouseleave', () => { $('chartTip').textContent = ''; if (S.hover) S.hover.remove(); });
  window.addEventListener('resize', () => S.variants.length && drawChart());

  // ---------- POIs ----------
  function clearPois() { S.poiMarkers.forEach(m => m.remove()); S.poiMarkers = []; }
  async function loadPois() {
    clearPois(); $('poiInfo').textContent = '';
    $('poiToggle').textContent = S.poiHidden ? '👁 POIs einblenden' : '🙈 POIs ausblenden';
    if (S.poiHidden) { $('poiInfo').textContent = 'POIs ausgeblendet'; return; }
    const v = S.variants[S.sel], cats = [...S.poiCats]; if (!cats.length) return;
    try {
      const have = v.poiKey ? v.poiKey.split(',') : [];
      if (!v.pois || !cats.every(c => have.includes(c))) { $('poiInfo').textContent = 'Suche POIs …'; v.pois = await pois.fetchPois(v.route.coords, v.route.cum, cats); v.poiKey = cats.join(); }
      if (S.variants[S.sel] !== v) return;
      const shown = v.pois.filter(p => cats.includes(p.cat));
      shown.forEach(p => {
        const el = document.createElement('div'); el.className = 'poi'; el.textContent = pois.CATS[p.cat].emoji;
        const box = document.createElement('div'); box.className = 'pop';
        const t = document.createElement('b'); t.textContent = `${pois.CATS[p.cat].emoji} ${p.name || pois.CATS[p.cat].label}`;
        const sub = document.createElement('div'); sub.className = 'sub'; sub.textContent = `${pois.CATS[p.cat].label} · bei km ${p.km.toFixed(1)} · ${p.offM} m abseits`;
        box.append(t, sub);
        if (p.tags && p.tags.opening_hours) { const oh = document.createElement('div'); oh.textContent = '🕒 ' + p.tags.opening_hours; box.append(oh); }
        const pop = new maplibregl.Popup({ offset: 14 }).setDOMContent(box);
        box.append(btns([['➕ Zur Route hinzufügen', () => { pop.remove(); addPoint([p.lon, p.lat]); }, true]]));
        S.poiMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).setPopup(pop).addTo(map));
      });
      const cnt = c => shown.filter(p => p.cat === c).length, lines = [];
      cats.forEach(c => lines.push(`${pois.CATS[c].emoji} ${cnt(c)}`));
      const supply = cats.filter(c => ['water', 'shop', 'cafe', 'fuel'].includes(c));
      if (supply.length) { const g = pois.longestGap(shown, v.route.lengthKm, supply); lines.push(`längste Strecke ohne ${supply.map(c => pois.CATS[c].label).join('/')}: ${g.km.toFixed(0)} km (km ${g.from.toFixed(0)}–${g.to.toFixed(0)})`); }
      if (v.pois.source === 'overpass') lines.push('(Quelle: Overpass – eigene POI-Daten auf dem Server noch nicht fertig)');
      $('poiInfo').textContent = lines.join(' · ');
    } catch (e) { $('poiInfo').textContent = 'POIs gerade nicht verfügbar (' + e.message + '). Die eigenen POI-Daten werden auf dem Server noch erstellt.'; }
  }
  Object.entries(pois.CATS).forEach(([k, c]) => {
    const el = document.createElement('span'); el.className = 'chip'; el.dataset.c = k; el.textContent = `${c.emoji} ${c.label}`;
    el.onclick = () => { S.poiCats.has(k) ? S.poiCats.delete(k) : S.poiCats.add(k); sync(); save(); if (S.variants.length) loadPois(); };
    $('poiChips').appendChild(el);
    const el2 = el.cloneNode(true); el2.onclick = el.onclick; $('poiChips2').appendChild(el2);
  });
  $('poiToggle').onclick = () => { S.poiHidden = !S.poiHidden; $('poiChips2').classList.toggle('dim', S.poiHidden); if (S.variants.length) loadPois(); };

  // ---------- GPX ----------
  $('gpx').onclick = () => {
    const v = S.variants[S.sel]; if (!v) return;
    const name = `${v.mode === 'road' ? 'Rennrad' : 'Gravel'} ${v.metrics.km.toFixed(0)} km`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([geo.toGPX(name, v.route.coords)], { type: 'application/gpx+xml' }));
    a.download = name.replace(/\s+/g, '_') + '.gpx'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  // Handy: GPX über das Teilen-Menü direkt an Wahoo, Komoot & Co. geben
  function gpxFile() {
    const v = S.variants[S.sel]; if (!v) return null;
    const name = `${v.mode === 'road' ? 'Rennrad' : 'Gravel'} ${v.metrics.km.toFixed(0)} km`;
    return new File([geo.toGPX(name, v.route.coords)], name.replace(/\s+/g, '_') + '.gpx', { type: 'application/gpx+xml' });
  }
  try { if (navigator.canShare && navigator.canShare({ files: [new File(['x'], 't.gpx', { type: 'application/gpx+xml' })] })) $('share').classList.remove('hidden'); } catch (e) {}
  $('share').onclick = async () => { const f = gpxFile(); if (!f) return; try { await navigator.share({ files: [f], title: f.name }); } catch (e) {} };

  // ---------- Verdrahtung ----------
  load();
  bindSeg('modeSeg', 'mode', clearResults); bindSeg('paceSeg', 'pace'); bindSeg('goalSeg', 'goal'); bindSeg('terrainSeg', 'terrain');
  bindSeg('colorSeg', 'color', () => S.variants.length && draw());
  FIELDS.forEach(id => $(id).addEventListener('input', () => { sync(); save(); }));
  ['useWeather', 'riderKg', 'bikeKg', 'watts', 'speedRoad', 'speedGravel'].forEach(id => $(id).addEventListener('change', () => { save(); recalcSoon(); }));
  $('paceSeg').addEventListener('click', recalcSoon);
  defaultStart(); renderStartPicker();
  sync(); recalc();
})();
