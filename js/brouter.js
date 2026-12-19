// BRouter-Client + Klassifikation der Wegeigenschaften (OSM-Tags)
(function (root) {
  const geo = (root.RP && root.RP.geo) || require('./geo.js');

  const PAVED = new Set(['asphalt', 'paved', 'concrete', 'concrete:plates', 'concrete:lanes', 'paving_stones', 'chipseal', 'metal', 'tartan']);
  const COBBLE = new Set(['sett', 'cobblestone', 'unhewn_cobblestone', 'cobblestone:flattened', 'bricks', 'brick']);
  const GRAVEL = new Set(['compacted', 'fine_gravel', 'gravel', 'pebblestone']);
  const UNPAVED = new Set(['unpaved', 'dirt', 'earth', 'ground', 'grass', 'sand', 'mud', 'clay', 'woodchips', 'wood', 'grass_paver', 'snow', 'ice', 'salt']);
  const SMOOTH = { excellent: 1, good: 1, intermediate: 2, bad: 3, very_bad: 4, horrible: 5, very_horrible: 5, impassable: 5 };

  function parseTags(s) {
    const o = {};
    (s || '').trim().split(/\s+/).forEach(kv => { const i = kv.indexOf('='); if (i > 0) o[kv.slice(0, i)] = kv.slice(i + 1); });
    return o;
  }

  function roadClass(h) {
    if (!h) return 'quiet';
    h = h.replace('_link', '');
    if (['motorway', 'trunk', 'primary', 'secondary'].includes(h)) return 'main';
    if (h === 'tertiary') return 'minor';
    if (['residential', 'unclassified', 'living_street', 'service', 'road'].includes(h)) return 'quiet';
    if (h === 'track') return 'track';
    if (h === 'cycleway') return 'cycleway';
    return 'path'; // path, footway, bridleway, pedestrian, steps ...
  }

  function classify(tags) {
    const h = (tags.highway || '').replace('_link', '');
    const rc = roadClass(tags.highway);
    let surf = 'unknown';
    const s = tags.surface;
    if (PAVED.has(s)) surf = 'paved';
    else if (COBBLE.has(s)) surf = 'cobble';
    else if (GRAVEL.has(s)) surf = 'gravel';
    else if (UNPAVED.has(s)) surf = 'unpaved';
    else {
      // ohne surface-Tag: aus Wegtyp schätzen
      const tt = /grade(\d)/.exec(tags.tracktype || '');
      if (rc === 'track') surf = tt ? (+tt[1] <= 1 ? 'paved' : +tt[1] <= 3 ? 'gravel' : 'unpaved') : 'gravel';
      else if (rc === 'path') surf = 'gravel';
      else surf = 'paved'; // Straßen & Radwege ohne Angabe: meist befestigt
    }
    // Schwierigkeit 1 (Asphalt) .. 5 (sehr schwer)
    let d = { paved: 1, cobble: 2, gravel: 2, unpaved: 4, unknown: 2 }[surf];
    if (s === 'gravel' || s === 'pebblestone') d = 3;
    if (['sand', 'mud', 'grass', 'snow', 'ice', 'clay'].includes(s)) d = 5;
    const tt = /grade(\d)/.exec(tags.tracktype || '');
    if (tt) d = Math.max(d, +tt[1]);
    if (SMOOTH[tags.smoothness]) d = Math.max(d, SMOOTH[tags.smoothness]);
    if (tags['mtb:scale'] != null && !isNaN(+tags['mtb:scale'])) d = Math.max(d, 3 + Math.min(2, +tags['mtb:scale']));
    if (surf === 'paved' && !SMOOTH[tags.smoothness]) d = 1;
    // straßenbegleitender Rad-/Gehweg (BRouter liefert is_sidepath nicht; footway=sidewalk und Benutzungspflicht schon)
    const sidepath = ((h === 'cycleway' || h === 'path' || h === 'footway') && (tags.is_sidepath === 'yes' || tags.footway === 'sidewalk')) || tags.bicycle === 'use_sidepath';
    return { surf, road: rc, diff: Math.min(5, d), sidepath };
  }

  function buildSegments(coords, messages) {
    if (!messages || messages.length < 2) return [];
    const h = messages[0];
    const iLon = h.indexOf('Longitude'), iLat = h.indexOf('Latitude'), iDist = h.indexOf('Distance'), iTags = h.indexOf('WayTags');
    const index = new Map();
    coords.forEach((c, i) => {
      const k = Math.round(c[0] * 1e6) + ',' + Math.round(c[1] * 1e6);
      if (!index.has(k)) index.set(k, []);
      index.get(k).push(i);
    });
    const segs = [];
    let prev = 0;
    for (let r = 1; r < messages.length; r++) {
      const row = messages[r];
      const list = index.get((+row[iLon]) + ',' + (+row[iLat]));
      if (!list) continue;
      const end = list.find(i => i > prev);
      if (end == null) continue;
      const tags = parseTags(row[iTags]);
      segs.push({ from: prev, to: end, dist: +row[iDist] || 0, tags, cls: classify(tags) });
      prev = end;
    }
    if (prev < coords.length - 1 && segs.length) {
      const l = segs[segs.length - 1];
      segs.push({ from: prev, to: coords.length - 1, dist: 0, tags: l.tags, cls: l.cls });
    }
    return segs;
  }

  function parseGeoJSON(json) {
    const f = json && json.features && json.features[0];
    if (!f) throw new Error('Keine Route gefunden');
    const coords = f.geometry.coordinates;
    const segs = buildSegments(coords, f.properties.messages);
    // Streckenlängen sicherstellen (falls Distance fehlt): aus Geometrie
    const cum = geo.cumulative(coords);
    segs.forEach(s => { if (!s.dist) s.dist = (cum[s.to] - cum[s.from]) * 1000; });
    return { coords, segs, cum, lengthKm: cum[cum.length - 1] };
  }

  async function route(base, lonlats, profile, signal, fetchFn) {
    const f = fetchFn || fetch;
    // "name?k=v&k=v" -> profile=name&profile:k=v (Profil-Parameter, z. B. Verkehr/Radwege)
    const [pname, pq] = String(profile).split('?');
    const extra = pq ? pq.split('&').filter(Boolean).map(kv => { const [k, v] = kv.split('='); return '&profile:' + encodeURIComponent(k) + '=' + encodeURIComponent(v); }).join('') : '';
    const url = base + '?lonlats=' + encodeURIComponent(lonlats.map(p => p[0].toFixed(6) + ',' + p[1].toFixed(6)).join('|')) +
      '&profile=' + encodeURIComponent(pname) + extra + '&alternativeidx=0&format=geojson';
    profile = pname;
    // bis zu 3 Versuche bei Netzwerkfehlern, Überlast (429) oder Serverfehlern (5xx)
    let text = '', res;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        res = await f(url, { signal });
        text = await res.text();
        const busy = /watchdog/i.test(text);   // Server überlastet: Anfrage wurde abgebrochen -> kurz warten, nochmal
        if (res.ok || (res.status < 500 && res.status !== 429 && !busy) || res.status === 500) break;   // 500 = Profil/Daten fehlen: Wiederholen bringt nichts
        if (busy) { await new Promise(r => setTimeout(r, 600 + Math.random() * 1200)); continue; }
      } catch (e) {
        if (signal && signal.aborted) throw e;
        if (attempt === 3) throw new Error('BRouter nicht erreichbar (' + e.message + ')');
      }
      await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
    }
    if (!res || !res.ok) throw new Error((text || '').slice(0, 160) || ('BRouter HTTP ' + (res && res.status) + (res && res.status === 500 ? ' – Profil „' + profile + '“ nicht vorhanden oder Kartendaten für diese Gegend fehlen' : '')));
    let json;
    try { json = JSON.parse(text); } catch (e) { throw new Error(text.slice(0, 160)); }
    return parseGeoJSON(json);
  }

  const api = { route, parseGeoJSON, classify, parseTags, roadClass };
  root.RP = root.RP || {}; root.RP.brouter = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
