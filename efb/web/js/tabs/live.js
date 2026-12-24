// Live: pilots online on the VATSIM network, on a map and in a list. Friends are kept in Settings.
import { routeTabs } from '../sections.js';
import { S, h, api, setS, num, fmtT, fmtAlt } from '../core.js';
import { toast } from '../widgets.js';
import { airlineOf, airlineLogoImg } from '../airlines.js';
import { aircraftName } from '../aircraft-types.js';

const REFRESH_MS = 30000;
const MAX_ROWS = 250, MAX_PLANES = 450;
let data = null, filter = 'all', query = '', timer = null, map = null, layer = null, canvasRenderer = null;
let listEl, headEl, mapEl, lastFit = '';

const friends = () => (S.settings.vatsimFriends || []).map(x => String(x).toUpperCase());
const isFriend = p => { const f = friends(); return f.includes(String(p.cid)) || f.includes(p.callsign.toUpperCase()); };
const isMe = p => S.settings.vatsimCid && String(p.cid) === String(S.settings.vatsimCid);
const flightAirports = () => [S.flight.dep, S.flight.arr, S.flight.altn, S.flight.diversion?.to].filter(Boolean).map(x => x.toUpperCase());

function filtered() {
  if (!data) return [];
  const q = query.trim().toUpperCase(), apts = flightAirports();
  let list = data.pilots;
  if (filter === 'friends') list = list.filter(p => isFriend(p) || isMe(p));
  else if (filter === 'airports') list = list.filter(p => apts.includes((p.dep || '').toUpperCase()) || apts.includes((p.arr || '').toUpperCase()));
  if (q) list = list.filter(p => [p.callsign, p.dep, p.arr, p.aircraft, p.name, String(p.cid)].some(v => (v || '').toUpperCase().includes(q)));
  return [...list].sort((a, b) => (isMe(b) - isMe(a)) || (isFriend(b) - isFriend(a)) || a.callsign.localeCompare(b.callsign));
}

async function toggleFriend(p) {
  const list = S.settings.vatsimFriends || [];
  const key = String(p.cid);
  const on = isFriend(p);
  await setS(['vatsimFriends'], on ? list.filter(x => String(x).toUpperCase() !== key && String(x).toUpperCase() !== p.callsign.toUpperCase()) : [...list, key]);
  toast(`${p.callsign} ${on ? 'removed from' : 'added to'} your friends.`, 'good');
}

// ---------------------------------------------------------------- data
async function load(quiet) {
  try {
    data = await api('/api/vatsim');
    renderAll();
  } catch (e) {
    if (!quiet || !data) {
      headEl.replaceChildren(h('span', { class: 'warn-text' }, 'VATSIM data could not be loaded: ' + e.message));
      if (!data) listEl.replaceChildren(h('div', { class: 'empty' }, 'The PC running NAVDECK EFB needs an internet connection for live VATSIM traffic.'));
    }
  }
}

// ---------------------------------------------------------------- map
// Every pilot is drawn as an aircraft symbol pointing along its heading, on one canvas so that thousands
// of aircraft stay smooth on an iPad. Tapping one opens a panel like Flightradar24: airline and logo,
// route with progress, aircraft type, altitude, speed, position, squawk and pilot. Its route is drawn on the map.
const PLANE_D = 'M12 1.5c.9 0 1.5 1.3 1.5 2.6v4.6l8 4.6v2.2l-8-2.4v4.7l2.4 1.8v1.7L12 20.4l-3.9.9v-1.7l2.4-1.8v-4.7l-8 2.4v-2.2l8-4.6V4.1c0-1.3.6-2.6 1.5-2.6z';
const PLANE_SVG = `<svg viewBox="0 0 24 24"><path d="${PLANE_D}"/></svg>`;
const COLORS = { traffic: '#f5c542', friend: '#4fd8ff', me: '#3ef0a0', selected: '#ff4fd8' };
let selected = null, follow = false, pickedAt = 0, panelEl = null, routeLayer = null, PlaneMarker = null, plane2d = null;
const keyOf = p => String(p.cid || p.callsign);

