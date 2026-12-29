/* Angel Travels — trip cost calculator
   Runs entirely in the visitor's browser:
   places  → Indian towns in trip-data.js, then Open-Meteo and Photon for anything else
   road km → OSRM (OpenStreetMap roads), with a second server as backup
   tolls   → every plaza in trip-data.js that sits on the route, at its mini bus (LCV) fee */
(() => {
  'use strict';

  /* ═════════ PRICES — change these numbers to update the calculator ═════════ */
  const PRICING = {
    vehicles: {
      // perKm: null shows "Ask us" instead of a price.
      // toll: NHAI charges a car 0.65, a mini bus 1.05 and a bus 2.20 a km, so our mini bus fees are scaled by that.
      // border: true when the borderTax amounts below fit this vehicle.
      innova: { name: 'Innova Crysta', seats: 7, perKm: 18, toll: 0.65 / 1.05 },
      winger: { name: 'Tata Winger', seats: 9, perKm: null, toll: 0.65 / 1.05 },
      sleeper: { name: 'Urbania Sleeper', seats: 9, perKm: 35, toll: 1, border: true },
      seater: { name: 'Urbania Seater', seats: 16, perKm: 30, toll: 1, border: true },
      bus25: { name: 'Mini Bus 25', seats: 25, perKm: 38, toll: 1 },
      bus37: { name: 'Mini Bus 37', seats: 37, perKm: 43, toll: 2.2 / 1.05 },
    },
    minKmPerDay: 300,
    driverPerDay: 500,
    // Expressways that charge by distance instead of at plazas: approximate mini bus toll per km,
    // worked out from the 2026-27 fees (NE-1 about ₹225 for 79 km, NE-4 about ₹3.5 a km).
    expressways: { 1: { name: 'Ahmedabad–Vadodara Expressway', perKm: 2.85 }, 4: { name: 'Delhi–Mumbai Expressway', perKm: 3.5 }, 8: { name: 'Ahmedabad–Dholera Expressway', perKm: 3.5 } },
    otherExpresswayPerKm: 3.5,
    homeState: 'Gujarat',
    // Approximate entry tax for a 17-seat tourist vehicle registered in Gujarat.
    // amount is charged per block of `days`; minDays is the shortest period sold.
    // Set a state to { amount: 0, days: 1 } if the vehicle's permit already covers it.
    borderTax: {
      Rajasthan: { amount: 875, days: 1, minDays: 5 },
      'Madhya Pradesh': { amount: 7500, days: 3 },
      Maharashtra: { amount: 10000, days: 30 },
      'Uttar Pradesh': { amount: 800, days: 1 },
      Haryana: { amount: 1500, days: 1 },
      Punjab: { amount: 5000, days: 1 },
      'Himachal Pradesh': { amount: 5000, days: 1 },
      Uttarakhand: { amount: 2700, days: 3 },
      Goa: { amount: 8500, days: 30 },
    },
  };
  // Rates published from the dashboard replace the ones above.
  const site = window.AngelSite;
  function useRates() {
    const r = site && site.rates();
    if (!r) return;
    Object.entries(PRICING.vehicles).forEach(([k, v]) => {
      if (!(k in r)) return;
      v.perKm = r[k] > 0 ? r[k] : null;
      const card = document.querySelector(`input[name="tripVehicle"][value="${k}"]`), text = card && card.closest('label').querySelector('small');
      if (text) text.textContent = `${v.seats} seats, ${v.perKm ? `₹${v.perKm} a km` : 'ask for rate'}`;
    });
  }
  useRates();
  const WA = '919909990520';
  const ROUTERS = [
    'https://routing.openstreetmap.de/routed-car/route/v1/driving/',
    'https://router.project-osrm.org/route/v1/driving/',
  ];
  const MAX_STOPS = 8;
  const DATA_URL = 'assets/js/trip-data.js?v=20261229b';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const box = document.getElementById('trip');
  if (!box) return;
  const $ = (s, el = box) => el.querySelector(s);
  const $$ = (s, el = box) => [...el.querySelectorAll(s)];
  const rs = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
  const num = (n) => Math.round(n).toLocaleString('en-IN');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ───────── State ───────── */
  const AHMEDABAD = { name: 'Ahmedabad', state: 'Gujarat', lat: 23.0216, lon: 72.5797 };
  let stops = [{ ...AHMEDABAD }, null];
  let picked = ['sleeper']; // one vehicle, or several when comparing
  let roundTrip = true;
  let days = 1;
  let daysTouched = false;
  const city = Array(30).fill(0); // approximate km driven inside the city, per day
  let trip = null;      // the last calculated route
  let runId = 0;        // ignores answers that arrive after the trip has changed

  /* ───────── Toll and state data, loaded only when first needed ───────── */
  let dataPromise = null;
  function loadData() {
    if (window.TRIP_DATA) return Promise.resolve(window.TRIP_DATA);
    if (!dataPromise) {
      dataPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = DATA_URL;
        s.onload = () => resolve(window.TRIP_DATA);
        s.onerror = () => { dataPromise = null; s.remove(); reject(new Error('data')); };
        document.head.appendChild(s);
      });
    }
    return dataPromise;
  }

  async function getJSON(url, ms, signal) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    if (signal) signal.addEventListener('abort', () => ctl.abort());
    try {
      const r = await fetch(url, { signal: ctl.signal, referrerPolicy: 'strict-origin-when-cross-origin' });
      const j = await r.json();
      if (!r.ok && !j.code) throw new Error('http ' + r.status);
      return j;
    } finally { clearTimeout(t); }
  }

  /* ───────── Place search ───────── */
  const cache = new Map();
  const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  function presets(q) {
    const D = window.TRIP_DATA;
    if (!D) return [];
    const k = q.toLowerCase();
    const hits = D.places.filter((p) => p[0].toLowerCase().startsWith(k)).map(([name, state, lat, lon]) => ({ name, state, lat, lon }));
    // Towns are listed largest first, so the likeliest match is on top.
    for (const [name, s, lat, lon] of D.cities) {
      if (hits.length >= 6) break;
      if (!name.toLowerCase().startsWith(k) || hits.some((h) => Math.hypot(h.lat - lat, h.lon - lon) < 0.1)) continue;
      hits.push({ name, state: D.cityStates[s], lat, lon });
    }
    return hits;
  }
  async function searchPlaces(q, signal) {
    const key = q.toLowerCase();
    if (cache.has(key)) return cache.get(key);
    await loadData().catch(() => {});
    const first = presets(q);
    // A full name that we already know needs no online search.
    if (first.length && first[0].name.toLowerCase() === key) return first;
    const add = (item) => {
      // The same town is often listed several times.
      if (out.some((o) => o.name.toLowerCase() === item.name.toLowerCase() && Math.hypot(o.lat - item.lat, o.lon - item.lon) < 0.35)) return;
      out.push(item);
    };
    let failed = 0;
    try {
      const d = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?count=10&language=en&countryCode=IN&name=${encodeURIComponent(q)}`, 6000, signal);
      (d.results || []).sort((a, b) => (b.population || 0) - (a.population || 0)).forEach((r) => {
        if (!/^(PPL|ADM|MT|HTL|PRK|TMPL|SHRN|ISL|HLL|AIRP)/.test(r.feature_code || 'PPL')) return;
        const name = plain(r.name);
        add({ name, area: r.admin2 && r.admin2 !== name ? plain(r.admin2) : '', state: plain(r.admin1 || ''), lat: r.latitude, lon: r.longitude });
      });
    } catch { failed++; }
    // Landmarks, temples and hotels are only in the second search.
    if (out.length === first.length && !(signal && signal.aborted)) {
      try {
        const d = await getJSON(`https://photon.komoot.io/api/?lang=en&limit=8&bbox=68,6,98,36&lat=23&lon=73&q=${encodeURIComponent(q)}`, 5000, signal);
        (d.features || []).forEach((f) => {
          const p = f.properties;
          if (p.countrycode !== 'IN' || !p.name) return;
          add({
            name: p.name,
            area: [p.city, p.district, p.county].find((x) => x && x !== p.name) || '',
            state: p.state || '',
            lat: f.geometry.coordinates[1],
            lon: f.geometry.coordinates[0],
          });
        });
      } catch { failed++; }
    }
    if (failed === 2 && !out.length) throw new Error('search');
    const list = out.slice(0, 6);
    cache.set(key, list);
    return list;
  }

  const stopsEl = $('#tripStops');
  function renderStops() {
    stopsEl.innerHTML = stops.map((s, i) => `
      <li class="t-stop" data-i="${i}">
        <span class="t-pin" aria-hidden="true">${i === 0 ? 'A' : String.fromCharCode(65 + i)}</span>
        <div class="t-combo">
          <label for="tripStop${i}">${i === 0 ? 'Starting from' : i === stops.length - 1 ? (roundTrip ? 'Going to' : 'Ending at') : 'Stop ' + i}</label>
          <input id="tripStop${i}" type="text" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="tripList${i}" placeholder="Type a city or district" value="${s ? esc(s.name) : ''}" />
          <ul class="t-list" id="tripList${i}" role="listbox" hidden></ul>
        </div>
        ${stops.length > 2 ? `<button type="button" class="t-remove" aria-label="Remove ${s ? esc(s.name) : 'this stop'}"><span></span><span></span></button>` : ''}
      </li>`).join('');
    $$('.t-stop', stopsEl).forEach(wireStop);
    $('#tripAdd').hidden = stops.length >= MAX_STOPS;
    const end = $('#tripEnd');
    end.hidden = !roundTrip;
    end.querySelector('strong').textContent = stops[0] ? stops[0].name : 'your starting place';
  }

  function wireStop(li) {
    const i = +li.dataset.i;
    const input = $('input', li);
    const list = $('.t-list', li);
    let items = [], active = -1, timer, ctl;

    const close = () => { list.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
    const choose = (p) => {
      clearTimeout(timer);
      if (ctl) ctl.abort();
      stops[i] = p;
      input.value = p.name;
      input.classList.remove('is-bad');
      close();
      if (i === 0) $('#tripEnd strong').textContent = p.name;
      changed();
    };
    const mark = () => $$('li', list).forEach((el, k) => {
      el.classList.toggle('is-active', k === active);
      el.setAttribute('aria-selected', String(k === active));
      if (k === active) input.setAttribute('aria-activedescendant', el.id);
    });
    const show = (arr, msg) => {
      items = arr;
      active = -1;
      list.innerHTML = arr.length
        ? arr.map((p, k) => `<li role="option" id="tripOpt${i}-${k}" aria-selected="false" data-k="${k}"><b>${esc(p.name)}</b><small>${esc([p.area, p.state].filter(Boolean).join(', '))}</small></li>`).join('')
        : `<li class="t-none">${esc(msg)}</li>`;
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    };

    input.addEventListener('focus', () => { loadData().catch(() => {}); input.select(); });
    input.addEventListener('input', () => {
      const q = input.value.trim();
      stops[i] = null;
      invalidate();
      clearTimeout(timer);
      if (ctl) ctl.abort();
      if (q.length < 2) { close(); return; }
      const quick = presets(q);
      if (quick.length) show(quick); else if (q.length > 2) show([], 'Searching…'); else close();
      if (q.length < 3) return;
      timer = setTimeout(async () => {
        const mine = ctl = new AbortController();
        try {
          const r = await searchPlaces(q, mine.signal);
          if (!mine.signal.aborted && document.activeElement === input && (active < 0 || list.hidden)) show(r, 'No place found. Check the spelling');
        } catch {
          if (!mine.signal.aborted && !quick.length) show([], 'Place search is not responding. Try again');
        }
      }, 280);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (list.hidden || !items.length) return;
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        mark();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (!list.hidden && items.length) choose(items[Math.max(0, active)]);
        else input.blur();
      } else if (e.key === 'Escape') close();
    });
    // pointerdown keeps the field from losing focus before the choice registers
    list.addEventListener('pointerdown', (e) => e.preventDefault());
    list.addEventListener('mousedown', (e) => e.preventDefault()); // Safari
    list.addEventListener('click', (e) => { const el = e.target.closest('[data-k]'); if (el) choose(items[+el.dataset.k]); });
    input.addEventListener('blur', async () => {
      close();
      const q = input.value.trim();
      if (stops[i] || !q) return;
      await loadData().catch(() => {});
      const known = presets(q)[0];
      if (known && q.length > 2 && input.isConnected && !stops[i] && input.value.trim() === q && document.activeElement !== input) { choose(known); return; }
      // Typed but not picked: use the best match, shown by name so it can be checked.
      const at = input;
      try {
        const r = await searchPlaces(q);
        if (!at.isConnected || stops[i] || at.value.trim() !== q || document.activeElement === at) return;
        if (r[0]) choose(r[0]); else at.classList.add('is-bad');
      } catch { if (at.isConnected) at.classList.add('is-bad'); }
    });
    const rm = $('.t-remove', li);
    if (rm) rm.addEventListener('click', () => { stops.splice(i, 1); renderStops(); changed(); });
  }

  /* ───────── Route maths ───────── */
  const KM = 111.195;
  function decode(str) {
    let i = 0, lat = 0, lon = 0;
    const out = [];
    const next = () => {
      let shift = 0, v = 0, b;
      do { b = str.charCodeAt(i++) - 63; v |= (b & 31) << shift; shift += 5; } while (b >= 32);
      return v & 1 ? ~(v >> 1) : v >> 1;
    };
    while (i < str.length) { lat += next(); lon += next(); out.push([lat / 1e5, lon / 1e5]); }
    return out;
  }

  // Every toll plaza within 160 m of the road, in driving order, once per pass.
  function findTolls(pts, plazas) {
    const CELL = 0.02;
    const grid = new Map();
    plazas.forEach((p, id) => {
      const k = Math.floor(p[0] / CELL) + ':' + Math.floor(p[1] / CELL);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(id);
    });
    const near = new Map();
    let run = 0;
    for (let j = 1; j < pts.length; j++) {
      const [a0, o0] = pts[j - 1], [a1, o1] = pts[j];
      const cos = Math.cos((a0 * Math.PI) / 180) * KM;
      const len = Math.hypot((a1 - a0) * KM, (o1 - o0) * cos);
      const seen = new Set();
      for (let y = Math.floor((Math.min(a0, a1) - 0.002) / CELL); y <= Math.floor((Math.max(a0, a1) + 0.002) / CELL); y++) {
        for (let x = Math.floor((Math.min(o0, o1) - 0.002) / CELL); x <= Math.floor((Math.max(o0, o1) + 0.002) / CELL); x++) {
          (grid.get(y + ':' + x) || []).forEach((id) => seen.add(id));
        }
      }
      seen.forEach((id) => {
        const p = plazas[id];
        const ax = (o0 - p[1]) * cos, ay = (a0 - p[0]) * KM, dx = (o1 - o0) * cos, dy = (a1 - a0) * KM;
        const q = dx * dx + dy * dy;
        const t = q ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)) : 0;
        const d = Math.hypot(ax + t * dx, ay + t * dy);
        if (d > 0.16) return;
        const at = run + t * len;
        const passes = near.get(id) || near.set(id, []).get(id);
        const last = passes[passes.length - 1];
        if (last && at - last.at < 3) { if (d < last.d) { last.at = at; last.d = d; } } else passes.push({ at, d });
      });
      run += len;
    }
    let hits = [];
    near.forEach((passes, id) => passes.forEach((p) => {
      const z = plazas[id];
      hits.push({ at: p.at, d: p.d, lat: z[0], lon: z[1], name: z[2], fee: z[3], approx: !!z[4] });
    }));
    hits.sort((a, b) => a.at - b.at);
    // Two records for one plaza: keep the one with a published fee.
    const out = [];
    hits.forEach((h) => {
      const last = out[out.length - 1];
      if (last && h.at - last.at < 1.5) {
        if ((!last.fee && h.fee) || (!!last.fee === !!h.fee && h.d < last.d)) out[out.length - 1] = h;
      } else out.push(h);
    });
    return out;
  }

  // National expressways (NE-1, NE-4 …) are tolled by the distance driven on them.
  function expresswayTolls(legs) {
    const out = [];
    legs.forEach((leg) => {
      const km = {};
      (leg.steps || []).forEach((s) => {
        const m = /\bNE[- ]?(\d+)/.exec(s.ref || '');
        if (m) km[m[1]] = (km[m[1]] || 0) + s.distance / 1000;
      });
      Object.entries(km).forEach(([n, d]) => {
        if (d < 5) return;
        const e = PRICING.expressways[n] || { name: 'National Expressway ' + n, perKm: PRICING.otherExpresswayPerKm };
        out.push({ name: `${e.name}, ${Math.round(d)} km`, fee: Math.round((d * e.perKm) / 5) * 5, approx: true, road: true });
      });
    });
    return out;
  }

  function inside(lat, lon, rings) {
    return rings.some((r) => {
      let c = false;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        if ((r[i][1] > lat) !== (r[j][1] > lat) && lon < ((r[j][0] - r[i][0]) * (lat - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
      }
      return c;
    });
  }
  function kmByState(pts, states) {
    const km = {};
    const names = Object.keys(states);
    let last = names[0], carry = 0;
    for (let j = 1; j < pts.length; j++) {
      carry += Math.hypot((pts[j][0] - pts[j - 1][0]) * KM, (pts[j][1] - pts[j - 1][1]) * KM * Math.cos((pts[j][0] * Math.PI) / 180));
      if (carry < 2 && j < pts.length - 1) continue;
      if (!inside(pts[j][0], pts[j][1], states[last] || [])) last = names.find((n) => inside(pts[j][0], pts[j][1], states[n])) || '';
      if (last) km[last] = (km[last] || 0) + carry;
      carry = 0;
    }
    return km;
  }

  async function getRoute(places) {
    const path = places.map((p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(';') + '?overview=full&geometries=polyline&steps=true';
    let err = new Error('route');
    for (const base of ROUTERS) {
      try {
        const d = await getJSON(base + path, 14000);
        if (d.code === 'NoRoute' || d.code === 'NoSegment') { err = new Error('noroad'); break; }
        if (d.code !== 'Ok') continue;
        if (d.waypoints.some((w) => w.distance > 15000)) { err = new Error('noroad'); break; }
        return d.routes[0];
      } catch (e) { /* try the backup server */ }
    }
    throw err;
  }

  /* ───────── Calculation ───────── */
  const out = $('#tripResult');
  const setView = (v) => { out.dataset.view = v; };
  let debounce;

  // An example stays highlighted only while the stops still match it.
  function markExample() {
    const now = stops.map((s) => (s ? s.name : '')).join('|');
    $$('[data-trip]').forEach((b) => b.setAttribute('aria-pressed', String(roundTrip && b.dataset.trip === now)));
  }
  function invalidate() {
    markExample();
    runId++;
    clearTimeout(debounce);
    trip = null;
    setView('empty');
  }
  function changed() {
    invalidate();
    if (stops.some((s) => !s)) return;
    debounce = setTimeout(calculate, 250);
  }

  async function calculate() {
    const places = [...stops];
    if (roundTrip) places.push(stops[0]);
    const same = places.some((p, i) => i && Math.hypot(p.lat - places[i - 1].lat, p.lon - places[i - 1].lon) < 0.003);
    if (same) { fail('Two places in a row are the same. Change one to see the cost.', false); return; }
    const id = ++runId;
    setView('loading');
    try {
      const [route, data] = await Promise.all([getRoute(places), loadData()]);
      if (id !== runId) return;
      const pts = decode(route.geometry);
      trip = {
        places,
        km: route.distance / 1000,
        legs: route.legs.map((l) => l.distance / 1000),
        // The router assumes a car on an empty road; a loaded van with traffic takes about 40% longer.
        hours: (route.duration / 3600) * 1.4,
        pts,
        tolls: [...findTolls(pts, data.tolls), ...expresswayTolls(route.legs)],
        states: kmByState(pts, data.states),
      };
      if (!daysTouched) days = Math.min(30, Math.max(1, Math.round(trip.km / 350)));
      render();
      drawMap();
    } catch (e) {
      if (id !== runId) return;
      if (e.message === 'noroad') fail('We could not find a road between these places. Try a nearby town.', false);
      else fail('The distance service is not responding right now.', true);
    }
  }
  function fail(msg, retry) {
    trip = null;
    $('#tripError').textContent = msg;
    $('#tripRetry').hidden = !retry;
    setView('error');
  }
  $('#tripRetry').addEventListener('click', calculate);

  /* ───────── Travel date ───────── */
  const dateBox = $('#tripDate');
  {
    const d = new Date();
    dateBox.min = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const nice = (add) => {
    const [y, m, d] = dateBox.value.split('-').map(Number);
    return new Date(y, m - 1, d + add).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  };
  const needDate = (on) => { $('#tripDateNeed').hidden = !on; dateBox.classList.toggle('is-bad', on); };
  ['input', 'change'].forEach((t) => dateBox.addEventListener(t, () => { needDate(false); render(); }));
  $('#tripSend').addEventListener('click', (e) => {
    if (dateBox.value) return;
    e.preventDefault();
    needDate(true);
    dateBox.closest('.t-step').scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
    dateBox.focus({ preventScroll: true });
  });

  const cityKm = () => city.slice(0, days).reduce((a, n) => a + n, 0);

  // One small box per day. Rebuilt only when the number of days changes, so typing is never interrupted.
  const cityBox = $('#tripCityDays');
  function renderCity() {
    if (cityBox.children.length !== days) {
      cityBox.innerHTML = Array.from({ length: days }, (_, i) => `<label><span>Day ${i + 1}</span><input type="text" inputmode="numeric" maxlength="3" autocomplete="off" placeholder="0" data-day="${i}" aria-label="City km on day ${i + 1}" /></label>`).join('');
    }
    $$('input', cityBox).forEach((el, i) => { if (el !== document.activeElement) el.value = city[i] || ''; });
    const sum = cityKm();
    $('#tripCityTotal').textContent = sum ? `+${num(sum)} km` : 'Add';
    $('#tripCity').classList.toggle('has-km', sum > 0);
    $$('[data-city]').forEach((b) => b.setAttribute('aria-pressed', String(sum > 0 && city.slice(0, days).every((n) => n === +b.dataset.city))));
  }
  cityBox.addEventListener('input', (e) => {
    const el = e.target;
    el.value = el.value.replace(/\D/g, '');
    city[+el.dataset.day] = Math.min(500, +el.value || 0);
    render();
  });
  cityBox.addEventListener('focusin', (e) => e.target.select());
  cityBox.addEventListener('focusout', (e) => { e.target.value = city[+e.target.dataset.day] || ''; });
  cityBox.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const next = cityBox.querySelector(`[data-day="${+e.target.dataset.day + 1}"]`);
    if (next) next.focus(); else e.target.blur();
  });
  $$('[data-city]').forEach((b) => b.addEventListener('click', () => { city.fill(+b.dataset.city); render(); }));

  // Which part of the route is driven on which day. The minimum is charged on every day separately,
  // so the days matter: out 360 km, a day in town, back 360 km is 360 + 300 + 360.
  const LONG_DRIVE = 700; // km; a longer drive is shared over two or more days when there are days to spare
  function planDays() {
    let sum = 0, before = 0;
    const legs = trip.legs.map((l, i) => {
      sum += l;
      const km = Math.round(sum) - before; // rounded so the days always add up to the route
      before += km;
      return { km, from: trip.places[i].name, to: trip.places[i + 1].name };
    });
    const n = legs.length;
    const through = (a, b) => [legs[a].from, ...legs.slice(a, b).map((l) => l.to)].join(' → ');
    const total = (a, b) => legs.slice(a, b).reduce((s, l) => s + l.km, 0);

    if (n >= days) {
      // As many drives as days, or more: join neighbours so that the longest day is as short as possible.
      const best = Array.from({ length: days + 1 }, () => Array(n + 1).fill(null));
      best[0][0] = { max: 0, cut: 0 };
      for (let d = 1; d <= days; d++) {
        for (let e = d; e <= n; e++) {
          for (let s = d - 1; s < e; s++) {
            if (!best[d - 1][s]) continue;
            const max = Math.max(best[d - 1][s].max, total(s, e));
            if (!best[d][e] || max < best[d][e].max) best[d][e] = { max, cut: s };
          }
        }
      }
      const out = [];
      for (let d = days, e = n; d > 0; d--) {
        const s = best[d][e].cut;
        out.unshift({ what: through(s, e), km: total(s, e) });
        e = s;
      }
      return out;
    }

    // Days to spare: share out very long drives first, then stay at the stops.
    let spare = days - n;
    const parts = legs.map(() => 1);
    while (spare > 0) {
      let long = -1;
      legs.forEach((l, i) => { if (l.km / parts[i] > LONG_DRIVE && (long < 0 || l.km / parts[i] > legs[long].km / parts[long])) long = i; });
      if (long < 0) break;
      parts[long]++;
      spare--;
    }
    const places = roundTrip && n > 1 ? n - 1 : n;
    const stay = legs.map((_, i) => (i < places ? Math.floor(spare / places) + (i < spare % places ? 1 : 0) : 0));
    return legs.flatMap((l, i) => [
      ...Array.from({ length: parts[i] }, (_, k) => ({
        what: `${l.from} → ${l.to}${parts[i] > 1 ? `, part ${k + 1}` : ''}`,
        km: Math.round((l.km * (k + 1)) / parts[i]) - Math.round((l.km * k) / parts[i]),
      })),
      ...Array.from({ length: stay[i] }, () => ({ what: `Stay in ${l.to}`, km: 0 })),
    ]);
  }

  function price(v) {
    const veh = PRICING.vehicles[v];
    const local = cityKm();
    const km = Math.round(trip.km) + local;
    const plan = planDays().map((d, i) => ({ ...d, city: city[i], bill: Math.max(PRICING.minKmPerDay, d.km + city[i]) }));
    const billKm = plan.reduce((a, d) => a + d.bill, 0);
    const tollFee = (t) => (veh.toll === 1 ? t.fee : Math.round((t.fee * veh.toll) / 5) * 5);
    const taxes = [];
    const unknown = [];
    Object.entries(trip.states).forEach(([s, skm]) => {
      if (s === PRICING.homeState || skm < 15) return;
      const r = PRICING.borderTax[s];
      if (!r || !veh.border) { unknown.push(s); return; }
      const inState = Math.max(1, Math.ceil((days * skm) / trip.km));
      const span = Math.max(inState, r.minDays || 1);
      taxes.push({ state: s, amount: Math.ceil(span / r.days) * r.amount });
    });
    const fare = veh.perKm && billKm * veh.perKm;
    const driver = days * PRICING.driverPerDay;
    const toll = trip.tolls.reduce((a, t) => a + tollFee(t), 0);
    const tax = taxes.reduce((a, t) => a + t.amount, 0);
    return { ...veh, tollFee, local, km, plan, billKm, fare, driver, toll, tax, taxes, unknown, total: fare && fare + driver + toll + tax };
  }

  /* ───────── Result card ───────── */
  const shown = {};
  function roll(el, key, to) {
    const from = shown[key] || 0;
    shown[key] = to;
    if (reduced || from === to) { el.textContent = rs(to); return; }
    const t0 = performance.now();
    const step = (now) => {
      if (shown[key] !== to) return;
      const t = Math.min(1, (now - t0) / 900);
      el.textContent = rs(from + (to - from) * (1 - Math.pow(1 - t, 4)));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function render() {
    $('#tripDays').textContent = days;
    $('#tripDaysWord').textContent = days === 1 ? 'day' : 'days';
    $('#tripLess').disabled = days <= 1;
    $('#tripMore').disabled = days >= 30;
    renderCity();
    $('#tripDates').textContent = !dateBox.value ? '' : days > 1 ? `${nice(0)} to ${nice(days - 1)}` : nice(0);
    dateBox.parentElement.classList.toggle('is-empty', !dateBox.value);
    if (!trip) return;
    const many = picked.length > 1;
    const list = picked.map(price);
    // Some vehicles have no border tax figure. Leave it out for all of them, so the comparison stays fair.
    const noTax = many && list.some((x) => x.unknown.length);
    if (noTax) list.forEach((x) => { if (x.total) x.total -= x.tax; });
    list.sort((a, b) => (a.total || Infinity) - (b.total || Infinity));
    const p = list[0];
    const paid = trip.tolls.filter((t) => t.fee);
    const unpaid = [...new Set(trip.tolls.filter((t) => !t.fee).map((t) => t.name))];
    const perDay = trip.hours / days;

    $('#tripKm').textContent = num(p.km);
    $('#tripHours').textContent = '~' + Math.max(1, Math.round(trip.hours));
    $('#tripTollCount').textContent = paid.length;
    $('#tripLegs').innerHTML = p.plan.map((d, i) => {
      const real = d.km + d.city;
      const bits = [d.km && d.city ? `${num(d.km)} km + ${num(d.city)} km city` : d.city ? `${num(d.city)} km city` : d.km && d.bill > real ? `${num(d.km)} km` : '', d.bill > real ? 'minimum charged' : ''].filter(Boolean).join(', ');
      return `<li><span><b>Day ${i + 1}</b> ${esc(d.what)}${bits ? `<small>${bits}</small>` : ''}</span><span>${num(d.bill)} km</span></li>`;
    }).join('') + `<li class="t-sum"><span>Total charged</span><span>${num(p.billKm)} km</span></li>`;

    $('#tripKmNote').textContent = p.billKm > p.km
      ? `You travel about ${num(p.km)} km. Each day is charged for at least ${PRICING.minKmPerDay} km, so ${num(p.billKm)} km is charged.`
      : `Every day is above the ${PRICING.minKmPerDay} km minimum, so you pay for the actual distance.`;
    const tight = $('#tripTight');
    tight.hidden = perDay <= 10;
    tight.textContent = `That is about ${Math.round(perDay)} hours of driving a day. Adding a day makes the trip more comfortable.`;
    $('#tripOneway').hidden = roundTrip;

    const row = (label, sub, value) => `<tr><th scope="row">${label}<small>${sub}</small></th><td>${value}</td></tr>`;
    const states = [...new Set(list.flatMap((x) => [...x.taxes.map((t) => t.state), ...x.unknown]))];
    const priced = list.filter((x) => x.total);
    $('#tripRows').innerHTML = many
      ? list.map((x) => `<tr class="t-cmp"><th scope="row">${x.name}<small>${x.seats} seats${x.fare ? `. Fare ${rs(x.fare)}, driver ${rs(x.driver)}, toll ~${rs(x.toll)}${x.tax && !noTax ? `, border tax ~${rs(x.tax)}` : ''}` : ''}</small></th><td>${x.total ? `${rs(x.total)}<small>${rs(x.total / x.seats)} a seat</small>` : 'Ask us'}</td></tr>`).join('')
      : row('Vehicle fare', p.perKm ? `${num(p.billKm)} km at ₹${p.perKm} a km` : `${num(p.billKm)} km`, p.fare ? rs(p.fare) : 'Ask us')
        + row('Driver allowance', `${days} ${days === 1 ? 'day' : 'days'} at ₹${PRICING.driverPerDay}`, rs(p.driver))
        + row('Toll tax, approx.', paid.length ? `${paid.length} toll ${paid.length === 1 ? 'charge' : 'charges'}` : 'No published toll fees on this route', rs(p.toll))
        + row('Border tax, approx.', esc(states.join(', ')) || 'Not needed within Gujarat', p.unknown.length && !p.tax ? 'Ask us' : rs(p.tax));

    $('#tripTotals').innerHTML = many ? '' : `<div class="t-total"><span>Total approx. amount</span><strong>${p.total ? '' : 'Ask us'}</strong></div>`;
    if (!many && p.total) roll($('#tripTotals strong'), 'one', p.total);
    const diff = $('#tripDiff');
    diff.hidden = many ? priced.length < 2 : !!p.total;
    if (many && priced.length > 1) {
      const seat = [...priced].sort((a, b) => a.total / a.seats - b.total / b.seats)[0];
      diff.textContent = seat === priced[0]
        ? `${seat.name} is the cheapest, in total and for each seat.`
        : `${priced[0].name} has the lowest total. ${seat.name} costs the least for each seat when it is full.`;
    } else if (!many) diff.textContent = `Send us this trip and we will reply with the ${p.name} rate.`;
    $('#tripSay').textContent = `Approximate total: ${list.map((x) => `${x.name} ${x.total ? rs(x.total) : 'on request'}`).join(', ')} for ${num(p.km)} km and ${days} ${days === 1 ? 'day' : 'days'}.`;

    const det = $('#tripTolls');
    det.hidden = !trip.tolls.length;
    $('summary', det).textContent = many ? `Tolls on this route, ${p.name}` : 'Tolls on this route';
    $('#tripTollList').innerHTML = trip.tolls.filter((t) => t.fee).map((t) => `<li><span>${esc(t.name)}</span><span>${t.approx || p.tollFee(t) !== t.fee ? '~' : ''}${rs(p.tollFee(t))}</span></li>`).join('');
    const un = $('#tripUnpriced');
    un.hidden = !unpaid.length;
    un.textContent = unpaid.length ? `No published fee for our vehicle size, so not in the total: ${unpaid.join(', ')}.` : '';
    const ux = $('#tripUntaxed');
    const missing = noTax ? states : p.unknown;
    ux.hidden = !missing.length;
    ux.textContent = missing.length ? `Border tax for ${missing.join(', ')} is not in ${many ? 'these totals' : 'the total'}. We will confirm it in your quote.` : '';

    // Only what Angel Travels needs to reply: the vehicle, the places and the dates.
    const msg = [
      'Hello Angel Travels! I would like to enquire about a car rental.',
      `Vehicle: ${list.map((x) => x.name).join(', ')}`,
      `Trip: ${trip.places.map((x) => x.name).join(' → ')}`,
      `Travel date: ${dateBox.value ? nice(0) : ''}`,
      ...(dateBox.value && days > 1 ? [`Last day: ${nice(days - 1)}`] : []),
    ].join('\n');
    $('#tripSend').href = `https://wa.me/${WA}?text=${encodeURIComponent(msg)}`;
    const ll = trip.places.map((x) => `${x.lat.toFixed(5)},${x.lon.toFixed(5)}`);
    const via = ll.slice(1, -1).join('|');
    $('#tripGoogle').href = `https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=${ll[0]}&destination=${ll[ll.length - 1]}${via ? '&waypoints=' + encodeURIComponent(via) : ''}`;
    setView('done');
  }

  /* ───────── Route drawing ───────── */
  let driveId = 0;
  function drawMap() {
    const W = 520, H = 250, P = 34;
    const merc = (la) => (Math.log(Math.tan(Math.PI / 4 + (la * Math.PI) / 360)) * 180) / Math.PI;
    const every = Math.max(1, Math.floor(trip.pts.length / 420));
    const pts = trip.pts.filter((_, i) => i % every === 0 || i === trip.pts.length - 1).map(([la, lo]) => [lo, merc(la)]);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const k = Math.min((W - 2 * P) / Math.max(x1 - x0, 0.01), (H - 2 * P) / Math.max(y1 - y0, 0.01));
    const ox = (W - (x1 - x0) * k) / 2, oy = (H - (y1 - y0) * k) / 2;
    const X = (lo) => +(ox + (lo - x0) * k).toFixed(1);
    const Y = (la) => +(H - oy - (merc(la) - y0) * k).toFixed(1);
    const d = 'M' + pts.map(([lo, m]) => `${X(lo)} ${(H - oy - (m - y0) * k).toFixed(1)}`).join('L');
    const uniq = roundTrip ? trip.places.slice(0, -1) : trip.places;
    const used = [];
    const labels = uniq.map((p) => {
      const x = X(p.lon), y = Y(p.lat);
      const end = x > W * 0.68;
      let ly = y < 26 ? y + 20 : y - 11;
      while (used.some((u) => Math.abs(u[0] - x) < 90 && Math.abs(u[1] - ly) < 13)) ly += 14;
      used.push([x, ly]);
      return `<circle class="m-stop" cx="${x}" cy="${y}" r="5"/><text x="${x}" y="${ly}" text-anchor="${end ? 'end' : x < W * 0.32 ? 'start' : 'middle'}">${esc(p.name)}</text>`;
    }).join('');
    $('#tripMap').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Drawing of the route: ${esc(trip.places.map((p) => p.name).join(' to '))}">
      <path class="m-under" d="${d}"/><path class="m-line" d="${d}" pathLength="1"/>
      ${trip.tolls.filter((t) => !t.road).map((t) => `<circle class="m-toll" cx="${X(t.lon)}" cy="${Y(t.lat)}" r="2.6"/>`).join('')}
      ${labels}<g class="m-bus"><circle r="9"/><path d="M-5-3h8l3 3v3H-5z"/></g></svg>`;
    const line = $('.m-line'), bus = $('.m-bus');
    const total = line.getTotalLength();
    const id = ++driveId;
    const place = (t) => { const q = line.getPointAtLength(total * t); bus.setAttribute('transform', `translate(${q.x} ${q.y})`); line.style.strokeDashoffset = 1 - t; };
    if (reduced) { place(1); return; }
    const t0 = performance.now(), dur = 2600;
    const step = (now) => {
      if (id !== driveId) return;
      const t = Math.min(1, Math.max(0, (now - t0) / dur));
      place(t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* ───────── Controls ───────── */
  const boxes = $$('input[name="tripVehicle"]');
  boxes.forEach((b) => b.addEventListener('change', () => {
    const on = boxes.filter((x) => x.checked).map((x) => x.value);
    if (!on.length) { b.checked = true; return; } // one vehicle always stays chosen
    picked = on;
    render();
  }));
  $('#tripCompare').addEventListener('change', (e) => {
    const many = e.target.checked;
    const keep = picked.slice(0, many ? undefined : 1);
    // Cleared first: while the types change, one radio would switch the others off.
    boxes.forEach((b) => { b.checked = false; b.type = many ? 'checkbox' : 'radio'; });
    boxes.forEach((b) => { if (keep.includes(b.value)) b.checked = true; });
    picked = keep;
    $('#tripPick').hidden = !many;
    render();
  });
  $('#tripRound').addEventListener('change', (e) => { roundTrip = e.target.checked; renderStops(); changed(); });
  $('#tripAdd').addEventListener('click', () => { stops.push(null); renderStops(); invalidate(); $(`#tripStop${stops.length - 1}`).focus(); });
  const setDays = (n) => { days = Math.min(30, Math.max(1, n)); daysTouched = true; render(); };
  $('#tripLess').addEventListener('click', () => setDays(days - 1));
  $('#tripMore').addEventListener('click', () => setDays(days + 1));
  $$('[data-trip]').forEach((b) => b.addEventListener('click', async () => {
    // Tapping the selected example again clears the whole trip.
    if (b.getAttribute('aria-pressed') === 'true') {
      stops = [{ ...AHMEDABAD }, null];
      roundTrip = true;
      $('#tripRound').checked = true;
      days = 1;
      daysTouched = false;
      city.fill(0);
      renderStops();
      invalidate();
      render();
      return;
    }
    try { await loadData(); } catch { fail('The calculator could not load. Check your connection and try again.', false); return; }
    const pick = b.dataset.trip.split('|').map((n) => {
      const p = window.TRIP_DATA.places.find((x) => x[0] === n);
      return { name: p[0], state: p[1], lat: p[2], lon: p[3] };
    });
    stops = pick;
    roundTrip = true;
    $('#tripRound').checked = true;
    daysTouched = false;
    renderStops();
    changed();
  }));

  // Fetch the town list just before the calculator comes into view, so suggestions are instant.
  const near = new IntersectionObserver((es) => {
    if (!es.some((e) => e.isIntersecting)) return;
    near.disconnect();
    loadData().catch(() => {});
  }, { rootMargin: '1200px 0px' });
  near.observe(box);
  new IntersectionObserver((es) => {
    document.documentElement.classList.toggle('trip-in-view', es[es.length - 1].isIntersecting);
  }, { rootMargin: '-78% 0px -4% 0px' }).observe(box);

  // A browser may restore an earlier choice after a refresh.
  $('#tripCompare').checked = false;
  const on = $('input[name="tripVehicle"]:checked');
  if (on) picked = [on.value];
  roundTrip = $('#tripRound').checked;
  renderStops();
  render();
  if (site) site.fresh.then(() => { useRates(); render(); });
})();
