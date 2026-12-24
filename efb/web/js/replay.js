// Flight replay on the landing debrief: the track flown, drawn on the planned route, played back like a moving map.
// The aircraft flies the recorded track (a point about every minute or 10 nm) with the line drawing in behind it;
// play, pause, scrub and speed it up. Time is worked out between take-off and landing; altitude is from the track.
import { h, fmtT, num } from './core.js';

const PLANE = 'M11 0L3.6-1.6-.6-9.6H-2.8L-.6-1.6-6.2-1.1-8.4-4H-10L-9 0-10 4H-8.4L-6.2 1.1-.6 1.6-2.8 9.6H-.6L3.6 1.6Z';
const ok = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const nm = (a, b) => {
  const r = Math.PI / 180;
  const x = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.sqrt(x));
};

let stopPlaying = null;
export function stopReplay() { stopPlaying?.(); stopPlaying = null; }

export function replayCard(f) {
  stopReplay();
  const track = (f.track || []).filter(ok);
  if (track.length < 3) return null;
  const W = 900, H = 380, pad = 36;
  const nav = (f.navlog || []).filter(x => ok([x.lat, x.lon]));
  const route = [ok(f.depPos) ? f.depPos : null, ...nav.map(x => [x.lat, x.lon]), ok(f.arrPos) ? f.arrPos : null].filter(Boolean);
  const pts = [...route, ...track];
  const ref = pts[0][1];
  const lon = l => { let v = l; while (v - ref > 180) v -= 360; while (v - ref < -180) v += 360; return v; };
  const lats = pts.map(p => p[0]), lons = pts.map(p => lon(p[1]));
  const [minLa, maxLa, minLo, maxLo] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const k = Math.cos(((minLa + maxLa) / 2) * Math.PI / 180) || 1;
  const scale = Math.min((W - 2 * pad) / Math.max((maxLo - minLo) * k, 0.3), (H - 2 * pad) / Math.max(maxLa - minLa, 0.3));
  const cx = (minLo + maxLo) / 2, cy = (minLa + maxLa) / 2;
  const P = p => [W / 2 + (lon(p[1]) - cx) * k * scale, H / 2 - (p[0] - cy) * scale];
  const path = list => list.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const xy = track.map(P);
  // distance along the track, for an even speed and the distance readout
  const dist = [0];
  for (let i = 1; i < track.length; i++) dist.push(dist[i - 1] + nm(track[i - 1], track[i]));
  const total = dist[dist.length - 1] || 1;
  const t0 = Date.parse(f.times?.off || '') || null, t1 = Date.parse(f.times?.on || '') || null;
  const topAlt = Math.max(1000, ...track.map(p => p[2] || 0));

  const svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
    <path class="rm-plan" d="${path(route.map(P))}"/>
    <path class="rp-ghost" d="${path(xy)}"/>
    <path class="rm-flown rp-trail" d=""/>
    ${route.length ? `<circle class="rm-apt" cx="${P(route[0])[0].toFixed(1)}" cy="${P(route[0])[1].toFixed(1)}" r="6"/><text class="rm-apt-l" x="${(P(route[0])[0] + 10).toFixed(1)}" y="${(P(route[0])[1] + 18).toFixed(1)}">${f.dep}</text>
      <circle class="rm-apt" cx="${P(route[route.length - 1])[0].toFixed(1)}" cy="${P(route[route.length - 1])[1].toFixed(1)}" r="6"/><text class="rm-apt-l" x="${(P(route[route.length - 1])[0] + 10).toFixed(1)}" y="${(P(route[route.length - 1])[1] + 18).toFixed(1)}">${f.diversion?.to || f.arr}</text>` : ''}
    <g class="rm-plane rp-plane"><circle r="13"/><path d="${PLANE}"/></g></svg>`;
  // the height profile under the map, with a marker that follows the aircraft
  const PW = 900, PH = 70;
  const prof = track.map((p, i) => `${i ? 'L' : 'M'}${(dist[i] / total * PW).toFixed(1)} ${(PH - 6 - (p[2] || 0) / topAlt * (PH - 14)).toFixed(1)}`).join(' ');
  const profile = `<svg viewBox="0 0 ${PW} ${PH}" preserveAspectRatio="none"><path class="rp-prof-fill" d="${prof} L${PW} ${PH} L0 ${PH} Z"/><path class="rp-prof" d="${prof}"/><line class="rp-cursor" x1="0" x2="0" y1="0" y2="${PH}"/></svg>`;

  const map = h('div', { class: 'rp-map', html: svg });
  const prof2 = h('div', { class: 'rp-profile', html: profile });
  const read = (label) => { const b = h('b', null, '--'); return [h('div', { class: 'rp-read' }, h('small', null, label), b), b]; };
  const [rTime, bTime] = read('TIME'), [rAlt, bAlt] = read('ALT'), [rDist, bDist] = read('FLOWN'), [rLeft, bLeft] = read('TO GO');
  const slider = h('input', { type: 'range', min: '0', max: '1000', value: '0', class: 'rp-slider', 'aria-label': 'Replay position' });
  const playBtn = h('button', { class: 'btn small primary rp-play' }, 'Play');
  const speeds = [1, 4, 16];
  let speed = 4;
  const speedBtns = speeds.map(s => h('button', { class: s === speed ? 'on' : '', onclick: () => { speed = s; speedBtns.forEach((b, i) => b.classList.toggle('on', speeds[i] === s)); } }, s + '×'));

  const trail = map.querySelector('.rp-trail'), plane = map.querySelector('.rp-plane'), cursor = prof2.querySelector('.rp-cursor');
  let pos = 0;   // 0..1 along the distance flown
  const show = () => {
    const d = pos * total;
    let i = 1;
    while (i < dist.length - 1 && dist[i] < d) i++;
    const a = i - 1, seg = (d - dist[a]) / Math.max(1e-6, dist[i] - dist[a]);
    const x = xy[a][0] + (xy[i][0] - xy[a][0]) * seg, y = xy[a][1] + (xy[i][1] - xy[a][1]) * seg;
    const ang = Math.atan2(xy[i][1] - xy[a][1], xy[i][0] - xy[a][0]) * 180 / Math.PI;
    plane.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${ang.toFixed(1)})`);
    trail.setAttribute('d', path([...xy.slice(0, i), [x, y]]));
    cursor.setAttribute('x1', (pos * PW).toFixed(1)); cursor.setAttribute('x2', (pos * PW).toFixed(1));
    const alt = (track[a][2] || 0) + ((track[i][2] || 0) - (track[a][2] || 0)) * seg;
    bAlt.textContent = alt > 10000 ? 'FL' + String(Math.round(alt / 100)).padStart(3, '0') : num(Math.round(alt / 10) * 10) + ' ft';
    bTime.textContent = t0 && t1 ? fmtT(new Date(t0 + (t1 - t0) * pos).toISOString()) + 'z' : Math.round(pos * 100) + '%';
    bDist.textContent = num(d) + ' nm';
    bLeft.textContent = num(total - d) + ' nm';
    slider.value = String(Math.round(pos * 1000));
  };
  // play: the whole flight takes about 60 s at 1×, 15 s at 4×, 4 s at 16×
  let raf = 0, last = 0;
  const step = now => {
    if (!map.isConnected) { stop(); return; }
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    pos = Math.min(1, pos + dt * speed / 60);
    show();
    if (pos >= 1) { stop(); return; }
    raf = requestAnimationFrame(step);
  };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; last = 0; playBtn.textContent = pos >= 1 ? 'Replay' : 'Play'; };
  const play = () => { if (pos >= 1) pos = 0; playBtn.textContent = 'Pause'; raf = requestAnimationFrame(step); };
  playBtn.addEventListener('click', () => (raf ? stop() : play()));
  slider.addEventListener('input', () => { stop(); pos = +slider.value / 1000; show(); });
  stopPlaying = stop;
  requestAnimationFrame(show);

  return h('div', { class: 'card c12 replay-card', id: 'replay-card' },
    h('h3', null, 'Flight replay', h('span', { class: 'spacer' }), h('small', null, `${f.dep}–${f.diversion?.to || f.arr} · ${num(total)} nm flown`)),
    h('div', { class: 'du rp-screen' }, map, h('div', { class: 'rp-reads' }, rTime, rAlt, rDist, rLeft), h('span', { class: 'du-id' }, 'REPLAY')),
    prof2,
    h('div', { class: 'rp-controls' }, playBtn, slider, h('div', { class: 'seg small' }, speedBtns)));
}
