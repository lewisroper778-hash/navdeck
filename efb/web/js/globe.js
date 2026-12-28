// The globe behind the dashboard: the Earth seen from space, turned so the flight sits on its face, with the route
// (flown part solid, the rest dashed), the waypoints, the aircraft and the other NAVDECK pilots flying now.
// Drawn in SVG from bundled coastlines (Natural Earth, 1:50m), so it works offline.
import { geoOrthographic, geoPath, geoGraticule10, geoDistance, feature } from './lib/geo.js';
import { aircraftAt } from './route-map.js';

let land = null, landReady = null;
// the sphere, grid and coastlines only change when the view changes: drawn once and kept (saves work on every update)
const still = { key: '', svg: '' };
export function loadLand() {
  if (!landReady) landReady = fetch('data/land-50m.json').then(r => r.json()).then(t => { land = feature(t, t.objects.land); return land; }).catch(() => null);
  return landReady;
}

const PLANE = 'M0-11 2.6-2.8 11 1.6v2.6L2.6 1.8 1.8 8l3.6 2.6v1.8L0 11.2-5.4 12.4v-1.8L-1.8 8-2.6 1.8-11 4.2V1.6l8.4-4.4z';
const OTHER = 'M0-8 2-2 8 1v2L2 1l-.7 5 2.7 2v1.4L0 8.5-4 9.4V8l2.7-2L-2 1l-6 2V1l6-3z';
const ok = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function stillLayers(path, key) {
  if (still.key !== key) {
    still.key = key;
    still.svg = `<path d="${path({ type: 'Sphere' })}" class="gl-sphere"/><path d="${path(geoGraticule10())}" class="gl-grat"/>${land ? `<path d="${path(land)}" class="gl-land"/>` : ''}`;
  }
  return still.svg;
}

// [lon, lat] points of the planned route: departure, the fixes, arrival.
export function routeLonLat(f) {
  const pts = [];
  if (ok(f?.depPos)) pts.push([f.depPos[1], f.depPos[0]]);
  for (const x of f?.navlog || []) if (Number.isFinite(x.lat) && Number.isFinite(x.lon)) pts.push([x.lon, x.lat]);
  if (ok(f?.arrPos) && !(pts.length && pts[pts.length - 1][0] === f.arrPos[1] && pts[pts.length - 1][1] === f.arrPos[0])) pts.push([f.arrPos[1], f.arrPos[0]]);
  return pts;
}

