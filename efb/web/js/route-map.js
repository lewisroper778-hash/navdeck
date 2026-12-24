// The route display at the top of the Flight page: the planned route from the NavLog, the track actually flown,
// the waypoints, both airports and the aircraft at its live position and heading. Drawn north-up in plain SVG
// (no map tiles, so it works offline), like a navigation display in plan mode, with range rings round the aircraft.
// Without coordinates (a flight started without SimBrief) it falls back to an arc from departure to arrival.
import { h } from './core.js';

const PLANE = 'M11 0L3.6-1.6-.6-9.6H-2.8L-.6-1.6-6.2-1.1-8.4-4H-10L-9 0-10 4H-8.4L-6.2 1.1-.6 1.6-2.8 9.6H-.6L3.6 1.6Z';
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ok = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

function nm(a, b) {
  const r = Math.PI / 180;
  const x = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.sqrt(x));
}

// The aircraft: live from the simulator when it has a position, otherwise the last point of the track flown.
export function aircraftAt(f, sim) {
  if (sim?.connected && sim.hasPosition && Number.isFinite(sim.lat) && Number.isFinite(sim.lon) && !(sim.lat === 0 && sim.lon === 0)) return { pos: [sim.lat, sim.lon], hdg: sim.hdg ?? null, live: true };
  const track = (f.track || []).filter(ok);
  if (track.length && f.times?.off && !f.times?.in) {
    const a = track[track.length - 2], b = track[track.length - 1];
    const hdg = a ? (Math.atan2((b[1] - a[1]) * Math.cos(b[0] * Math.PI / 180), b[0] - a[0]) * 180 / Math.PI + 360) % 360 : null;
    return { pos: b, hdg, live: false };
  }
  return null;
}