function planeClass() {
  if (PlaneMarker || !window.L?.CircleMarker) return PlaneMarker;
  plane2d = typeof Path2D === 'function' ? new Path2D(PLANE_D) : null;
  PlaneMarker = window.L.CircleMarker.extend({
    _updatePath() {
      const r = this._renderer;
      if (!r || !r._ctx || !r._drawing || this._empty()) return;
      const ctx = r._ctx, pt = this._point, o = this.options, size = this._radius * 2;
      if (!pt) return;
      ctx.save();
      try {
      ctx.translate(pt.x, pt.y);
      ctx.rotate(((o.hdg || 0) * Math.PI) / 180);
      ctx.scale(size / 24, size / 24);
      ctx.translate(-12, -12);
      if (o.glow) { ctx.shadowColor = o.fillColor; ctx.shadowBlur = 14; }
      ctx.fillStyle = o.fillColor;
      ctx.strokeStyle = 'rgba(10, 12, 16, .75)';
      ctx.lineWidth = 1.1;
      if (plane2d) { ctx.fill(plane2d); ctx.shadowBlur = 0; ctx.stroke(plane2d); }
      else { ctx.beginPath(); ctx.arc(12, 12, 6, 0, Math.PI * 2); ctx.fill(); }
      } finally { ctx.restore(); }
    },
  });
  return PlaneMarker;
}

function ensureMap() {
  if (map || !window.L || !mapEl) return;
  const L = window.L;
  map = L.map(mapEl.querySelector('.live-canvas'), { worldCopyJump: true, zoomControl: true, attributionControl: true }).setView([50, 5], 4);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 12, subdomains: 'abc', attribution: '&copy; OpenStreetMap contributors | Traffic: VATSIM',
  }).addTo(map);
  canvasRenderer = L.canvas({ padding: 0.3, tolerance: 6 });
  routeLayer = L.layerGroup().addTo(map);
  layer = L.layerGroup().addTo(map);
  map.on('click', () => { if (Date.now() - pickedAt > 300) select(null); });   // a tap on empty map closes the panel
  map.on('zoomend', () => { if (data) drawMap(filtered()); });
}

const planeSize = () => { const z = map?.getZoom?.() ?? 4; return z <= 3 ? 11 : z <= 5 ? 15 : z <= 7 ? 19 : 23; };

function drawMap(list) {
  if (!window.L) return;
  ensureMap();
  if (!map) return;
  const L = window.L, Marker = planeClass();
  layer.clearLayers();
  const base = planeSize();
  // the selected aircraft is drawn last, on top of the others
  const sel = selected && list.find(p => keyOf(p) === selected);
  for (const p of [...list.filter(x => x !== sel), ...(sel ? [sel] : [])]) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
    const kind = p === sel ? 'selected' : isMe(p) ? 'me' : isFriend(p) ? 'friend' : 'traffic';
    const size = kind === 'selected' ? base + 9 : kind === 'traffic' ? base : base + 4;
    const opts = { renderer: canvasRenderer, radius: size / 2, hdg: p.hdg || 0, fillColor: COLORS[kind], fillOpacity: 1, stroke: false, glow: kind !== 'traffic' };
    const marker = Marker ? new Marker([p.lat, p.lon], opts) : L.circleMarker([p.lat, p.lon], { ...opts, radius: 3 });
    marker.on('click', () => { pickedAt = Date.now(); select(p, false); });
    layer.addLayer(marker);
  }
  drawRoute(sel);
  // Zoom to the selection when it changes (not on every refresh).
  const key = filter + '|' + query;
  if (key !== lastFit && list.length && list.length < 400 && !sel) {
    lastFit = key;
    const pts = list.filter(p => Number.isFinite(p.lat)).map(p => [p.lat, p.lon]);
    if (pts.length === 1) map.setView(pts[0], 7);
    else if (pts.length > 1) map.fitBounds(pts, { padding: [40, 40], maxZoom: 8 });
  } else if (key !== lastFit) lastFit = key;
  if (sel && follow) centreOn(sel);
}