// w, h: the size of the area; the globe is centred a little right of and below the route's middle, like a view from orbit.
export function globeSvg(f, sim, others = [], { w = 1200, h = 520, home = [-1, 50], maxR = 9, lift: liftDeg = 33.4, cxk = 0.72 } = {}) {
  const route = routeLonLat(f);
  const me = aircraftAt(f, sim);
  const mid = route.length ? route[Math.floor(route.length / 2)] : me ? [me.pos[1], me.pos[0]] : home;
  const span = route.length > 1 ? Math.max(...route.map(p => geoDistance(p, mid))) : 0.12;   // radians from the middle to the farthest point
  const r = Math.max(h * 1.05, Math.min(h * maxR, (h * 0.3) / Math.max(0.01, Math.sin(Math.min(span, 1.2)))));
  const lift = liftDeg * Math.PI / 180;
  const cx = w * cxk, cy = h * 0.52 + r * Math.sin(lift);
  // turn the globe so the route's middle is at the point of the sphere drawn at (cx, cy - r*0.55)
  const rot = [-mid[0], -(mid[1] - lift * 180 / Math.PI)];
  const proj = geoOrthographic().rotate(rot).scale(r).translate([cx, cy]).clipAngle(90).precision(0.4);
  const path = geoPath(proj);
  const P = p => { const v = proj(p); return v && Number.isFinite(v[0]) ? v : null; };
  const fixes = (f?.navlog || []).filter(x => Number.isFinite(x.lat));
  const flownTo = me ? [me.pos[1], me.pos[0]] : null;
  // split the route where the aircraft is: the nearest leg so far
  let split = 0;
  if (flownTo && route.length > 1) {
    let best = Infinity;
    route.forEach((p, i) => { const d = geoDistance(p, flownTo); if (d < best) { best = d; split = i; } });
  } else if (f?.times?.on) split = route.length - 1;
  const flown = flownTo ? [...route.slice(0, split + 1), flownTo] : route.slice(0, split + 1);
  const ahead = flownTo ? [flownTo, ...route.slice(split + 1)] : route.slice(split);
  const line = pts => (pts.length > 1 ? path({ type: 'LineString', coordinates: pts }) || '' : '');
  const placed = [route[0], route[route.length - 1]].filter(Boolean).map(P).filter(Boolean);
  const labels = fixes.filter(x => x.type !== 'toc' && x.type !== 'tod' && x.type !== 'apt').map(x => {
    const v = P([x.lon, x.lat]);
    if (!v || placed.some(q => Math.hypot(q[0] - v[0], q[1] - v[1]) < 34)) return '';
    placed.push(v);
    return v ? `<circle cx="${v[0].toFixed(1)}" cy="${v[1].toFixed(1)}" r="2.4" class="gl-fix"/><text x="${(v[0] + 7).toFixed(1)}" y="${(v[1] + 4).toFixed(1)}" class="gl-lbl">${esc(x.ident)}</text>` : '';
  }).join('');
  const ends = [[f?.dep, route[0]], [f?.diversion?.to || f?.arr, route[route.length - 1]]].map(([code, p]) => {
    const v = p && P(p);
    return v && code ? `<circle cx="${v[0].toFixed(1)}" cy="${v[1].toFixed(1)}" r="3.4" class="gl-apt"/><text x="${(v[0] + 8).toFixed(1)}" y="${(v[1] + 4).toFixed(1)}" class="gl-lbl apt">${esc(code)}</text>` : '';
  }).join('');
  const others_ = others.map(p => {
    const v = P([p.lon, p.lat]);
    return v ? `<g class="gl-other" transform="translate(${v[0].toFixed(1)} ${v[1].toFixed(1)}) rotate(${Math.round(p.hdg || 0)})"><path d="${OTHER}"/></g><text x="${(v[0] + 11).toFixed(1)}" y="${(v[1] + 4).toFixed(1)}" class="gl-olbl">${esc(p.callsign || p.flightNo || p.name || '')}</text>` : '';
  }).join('');
  const mePos = me && P([me.pos[1], me.pos[0]]);
  const plane = mePos ? `<circle cx="${mePos[0].toFixed(1)}" cy="${mePos[1].toFixed(1)}" r="15" class="gl-halo"/><g class="gl-me" transform="translate(${mePos[0].toFixed(1)} ${mePos[1].toFixed(1)}) rotate(${Math.round(me.hdg || 0)})"><path d="${PLANE}"/></g>` : '';
  return `<svg class="globe" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><radialGradient id="gl-sea" cx="60%" cy="65%" r="70%"><stop offset="0" stop-color="var(--gl-sea1)"/><stop offset="1" stop-color="var(--gl-sea2)"/></radialGradient>
  <radialGradient id="gl-halo" cx="${cx}" cy="${cy}" r="${r + 40}" gradientUnits="userSpaceOnUse"><stop offset=".92" stop-color="var(--accent)" stop-opacity="0"/><stop offset=".945" stop-color="var(--accent)" stop-opacity=".16"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></radialGradient></defs>
  <circle cx="${cx}" cy="${cy}" r="${r + 40}" fill="url(#gl-halo)"/>
  ${stillLayers(path, [rot, r, cx, cy, w, h, !!land].join(','))}
  <path d="${line(ahead)}" class="gl-ahead"/><path d="${line(flown)}" class="gl-flown"/>
  ${labels}${ends}${others_}${plane}
</svg>`;
}
