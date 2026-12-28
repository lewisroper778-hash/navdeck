// Live Map: your aircraft moving over a dark map with the route, the waypoints and the other NAVDECK pilots flying
// now, plus VATSIM traffic if you want it. A card on the left has the numbers that matter in each phase.
// Map tiles come from CARTO (dark or light) or Esri (satellite); without internet the bundled coastlines still show.
import { S, h, api, num, fmtT, fmtDur, fmtW, fmtAlt, setS } from '../core.js';
import { aircraftAt } from '../route-map.js';
import { phaseLabel } from '../phase.js';
import { navTimes } from './navlog.js';
import { toGo } from './dash.js';
import { trafficNow, trafficCount } from '../traffic.js';
import { loadLand } from '../globe.js';

// Esri's base maps: free to use with attribution and no account key (CARTO now asks for one)
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
const STYLES = {
  dark: [ESRI + 'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', 'Esri, HERE, Garmin, © OpenStreetMap contributors', ESRI + 'Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}'],
  light: [ESRI + 'Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', 'Esri, HERE, Garmin, © OpenStreetMap contributors', ESRI + 'Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}'],
  satellite: [ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', 'Imagery © Esri, Maxar, Earthstar Geographics'],
};
const PLANE = 'M12 2l1.7 7.3L22 13v1.8l-8.3-1.9-.6 5.2 2.6 1.9V21L12 20.2 8.3 21v-1l2.6-1.9-.6-5.2L2 14.8V13l8.3-3.7z';
let map = null, tiles = null, landLayer = null, routeLayer = null, meMarker = null, mineLayer = null, vatsimLayer = null, card = null, ctrls = null;
let follow = true, vatsimOn = false, vatsimTimer = null, mounted = false, fitted = '';
const opt = () => ({ style: S.settings.mapStyle || 'dark', pilots: S.settings.mapPilots !== false });
const z = iso => (iso ? fmtT(iso) + 'Z' : '--');
const ll = p => [p[0], p[1]];

function planeIcon(hdg, cls, label) {
  return L.divIcon({ className: 'lm-plane ' + cls, iconSize: [30, 30], iconAnchor: [15, 15],
    html: `<svg viewBox="0 0 24 24" style="transform:rotate(${Math.round(hdg || 0)}deg)"><path d="${PLANE}"/></svg>${label ? `<b>${label}</b>` : ''}` });
}

function setTiles() {
  const [url, attr, labels] = STYLES[opt().style] || STYLES.dark;
  if (tiles) tiles.remove();
  tiles = L.layerGroup([L.tileLayer(url, { attribution: attr, maxZoom: 16 }), labels && L.tileLayer(labels, { maxZoom: 16, pane: 'overlayPane', opacity: .8 })].filter(Boolean)).addTo(map);
  map.getContainer().dataset.style = opt().style;
}

function drawRoute() {
  const f = S.flight;
  routeLayer.clearLayers();
  const pts = [f.depPos, ...(f.navlog || []).map(x => [x.lat, x.lon]), f.arrPos].filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (pts.length < 2) return pts;
  const flown = (f.track || []).filter(p => Number.isFinite(p[0]));
  L.polyline(pts.map(ll), { color: '#ffb547', weight: 2, opacity: .7, dashArray: '5 7', interactive: false }).addTo(routeLayer);
  if (flown.length > 1) L.polyline(flown.map(ll), { color: '#ffb547', weight: 3, opacity: 1, interactive: false }).addTo(routeLayer);
  for (const x of f.navlog || []) {
    if (!Number.isFinite(x.lat) || x.type === 'apt') continue;
    L.circleMarker([x.lat, x.lon], { radius: 3, color: x.ata ? '#ffb547' : '#d9e0e7', weight: 1.5, fillColor: '#0b0f13', fillOpacity: 1 })
      .bindTooltip(x.ident, { permanent: true, direction: 'right', className: 'lm-fix', offset: [6, 0] }).addTo(routeLayer);
  }
  for (const [code, p] of [[f.dep, f.depPos], [f.diversion?.to || f.arr, f.arrPos]]) {
    if (code && Array.isArray(p)) L.circleMarker(ll(p), { radius: 5, color: '#fff', weight: 2, fillColor: '#0b0f13', fillOpacity: 1 })
      .bindTooltip(code, { permanent: true, direction: 'right', className: 'lm-apt', offset: [8, 0] }).addTo(routeLayer);
  }
  return pts;
}

function drawMe() {
  const me = aircraftAt(S.flight, S.sim);
  if (!me) { if (meMarker) { meMarker.remove(); meMarker = null; } return null; }
  if (!meMarker) meMarker = L.marker(ll(me.pos), { icon: planeIcon(me.hdg, 'me'), zIndexOffset: 1000, interactive: false }).addTo(map);
  else { meMarker.setLatLng(ll(me.pos)); meMarker.setIcon(planeIcon(me.hdg, 'me')); }
  if (follow) map.panTo(ll(me.pos), { animate: true, duration: 0.8 });
  return me;
}

function drawPilots() {
  mineLayer.clearLayers();
  if (!opt().pilots) return;
  for (const p of trafficNow()) {
    L.marker([p.lat, p.lon], { icon: planeIcon(p.hdg, 'other', p.callsign || ''), zIndexOffset: 500 })
      .bindPopup(`<b>${p.callsign || 'NAVDECK'}</b> ${p.name ? '· ' + p.name : ''}<br>${p.dep || '----'} → ${p.arr || '----'}, ${p.aircraft || ''}<br>${num(p.altFt)} ft, ${num(p.gsKt)} kt`).addTo(mineLayer);
  }
}

async function loadVatsim() {
  if (!vatsimOn || !mounted) return;
  try {
    const d = await api('/api/vatsim');
    vatsimLayer.clearLayers();
    for (const p of (d.pilots || []).slice(0, 1500)) {
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
      L.circleMarker([p.lat, p.lon], { radius: 2.5, stroke: false, fillColor: '#7fb2ff', fillOpacity: .85 }).bindTooltip(p.callsign, { direction: 'top' }).addTo(vatsimLayer);
    }
  } catch { /* VATSIM not reachable: the layer stays as it was */ }
}

function cell(k, v, u) { return h('div', null, h('span', null, k), h('b', null, v ?? '--', u && h('small', null, ' ' + u))); }

function renderCard() {
  const f = S.flight, s = S.sim;
  if (!card) return;
  if (!f.dep) { card.replaceChildren(h('b', { class: 'lm-cs' }, 'No flight loaded'), h('p', { class: 'muted' }, 'Import a SimBrief plan and your route appears on the map.')); return; }
  const live = s.connected && s.hasPosition;
  const times = navTimes(f), dest = times[times.length - 1];
  const next = (f.navlog || []).find(x => !x.ata);
  const tod = (f.navlog || []).findIndex(x => x.type === 'tod' && !x.ata);
  const togo = live && !s.onGround ? toGo(f, s) : null;
  let todNm = null;
  if (tod >= 0 && next && live) { const i = f.navlog.indexOf(next); todNm = (s.nextDistNm ?? 0) + f.navlog.slice(i + 1, tod + 1).reduce((a, x) => a + (x.distNm || 0), 0); }
  const vs = Math.round((s.vsFpm || 0) / 50) * 50;
  card.replaceChildren(
    h('div', { class: 'lm-top' }, h('b', { class: 'lm-cs' }, f.callsign || f.flightNo || 'Flight'), h('span', { class: 'tag warn' }, phaseLabel(f))),
    h('div', { class: 'lm-route' }, h('b', null, f.dep), h('span', { class: 'lm-line' }, '✈'), h('b', null, f.diversion?.to || f.arr)),
    h('div', { class: 'lm-times' }, h('small', null, z(f.times.off || f.times.out || f.times.std)), h('small', null, z(dest?.est || f.times.sta))),
    h('div', { class: 'lm-grid' },
      cell('Altitude', live ? (s.altFt > 17500 && !s.onGround ? 'FL' + String(Math.round(s.altFt / 100)).padStart(3, '0') : fmtAlt(Math.round(s.altFt / 10) * 10)) : '--'),
      cell('Vertical speed', live ? (vs > 0 ? '+' : vs < 0 ? '−' : '') + num(Math.abs(vs)) : '--', 'fpm'),
      cell('Ground speed', live ? num(s.gsKt) : '--', 'kt'),
      cell('Indicated', live && s.iasKt != null ? num(s.iasKt) : '--', live && s.mach ? `kt, M${(s.mach).toFixed(2).slice(1)}` : 'kt')),
    h('div', { class: 'lm-grid' },
      cell('To go', togo != null ? num(togo) : '--', 'NM'),
      cell('Time left', dest?.est ? fmtDur(Math.max(0, Date.parse(dest.est) - Date.now())) : '--'),
      cell(next ? 'Next, ' + next.ident : 'Next fix', next && s.nextDistNm != null ? num(s.nextDistNm) : '--', 'NM'),
      cell('Top of descent', todNm != null ? num(todNm) : '--', 'NM')),
    h('div', { class: 'lm-grid' },
      cell('Wind', live && s.windKt != null ? `${String(Math.round(s.windDir || 0)).padStart(3, '0')}°/${num(s.windKt)}` : '--', 'kt'),
      cell('Heading', live && s.hdg != null ? String(Math.round(s.hdg)).padStart(3, '0') + '°' : '--'),
      cell('Fuel', live ? fmtW(s.fobKg) : '--'),
      cell('On arrival, plan', fmtW(f.fuel.planLanding))));
}

function renderCtrls() {
  const o = opt();
  const btn = (label, on, icon, click) => h('button', { class: 'lm-btn' + (on ? ' on' : ''), onclick: click, html: `<svg viewBox="0 0 24 24"><path d="${icon}"/></svg><span>${label}</span>` });
  ctrls.replaceChildren(
    btn('Follow', follow, 'M12 3v3M12 18v3M3 12h3M18 12h3M12 8a4 4 0 100 8 4 4 0 000-8z', () => { follow = !follow; renderCtrls(); if (follow) drawMe(); }),
    btn(`NAVDECK ${trafficCount() ? '(' + trafficCount() + ')' : ''}`, o.pilots, 'M16 11a3 3 0 100-6 3 3 0 000 6zM8 11a3 3 0 100-6 3 3 0 000 6zM2 20c0-3 3-5 6-5s6 2 6 5M14 15c3 0 8 1 8 5', () => { setS(['mapPilots'], !o.pilots); S.settings.mapPilots = !o.pilots; drawPilots(); renderCtrls(); }),
    btn('VATSIM', vatsimOn, 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', () => { vatsimOn = !vatsimOn; if (vatsimOn) loadVatsim(); else vatsimLayer.clearLayers(); renderCtrls(); }),
    btn('Map style', false, 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5', () => { const k = Object.keys(STYLES), next = k[(k.indexOf(o.style) + 1) % k.length]; setS(['mapStyle'], next); S.settings.mapStyle = next; setTiles(); }));
}

function mount(el) {
  mounted = true;
  el.replaceChildren();
  const mapEl = h('div', { class: 'lm-map' });
  card = h('div', { class: 'lm-card' });
  ctrls = h('div', { class: 'lm-ctrls' });
  el.append(h('div', { class: 'lm' }, mapEl, card, ctrls));
  if (!window.L) { mapEl.append(h('p', { class: 'empty', style: { padding: '40px' } }, 'The map could not be loaded.')); renderCard(); return; }
  map = L.map(mapEl, { zoomControl: false, worldCopyJump: true, attributionControl: true, preferCanvas: true }).setView([50, 2], 5);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.control.scale({ position: 'bottomleft', imperial: false, metric: false, maxWidth: 120 }).addTo(map);
  map.on('dragstart', () => { if (follow) { follow = false; renderCtrls(); } });
  loadLand().then(land => { if (land && mounted && map) landLayer = L.geoJSON(land, { style: { color: '#3a4855', weight: .8, fillColor: '#1c252e', fillOpacity: 1 }, interactive: false }).addTo(map).bringToBack(); });
  setTiles();
  routeLayer = L.layerGroup().addTo(map); mineLayer = L.layerGroup().addTo(map); vatsimLayer = L.layerGroup().addTo(map);
  const pts = drawRoute();
  const me = drawMe();
  const key = S.flight.id;
  if (!me && pts.length > 1 && fitted !== key) { map.fitBounds(L.latLngBounds(pts.map(ll)), { padding: [60, 60] }); fitted = key; }
  else if (me) map.setView(ll(me.pos), 7);
  drawPilots(); renderCard(); renderCtrls();
  clearInterval(vatsimTimer);
  vatsimTimer = setInterval(() => { if (!mounted) return clearInterval(vatsimTimer); loadVatsim(); drawPilots(); }, 30000);
}

export default {
  flush: true,
  deps: ['flight', 'settings'],
  mount,
  update(doc) { if (!map) return; if (doc === 'flight') drawRoute(); renderCard(); renderCtrls(); },
  unmount() { mounted = false; clearInterval(vatsimTimer); if (map) map.remove(); map = tiles = landLayer = routeLayer = meMarker = mineLayer = vatsimLayer = null; },
  live() { if (map) { drawMe(); renderCard(); } },
  tick() { if (map && opt().pilots && Date.now() % 5000 < 1000) drawPilots(); },
  traffic() { if (map) { drawPilots(); renderCtrls(); } },
};