// great-circle points between two positions, for the route lines
function arc(a, b, n = 48) {
  const rad = Math.PI / 180, [la1, lo1, la2, lo2] = [a[0] * rad, a[1] * rad, b[0] * rad, b[1] * rad];
  const d = 2 * Math.asin(Math.sqrt(Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2));
  if (!(d > 0)) return [a, b];
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n, A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(la1) * Math.cos(lo1) + B * Math.cos(la2) * Math.cos(lo2);
    const y = A * Math.cos(la1) * Math.sin(lo1) + B * Math.cos(la2) * Math.sin(lo2);
    const z = A * Math.sin(la1) + B * Math.sin(la2);
    pts.push([Math.atan2(z, Math.sqrt(x * x + y * y)) / rad, Math.atan2(y, x) / rad]);
  }
  // keep the line continuous across the date line
  for (let i = 1; i < pts.length; i++) {
    while (pts[i][1] - pts[i - 1][1] > 180) pts[i][1] -= 360;
    while (pts[i][1] - pts[i - 1][1] < -180) pts[i][1] += 360;
  }
  return pts;
}
const nm = (a, b) => {
  const rad = Math.PI / 180;
  const h = Math.sin((b[0] - a[0]) * rad / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin((b[1] - a[1]) * rad / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.sqrt(h));
};

function drawRoute(p) {
  if (!routeLayer) return;
  routeLayer.clearLayers();
  if (!p || !window.L) return;
  const L = window.L, pos = [p.lat, p.lon];
  if (p.depPos) routeLayer.addLayer(L.polyline(arc(p.depPos, pos), { color: COLORS.selected, weight: 3, opacity: 0.9, interactive: false }));
  if (p.arrPos) routeLayer.addLayer(L.polyline(arc(pos, p.arrPos), { color: COLORS.selected, weight: 2, opacity: 0.75, dashArray: '6 7', interactive: false }));
  for (const [ap, code] of [[p.depPos, p.dep], [p.arrPos, p.arr]]) {
    if (!ap) continue;
    routeLayer.addLayer(L.circleMarker(ap, { radius: 5, color: '#ffffff', weight: 2, fillColor: COLORS.selected, fillOpacity: 1, interactive: false })
      .bindTooltip(code, { permanent: true, direction: 'top', offset: [0, -6], className: 'apt-tip' }));
  }
}

// Centre the map on an aircraft, nudged right so it is not hidden behind the flight panel.
function centreOn(p, zoom) {
  if (!map || !Number.isFinite(p.lat)) return;
  const el = mapEl?.querySelector('.live-canvas');
  const wide = el && el.clientWidth > 520 && window.innerWidth > 900;
  const shift = wide ? -Math.min(185, (panelEl?.offsetWidth || 340) / 2 + 10) : 0;
  const z = zoom ?? map.getZoom();
  const pt = map.project([p.lat, p.lon], z).add([shift, 0]);
  map.setView(map.unproject(pt, z), z, { animate: true });
}

// ---------------------------------------------------------------- selected flight panel
const dms = (v, pos, neg) => { const a = Math.abs(v), d = Math.floor(a), m = Math.round((a - d) * 60); return `${d}°${String(m === 60 ? 59 : m).padStart(2, '0')}′${v >= 0 ? pos : neg}`; };
const since = iso => { const ms = Date.now() - Date.parse(iso); if (!(ms > 0)) return '--'; const m = Math.floor(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const flLevel = v => { const n = parseInt(String(v || '').replace(/\D/g, ''), 10); if (!n) return '--'; return n >= 1000 ? 'FL' + String(Math.round(n / 100)).padStart(3, '0') : 'FL' + String(n).padStart(3, '0'); };

function select(p, fly = true) {
  selected = p ? keyOf(p) : null;
  follow = false;
  if (data) { drawMap(filtered()); renderPanel(); }
  if (p && fly && map && Number.isFinite(p.lat)) centreOn(p, Math.max(map.getZoom?.() ?? 6, 6));
  else if (p && map) centreOn(p);
  listEl?.querySelectorAll('tr[data-key]').forEach(tr => tr.classList.toggle('sel', tr.dataset.key === selected));
}

function renderPanel() {
  if (!panelEl) return;
  const p = selected && data?.pilots.find(x => keyOf(x) === selected);
  panelEl.hidden = !p;
  if (!p) { panelEl.replaceChildren(); return; }
  const air = airlineOf({ callsign: p.callsign });
  const type = aircraftName(p.aircraft);
  const pos = [p.lat, p.lon];
  const flown = p.depPos ? nm(p.depPos, pos) : null, togo = p.arrPos ? nm(pos, p.arrPos) : null;
  const prog = flown != null && togo != null && flown + togo > 0 ? flown / (flown + togo) : null;
  const eta = togo != null && p.gs > 60 ? new Date(Date.now() + (togo / p.gs) * 3600000).toISOString() : null;
  const stat = (label, value, small) => h('div', null, h('span', null, label), h('b', null, value), small ? h('small', null, small) : null);
  const logo = air ? airlineLogoImg({ callsign: p.callsign }, null, S.settings, h) : null;
  if (logo && !logo.classList.contains('airline')) logo.classList.add('fallback');
  panelEl.replaceChildren(
    h('div', { class: 'fp-head' },
      h('div', { class: 'fp-logo' }, logo || h('span', { class: 'fp-generic', html: PLANE_SVG })),
      h('div', { class: 'fp-id' }, h('b', null, p.callsign), h('span', null, air?.name || (p.rules === 'V' ? 'VFR flight' : 'Private or unknown operator'))),
      h('button', { class: 'fp-x', 'aria-label': 'Close', onclick: () => select(null) }, '✕')),
    h('div', { class: 'fp-route' },
      h('div', { class: 'fp-apt' }, h('b', null, p.dep || '----'), h('small', null, flown != null ? `${num(flown)} nm flown` : 'Departure')),
      h('div', { class: 'fp-track' },
        h('div', { class: 'fp-line' }, h('div', { class: 'fp-fill', style: { width: ((prog ?? 0) * 100).toFixed(1) + '%' } }),
          prog != null && h('span', { class: 'fp-plane', style: { left: (prog * 100).toFixed(1) + '%' }, html: PLANE_SVG })),
        h('small', null, togo != null ? `${num(togo)} nm to go${eta ? '  ·  ETA ' + fmtT(eta) + 'z' : ''}` : 'Route not known')),
      h('div', { class: 'fp-apt right' }, h('b', null, p.arr || '----'), h('small', null, 'Arrival'))),
    h('div', { class: 'fp-type' }, h('span', { class: 'fp-type-ico', html: PLANE_SVG }),
      h('div', null, h('b', null, type || p.aircraft || 'Aircraft type not filed'), h('small', null, [p.aircraft, p.rules === 'V' ? 'VFR' : p.rules === 'I' ? 'IFR' : ''].filter(Boolean).join('  ·  ')))),
    h('div', { class: 'fp-grid' },
      stat('Altitude', fmtAlt(Math.round(p.alt / 10) * 10), p.planAlt ? 'Filed ' + flLevel(p.planAlt) : null),
      stat('Ground speed', num(p.gs) + ' kt'),
      stat('Heading', String(Math.round(p.hdg || 0)).padStart(3, '0') + '°'),
      stat('Squawk', p.squawk || '----'),
      stat('Position', dms(p.lat, 'N', 'S'), dms(p.lon, 'E', 'W')),
      stat('Online', p.logon ? since(p.logon) : '--', p.logon ? 'since ' + fmtT(p.logon) + 'z' : null)),
    h('div', { class: 'fp-pilot' }, h('span', null, 'Pilot'), h('b', null, p.name || '--'), h('small', null, 'VATSIM ' + p.cid)),
    h('div', { class: 'fp-actions' },
      h('button', { class: 'btn small' + (follow ? ' primary' : ''), onclick: () => { follow = !follow; renderPanel(); if (follow) centreOn(p); } }, follow ? 'Following' : 'Follow'),
      h('button', { class: 'btn small', onclick: () => toggleFriend(p) }, isFriend(p) ? '★ Friend' : '☆ Add friend')));
}

// ---------------------------------------------------------------- list
function renderAll() {
  if (!headEl) return;
  const list = filtered();
  const fr = data.pilots.filter(isFriend).length;
  headEl.replaceChildren(
    h('span', null, h('b', null, num(data.pilots.length)), ' pilots online'),
    h('span', { class: 'muted' }, `  ·  ${fr} friend${fr === 1 ? '' : 's'} flying  ·  updated ${fmtT(data.updated || data.fetched)}z`),
    list.length !== data.pilots.length && h('span', { class: 'tag accent', style: { marginLeft: '8px' } }, `${num(list.length)} shown`));
  const rows = list.slice(0, MAX_ROWS).map(p => h('tr', { class: (isMe(p) ? 'next' : '') + (keyOf(p) === selected ? ' sel' : ''), 'data-key': keyOf(p), onclick: () => select(p) },
    h('td', null, h('b', null, p.callsign), isMe(p) ? h('span', { class: 'tag warn', style: { marginLeft: '6px' } }, 'You') : null),
    h('td', null, p.aircraft || ''),
    h('td', { class: 'mono' }, `${p.dep || '----'} → ${p.arr || '----'}`),
    h('td', { class: 'num' }, fmtAlt(p.alt)),
    h('td', { class: 'num' }, num(p.gs)),
    h('td', { style: { width: '44px' } }, h('button', {
      class: 'pin' + (isFriend(p) ? ' on' : ''), 'aria-label': isFriend(p) ? 'Remove friend' : 'Add friend',
      style: { background: 'none', border: 0, cursor: 'pointer', fontSize: '18px', color: isFriend(p) ? 'var(--accent)' : 'var(--muted)' },
      onclick: e => { e.stopPropagation(); toggleFriend(p); },
    }, isFriend(p) ? '★' : '☆'))));
  listEl.replaceChildren(list.length
    ? h('table', { class: 'tbl' }, h('thead', null, h('tr', null, h('th', null, 'Callsign'), h('th', null, 'Aircraft'), h('th', null, 'Route'), h('th', { class: 'num' }, 'Altitude'), h('th', { class: 'num' }, 'GS'), h('th', null, ''))), h('tbody', null, rows),
      list.length > MAX_ROWS && h('caption', { style: { captionSide: 'bottom', padding: '8px', color: 'var(--muted)' } }, `Showing the first ${MAX_ROWS}. Search to narrow the list.`))
    : h('div', { class: 'empty' }, filter === 'friends' ? 'None of your friends are flying on VATSIM right now. Tap the star next to a pilot to add them.' : filter === 'airports' ? 'No VATSIM traffic to or from the airports of your flight.' : 'No pilots match.'));
  drawMap(list);
  renderPanel();
}

export default {
  flush: true,
  deps: ['settings', 'flight'],
  mount(root) {
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Callsign, airport, aircraft or pilot', value: query, style: { maxWidth: '300px' } });
    let debounce = null;
    search.addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(() => { query = search.value; if (data) renderAll(); }, 200); });
    const seg = h('div', { class: 'seg' });
    const drawSeg = () => seg.replaceChildren(...[['all', 'Everyone'], ['airports', 'My airports'], ['friends', 'Friends']].map(([v, label]) =>
      h('button', { class: filter === v ? 'on' : '', onclick: () => { filter = v; drawSeg(); if (data) renderAll(); } }, label)));
    drawSeg();
    headEl = h('div', { class: 'row', style: { fontSize: '14px' } }, h('span', { class: 'muted' }, 'Loading VATSIM traffic…'));
    listEl = h('div', { class: 'live-list' });
    panelEl = h('aside', { class: 'flight-panel', hidden: true, 'aria-label': 'Selected flight' });
    mapEl = h('div', { class: 'live-map' }, h('div', { class: 'live-canvas' }), panelEl,
      !window.L && h('div', { class: 'empty' }, 'The map is not available on this device. The list shows everyone online.'));
    root.append(h('div', { class: 'vlive' },
      h('div', { class: 'live-top' }, h('h2', null, 'Live traffic'), routeTabs('live'), h('span', { class: 'tag' }, 'VATSIM network'), seg, search, h('div', { class: 'spacer' }), headEl),
      h('div', { class: 'live-body' }, mapEl, listEl)));
    map = null; lastFit = '';
    if (data) renderAll();
    load(false);
    timer = setInterval(() => { if (!document.hidden) load(true); }, REFRESH_MS);
  },
  update() { if (data) renderAll(); },
  unmount() {
    clearInterval(timer);
    if (map) { map.remove(); map = null; }
    headEl = listEl = mapEl = panelEl = routeLayer = null;
  },
};