// Returns the element and a function that moves the aircraft when the simulator reports a new position.
export function routeMap(f, sim, progress = 0, size = {}) {
  const W = size.w || 640, H = size.h || 230;
  const nav = (f.navlog || []).filter(x => ok([x.lat, x.lon]));
  const track = (f.track || []).filter(ok);
  const dep = ok(f.depPos) ? f.depPos : null;
  const arrFix = [...nav].reverse().find(x => x.type === 'apt' && x.ident === f.arr);
  const arr = ok(f.arrPos) ? f.arrPos : arrFix ? [arrFix.lat, arrFix.lon] : null;
  const plane = aircraftAt(f, sim);
  const box = h('div', { class: 'hero-map', 'aria-hidden': 'true' });
  if (nav.length < 2) { box.innerHTML = arcSvg(progress); return { el: box, move: () => {} }; }

  // fit the route, the track and the aircraft into the box (equirectangular, scaled by the cosine of the latitude)
  const route = [dep, ...nav.map(x => [x.lat, x.lon]), arr].filter(Boolean);
  const pts = [...route, ...track, ...(plane ? [plane.pos] : [])];
  const ref = pts[0][1];
  const lon = l => { let v = l; while (v - ref > 180) v -= 360; while (v - ref < -180) v += 360; return v; };
  const lats = pts.map(p => p[0]), lons = pts.map(p => lon(p[1]));
  const [minLa, maxLa, minLo, maxLo] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const k = Math.cos(((minLa + maxLa) / 2) * Math.PI / 180) || 1;
  const padX = 34, padY = 30;
  const scale = Math.min((W - 2 * padX) / Math.max((maxLo - minLo) * k, 0.3), (H - 2 * padY) / Math.max(maxLa - minLa, 0.3));
  const cx = (minLo + maxLo) / 2, cy = (minLa + maxLa) / 2;
  const P = p => [W / 2 + (lon(p[1]) - cx) * k * scale, H / 2 - (p[0] - cy) * scale];
  const path = list => list.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const pxPerNm = scale / 60;

  // range rings round the aircraft (or the middle of the route before departure), at a round distance
  const ringStep = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find(d => d * pxPerNm >= 34) || 1000;
  const rings = c => [1, 2, 3].map(i => `<circle class="rm-ring" cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="${(ringStep * i * pxPerNm).toFixed(1)}"/>`).join('')
    + `<text class="rm-ring-l" x="${(c[0] + ringStep * 2 * pxPerNm * 0.707 + 4).toFixed(1)}" y="${(c[1] - ringStep * 2 * pxPerNm * 0.707 - 4).toFixed(1)}">${ringStep * 2} nm</text>`;

  // a faint graticule every 1, 2, 5 or 10 degrees
  const step = [1, 2, 5, 10, 20].find(s => (maxLa - minLa + maxLo - minLo) / s < 8) || 30;
  let grat = '';
  for (let la = Math.ceil((cy - H / 2 / scale) / step) * step; la <= cy + H / 2 / scale; la += step) { const y = H / 2 - (la - cy) * scale; grat += `<line x1="0" x2="${W}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`; }
  for (let lo = Math.ceil((cx - W / 2 / scale / k) / step) * step; lo <= cx + W / 2 / scale / k; lo += step) { const x = W / 2 + (lo - cx) * k * scale; grat += `<line y1="0" y2="${H}" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}"/>`; }

  const planPts = route.map(P);
  const nextIdx = nav.findIndex(x => !x.ata);
  // label a few waypoints so it does not get crowded; the next one is always labelled
  const every = Math.max(1, Math.ceil(nav.length / 9));
  const wpts = nav.map((x, i) => {
    if (x.type === 'apt') return '';
    const [px, py] = P([x.lat, x.lon]);
    const cls = x.ata ? 'passed' : i === nextIdx ? 'next' : '';
    const s = i === nextIdx ? 4.6 : 3.4;
    const label = (i === nextIdx || (i % every === 0 && x.type === 'wpt' && !x.ata)) ? `<text class="rm-wpt-l ${cls}" x="${(px + 7).toFixed(1)}" y="${(py - 6).toFixed(1)}">${esc(x.ident)}</text>` : '';
    return `<path class="rm-wpt ${cls}" d="M${px.toFixed(1)} ${(py - s).toFixed(1)}L${(px + s).toFixed(1)} ${py.toFixed(1)}L${px.toFixed(1)} ${(py + s).toFixed(1)}L${(px - s).toFixed(1)} ${py.toFixed(1)}Z"/>${label}`;
  }).join('');
  const apt = (p, code, anchor) => {
    if (!p) return '';
    const [x, y] = P(p);
    const right = anchor === 'end';
    return `<circle class="rm-apt" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5.5"/><text class="rm-apt-l" x="${(x + (right ? -10 : 10)).toFixed(1)}" y="${(y + 17).toFixed(1)}" text-anchor="${right ? 'end' : 'start'}">${esc(code)}</text>`;
  };
  const depLeft = dep && arr ? P(dep)[0] <= P(arr)[0] : true;
  const flown = track.map(P);
  const planeAt = plane ? P(plane.pos) : null;
  const centre = planeAt || P([cy, cx]);

  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
    <defs><clipPath id="rm-clip"><rect width="${W}" height="${H}" rx="14"/></clipPath>
      <radialGradient id="rm-fade" cx="50%" cy="50%" r="60%"><stop offset="55%" stop-color="#fff"/><stop offset="100%" stop-color="#fff" stop-opacity="0"/></radialGradient>
      <mask id="rm-mask"><rect width="${W}" height="${H}" fill="url(#rm-fade)"/></mask></defs>
    <g clip-path="url(#rm-clip)">
      <g class="rm-grat" mask="url(#rm-mask)">${grat}</g>
      <g class="rm-rings" mask="url(#rm-mask)">${rings(centre)}</g>
      <path class="rm-plan" d="${path(planPts)}"/>
      <path class="rm-flown" d="${flown.length ? path(planeAt ? [...flown, planeAt] : flown) : ''}"/>
      ${wpts}
      ${apt(dep, f.dep, depLeft ? 'start' : 'end')}${apt(arr, f.arr, depLeft ? 'end' : 'start')}
      <g class="rm-plane"${plane ? '' : ' style="display:none"'} transform="translate(${(planeAt || [0, 0])[0].toFixed(1)} ${(planeAt || [0, 0])[1].toFixed(1)}) rotate(${((plane?.hdg ?? 90) - 90).toFixed(1)})"><circle r="13"/><path d="${PLANE}"/></g>
    </g></svg>`;

  const svg = box.querySelector('svg');
  const planeEl = svg.querySelector('.rm-plane'), flownEl = svg.querySelector('.rm-flown'), ringsEl = svg.querySelector('.rm-rings');
  // the simulator moves the aircraft several times a second: only the aircraft, the end of the track and the rings follow
  const move = s => {
    const now = aircraftAt(f, s);
    if (!now) return;
    const [x, y] = P(now.pos);
    if (x < -40 || x > W + 40 || y < -40 || y > H + 40) return;     // far outside the route (another flight loaded in the sim)
    planeEl.style.display = '';
    planeEl.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${((now.hdg ?? 90) - 90).toFixed(1)})`);
    if (flown.length) flownEl.setAttribute('d', path([...flown, [x, y]]));
    ringsEl.innerHTML = rings([x, y]);
  };
  return { el: box, move, distanceNm: route.length > 1 ? route.reduce((a, p, i) => (i ? a + nm(route[i - 1], p) : 0), 0) : null };
}

// Before there are coordinates: an arc from departure to arrival with the aircraft along it.
function arcSvg(p) {
  const q = (a, b, c) => (1 - p) ** 2 * a + 2 * (1 - p) * p * b + p ** 2 * c;
  const x = q(40, 320, 600), y = q(170, 40, 170);
  const dx = 2 * (1 - p) * 280 + 2 * p * 280, dy = 2 * (1 - p) * -130 + 2 * p * 130;
  const ang = Math.atan2(dy, dx) * 180 / Math.PI;
  return `<svg viewBox="0 0 640 230" preserveAspectRatio="xMidYMid meet">
    <path class="rm-arc-base" d="M40 170 Q320 40 600 170"/>
    <path class="rm-arc-done" d="M40 170 Q320 40 600 170" pathLength="100" stroke-dasharray="${(p * 100).toFixed(1)} 200"/>
    <circle class="rm-apt" cx="40" cy="170" r="5.5"/><circle class="rm-apt" cx="600" cy="170" r="5.5"/>
    <g class="rm-plane" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${ang.toFixed(1)})"><circle r="13"/><path d="${PLANE}"/></g></svg>`;
}

