// Flight deck (3.1): the aircraft live from the simulator. A PFD (speed, attitude, altitude, vertical speed, heading),
// the engines and fuel, the aircraft's state (gear, flaps, speed brake, parking brake, lights), a timeline of the
// flight, the conditions outside and the flight so far.
import { S, h, num, fmtT, fmtDur, diffMs, fmtW } from '../core.js';
import { flightPhases } from '../phase.js';
import { aircraftName } from '../aircraft-types.js';
import { planAt } from '../simbrief.js';

let root = null, mode = 'all', last = 0;
const z = iso => (iso ? fmtT(iso, true) + 'Z' : '');
const fin = v => Number.isFinite(v);
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------------------------------------------------------------- PFD
function pfd(s) {
  const W = 760, H = 430, live = s.connected && s.hasPosition;
  const ias = live && fin(s.iasKt) ? s.iasKt : 0, alt = live ? s.altFt || 0 : 0, vs = live ? s.vsFpm || 0 : 0;
  const pitch = live && fin(s.pitch) ? s.pitch : 0, bank = live && fin(s.bank) ? s.bank : 0, hdg = live && fin(s.hdg) ? s.hdg : 0;
  // attitude
  const ax = 160, ay = 18, aw = 400, ah = 340, cx = ax + aw / 2, cy = ay + ah / 2, ppd = 7.5;
  let ladder = '';
  for (let d = -30; d <= 30; d += 2.5) {
    if (!d) continue;
    const y = cy - d * ppd + pitch * ppd, len = d % 10 === 0 ? 120 : d % 5 === 0 ? 60 : 26;
    if (y < ay + 8 || y > ay + ah - 8) continue;
    ladder += `<line x1="${cx - len / 2}" y1="${y}" x2="${cx + len / 2}" y2="${y}" class="pf-l"/>`;
    if (d % 10 === 0) ladder += `<text x="${cx - len / 2 - 8}" y="${y + 4}" text-anchor="end" class="pf-lt">${Math.abs(d)}</text><text x="${cx + len / 2 + 8}" y="${y + 4}" class="pf-lt">${Math.abs(d)}</text>`;
  }
  const horizonY = cy + pitch * ppd;
  const arc = [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60].map(a => `<line x1="${cx}" y1="${cy - 150}" x2="${cx}" y2="${cy - 150 + (a % 30 === 0 ? 14 : 8)}" transform="rotate(${a} ${cx} ${cy})" class="pf-w"/>`).join('');
  // speed tape
  const sx = 34, sw = 100, spp = 3.2;
  let st = '';
  for (let v = Math.floor((ias - 60) / 10) * 10; v <= ias + 60; v += 10) {
    if (v < 0) continue;
    const y = cy - (v - ias) * spp;
    st += `<line x1="${sx + sw - 14}" y1="${y}" x2="${sx + sw}" y2="${y}" class="pf-w"/>${v % 20 === 0 ? `<text x="${sx + sw - 20}" y="${y + 5}" text-anchor="end" class="pf-t">${v}</text>` : ''}`;
  }
  // altitude tape
  const lx = 590, lw = 110, lpp = 0.16;
  let lt = '';
  for (let v = Math.floor((alt - 1000) / 100) * 100; v <= alt + 1000; v += 100) {
    const y = cy - (v - alt) * lpp;
    lt += `<line x1="${lx}" y1="${y}" x2="${lx + (v % 500 === 0 ? 16 : 9)}" y2="${y}" class="pf-w"/>${v % 500 === 0 ? `<text x="${lx + 22}" y="${y + 5}" class="pf-t">${v}</text>` : ''}`;
  }
  // vertical speed
  const vx = 712, vsY = v => cy - Math.sign(v) * Math.min(1, Math.sqrt(Math.abs(v) / 6000)) * 150;
  const vsTicks = [-6000, -2000, -1000, 0, 1000, 2000, 6000].map(v => `<line x1="${vx}" y1="${vsY(v)}" x2="${vx + 8}" y2="${vsY(v)}" class="pf-w"/>${v ? `<text x="${vx + 12}" y="${vsY(v) + 4}" class="pf-s">${Math.abs(v) / 1000}</text>` : ''}`).join('');
  // heading tape
  const hy = 388, hpp = 9;
  let ht = '';
  for (let d = Math.floor((hdg - 30) / 5) * 5; d <= hdg + 30; d += 5) {
    const x = cx + (d - hdg) * hpp, dd = ((d % 360) + 360) % 360;
    if (x < ax || x > ax + aw) continue;
    ht += `<line x1="${x}" y1="${hy - 12}" x2="${x}" y2="${hy - (dd % 10 === 0 ? 2 : 7)}" class="pf-w"/>${dd % 10 === 0 ? `<text x="${x}" y="${hy + 14}" text-anchor="middle" class="pf-s">${String(dd / 10).padStart(2, '0')}</text>` : ''}`;
  }
  const baro = s.deck?.baroHpa;
  return `<svg viewBox="0 0 ${W} ${H}" class="pf">
  <defs><clipPath id="pf-att"><rect x="${ax}" y="${ay}" width="${aw}" height="${ah}" rx="16"/></clipPath>
  <clipPath id="pf-st"><rect x="${sx}" y="${ay}" width="${sw}" height="${ah}"/></clipPath><clipPath id="pf-lt"><rect x="${lx}" y="${ay}" width="${lw}" height="${ah}"/></clipPath></defs>
  <g clip-path="url(#pf-att)"><g transform="rotate(${-bank} ${cx} ${cy})">
    <rect x="${ax - 300}" y="${horizonY - 1200}" width="${aw + 600}" height="1200" class="pf-sky"/><rect x="${ax - 300}" y="${horizonY}" width="${aw + 600}" height="1200" class="pf-gnd"/>
    <line x1="${ax - 300}" y1="${horizonY}" x2="${ax + aw + 300}" y2="${horizonY}" class="pf-hz"/>${ladder}</g>
    ${arc}<path d="M${cx} ${cy - 150} l-8 -14 h16z" class="pf-ptr" transform="rotate(${-bank} ${cx} ${cy})"/>
    <path d="M${cx - 112} ${cy} h52 v12 M${cx + 112} ${cy} h-52 v12" class="pf-wing"/><rect x="${cx - 5}" y="${cy - 5}" width="10" height="10" class="pf-dot"/></g>
  <rect x="${sx}" y="${ay}" width="${sw}" height="${ah}" rx="8" class="pf-tape"/><g clip-path="url(#pf-st)">${st}</g>
  <path d="M${sx - 8} ${cy - 24} h88 l12 24 l-12 24 h-88z" class="pf-box"/><text x="${sx + 70}" y="${cy + 11}" text-anchor="end" class="pf-big">${live ? Math.round(ias) : '---'}</text>
  <text x="${sx + 46}" y="${ay + ah + 32}" text-anchor="middle" class="pf-cy">${live && fin(s.mach) && s.mach > 0.3 ? 'M ' + s.mach.toFixed(3).slice(1) : ''}</text>
  <rect x="${lx}" y="${ay}" width="${lw}" height="${ah}" rx="8" class="pf-tape"/><g clip-path="url(#pf-lt)">${lt}</g>
  <path d="M${lx - 8} ${cy} l14 -24 h112 v48 h-112z" class="pf-box"/><text x="${lx + 112}" y="${cy + 11}" text-anchor="end" class="pf-big">${live ? Math.round(alt / 10) * 10 : '-----'}</text>
  <text x="${lx + 56}" y="${ay + ah + 32}" text-anchor="middle" class="pf-cy">${fin(baro) ? Math.round(baro) + ' hPa' : ''}</text>
  <rect x="${vx - 4}" y="${cy - 160}" width="44" height="320" rx="8" class="pf-tape"/>${vsTicks}
  <line x1="${vx - 2}" y1="${cy}" x2="${vx + 30}" y2="${vsY(vs)}" class="pf-vs"/>
  <rect x="${ax}" y="${hy - 14}" width="${aw}" height="34" rx="6" class="pf-tape"/>${ht}
  <rect x="${cx - 30}" y="${hy - 18}" width="60" height="30" rx="6" class="pf-hb"/><text x="${cx}" y="${hy + 4}" text-anchor="middle" class="pf-hbt">${live ? String(Math.round(hdg) % 360).padStart(3, '0') : '---'}</text>
</svg>`;
}

// ---------------------------------------------------------------- engines and fuel
function gauge(n1, label) {
  const v = fin(n1) ? Math.max(0, Math.min(110, n1)) : null;
  const r = 54, a0 = 200, pt = a => { const rad = (a - 90) * Math.PI / 180; return [70 + r * Math.cos(rad), 70 + r * Math.sin(rad)]; };
  const arcPath = (from, to) => { const [x1, y1] = pt(from), [x2, y2] = pt(to); return `M${x1} ${y1} A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2} ${y2}`; };
  const sweep = 220, at = a0 + (v ?? 0) / 110 * sweep;
  return h('div', { class: 'dk-gauge', html: `<svg viewBox="0 0 140 120"><path d="${arcPath(a0, a0 + sweep)}" class="dk-g0"/>${v != null ? `<path d="${arcPath(a0, Math.max(a0 + 0.1, at))}" class="dk-g1"/>` : ''}
    <path d="${arcPath(a0 + sweep * (100 / 110), a0 + sweep * (100 / 110) + 3)}" class="dk-gr"/>
    <text x="70" y="74" text-anchor="middle" class="dk-gv">${v != null ? Math.round(v) : '--'}</text><text x="70" y="92" text-anchor="middle" class="dk-gu">% N1</text></svg><span>${label}</span>` });
}

function enginesCard(f, s) {
  const live = s.connected && s.hasPosition;
  const n1 = s.deck?.n1 || [];
  const start = f.fuel.out ?? f.fuel.planRamp, fob = live ? s.fobKg : f.fuel.in ?? f.fuel.on ?? start;
  const used = start != null && fob != null ? Math.max(0, start - fob) : null;
  // on arrival: the planned landing fuel, moved by how far ahead of or behind the plan the fuel is now
  const planNow = live && f.times.off ? planAt(f, new Date().toISOString()) : null;
  const arrival = f.fuel.planLanding != null ? f.fuel.planLanding + (planNow != null && fob != null ? fob - planNow : 0) : null;
  const pct = start ? Math.max(0, Math.min(100, (fob || 0) / start * 100)) : 0;
  const planPct = start && f.fuel.planLanding ? f.fuel.planLanding / start * 100 : null;
  return h('div', { class: 'card dk-eng' },
    h('div', { class: 'dk-gauges' }, gauge(n1[0], 'Engine 1'), gauge(n1[1], 'Engine 2')),
    !s.deck && h('p', { class: 'muted dk-note' }, live ? 'Engine readings need the SimConnect link.' : 'Waiting for the simulator.'),
    h('div', { class: 'dk-fuel' }, h('span', null, 'Fuel on board'), h('b', null, fmtW(fob)),
      h('div', { class: 'dk-fbar' }, h('i', { style: { width: pct + '%' } }), planPct != null && h('em', { style: { left: planPct + '%' }, title: 'Planned landing fuel' })),
      h('div', { class: 'dk-fl' }, h('small', null, used != null ? fmtW(used) + ' used' : ''), h('small', null, fin(arrival) ? fmtW(Math.round(arrival)) + ' on arrival' : ''))));
}

// ---------------------------------------------------------------- aircraft state
function stateCard(s) {
  const d = s.deck, live = s.connected && s.hasPosition;
  const flapNames = ['Up', '1', '2', '3', 'Full'];
  const flaps = !d || !fin(d.flapsIndex) ? '--' : d.flapsIndex === 0 ? 'Up' : flapNames[d.flapsIndex] || String(d.flapsIndex);
  const box = (k, v) => h('div', { class: 'dk-st' }, h('span', null, k), h('b', null, live ? v : '--'));
  const lamp = (k, on) => h('div', { class: 'dk-lamp' + (on ? ' on' : '') }, h('i'), h('span', null, k));
  return h('div', { class: 'card dk-state' },
    box('Landing gear', s.gearDown == null ? '--' : s.gearDown ? 'Down' : 'Up'),
    box('Flaps', flaps),
    box('Speed brake', !d || !fin(d.spoilersPct) ? '--' : d.spoilersPct > 5 ? (d.spoilersPct > 60 ? 'Full' : 'Out') : 'In'),
    box('Parking brake', s.parkingBrake == null ? '--' : s.parkingBrake ? 'Set' : 'Released'),
    h('div', { class: 'dk-lamps' }, lamp('Beacon', d?.beacon), lamp('Navigation', d?.nav), lamp('Strobe', d?.strobe), lamp('Landing', d?.landing), lamp('Taxi', d?.taxi)));
}

// ---------------------------------------------------------------- timeline
function timeline(f) {
  const t = f.times, nav = f.navlog || [];
  const { list, cur } = flightPhases(f);
  const subs = {
    taxiout: [t.out && ['Off blocks', '', t.out]],
    climb: [t.off && ['Airborne', '', t.off], ...nav.filter(x => x.ata && x.type === 'wpt' && (!nav.find(y => y.type === 'toc')?.ata || Date.parse(x.ata) < Date.parse(nav.find(y => y.type === 'toc').ata))).map(x => ['Waypoint ' + x.ident, x.fob ? fmtW(x.fob) : '', x.ata, true])],
    cruise: nav.filter(x => x.ata && x.type === 'wpt' && nav.find(y => y.type === 'toc')?.ata && Date.parse(x.ata) >= Date.parse(nav.find(y => y.type === 'toc').ata) && !(nav.find(y => y.type === 'tod')?.ata && Date.parse(x.ata) >= Date.parse(nav.find(y => y.type === 'tod').ata))).map(x => ['Waypoint ' + x.ident, x.fob ? fmtW(x.fob) : '', x.ata, true]),
    descent: nav.filter(x => x.ata && x.type === 'wpt' && nav.find(y => y.type === 'tod')?.ata && Date.parse(x.ata) >= Date.parse(nav.find(y => y.type === 'tod').ata)).map(x => ['Waypoint ' + x.ident, x.fob ? fmtW(x.fob) : '', x.ata, true]),
    taxiin: [t.on && ['Landed', f.landing?.rate != null ? '−' + num(f.landing.rate) + ' fpm' + (f.landing.runway ? ', runway ' + f.landing.runway : '') : '', t.on]],
    blocks: [t.in && ['On blocks', '', t.in]],
  };
  (f.goArounds || []).forEach(g => (subs.descent = subs.descent || []).push([g.kind === 'touch-and-go' ? 'Touch-and-go' : 'Go-around', g.reason || '', g.time]));
  const rows = [];
  list.forEach((p, i) => {
    const state = i < cur ? 'done' : i === cur ? 'now' : 'next';
    rows.push(h('li', { class: 'dk-ph ' + state }, h('i'), h('b', null, p.label), h('time', null, p.at ? z(p.at) : '')));
    for (const e of (subs[p.id] || []).filter(Boolean)) {
      if (mode === 'key' && e[3]) continue;
      rows.push(h('li', { class: 'dk-ev' }, h('span', null, e[0], e[1] && h('small', null, '  ' + e[1])), h('time', null, z(e[2]))));
    }
  });
  const list_ = h('ol', { class: 'dk-tl' }, rows);
  requestAnimationFrame(() => { const now = list_.querySelector('.dk-ph.now'); if (now) list_.scrollTop = Math.max(0, now.offsetTop - 120); });
  return h('div', { class: 'card dk-time' },
    h('h3', null, 'Timeline', h('span', { class: 'spacer' }), h('div', { class: 'seg small' },
      [['all', 'Everything'], ['key', 'Key events']].map(([k, l]) => h('button', { class: mode === k ? 'on' : '', onclick: () => { mode = k; render(); } }, l)))),
    list_);
}

// ---------------------------------------------------------------- outside, flight so far, recording
function outside(s) {
  const live = s.connected && s.hasPosition;
  const wd = live && fin(s.windDir) ? s.windDir : null, rel = wd != null ? wd - (s.hdg || 0) : 0;
  return h('div', { class: 'card dk-out' }, h('h3', null, 'Outside'),
    h('div', { class: 'dk-outrow' },
      h('div', { class: 'dk-wind', html: `<svg viewBox="0 0 140 140"><circle cx="70" cy="70" r="62" class="dk-wr"/>${[0, 90, 180, 270].map(a => `<line x1="70" y1="6" x2="70" y2="14" transform="rotate(${a} 70 70)" class="dk-wr"/>`).join('')}
        <path d="M70 46 l5 16 l22 10 v6 l-22 -5 l-2 16 l7 6 v4 l-10 -3 l-10 3 v-4 l7 -6 l-2 -16 l-22 5 v-6 l22 -10z" class="dk-ac"/>
        ${wd != null && s.windKt > 1 ? `<g transform="rotate(${rel} 70 70)"><line x1="70" y1="12" x2="70" y2="38" class="dk-wa"/><path d="M63 31 l7 10 l7 -10" class="dk-wa" fill="none"/></g>` : ''}</svg>` }),
      h('div', { class: 'dk-kv' },
        h('div', null, h('span', null, 'Wind'), h('b', null, wd != null ? `${String(Math.round(wd)).padStart(3, '0')}°/${num(s.windKt)}` : '--', h('small', null, ' kt'))),
        h('div', null, h('span', null, 'Air temperature'), h('b', null, live && fin(s.oatC) ? (s.oatC < 0 ? '−' : '') + Math.abs(Math.round(s.oatC)) : '--', h('small', null, ' °C'))))));
}

function flownNm(f) { return (f.navlog || []).filter(x => x.ata).reduce((a, x) => a + (x.distNm || 0), 0); }

function sofar(f, s) {
  const live = s.connected && s.hasPosition, t = f.times;
  const zfw = f.load?.zfw ?? f.plan?.estZfw;
  const c = (k, v, u) => h('div', null, h('span', null, k), h('b', null, v ?? '--', u && h('small', null, ' ' + u)));
  const pos = live ? `${Math.abs(s.lat).toFixed(2)}${s.lat >= 0 ? 'N' : 'S'} ${Math.abs(s.lon).toFixed(2)}${s.lon >= 0 ? 'E' : 'W'}` : '--';
  const nowIso = new Date().toISOString();
  return h('div', { class: 'card dk-sofar' }, h('h3', null, 'Flight so far'),
    h('div', { class: 'dk-grid3' },
      c('Ground speed', live ? num(s.gsKt) : '--', 'kt'),
      c('Above ground', live && fin(s.aglFt) ? num(Math.round(s.aglFt / 10) * 10) : live ? num(Math.round(s.altFt / 10) * 10) : '--', 'ft'),
      c('Distance flown', num(flownNm(f)), 'NM'),
      c('Weight', zfw != null && live ? fmtW(Math.round(zfw + (s.fobKg || 0))) : '--'),
      c('Load', live && fin(s.gForce) ? s.gForce.toFixed(2) : '--', 'g'),
      c('Block time', t.out ? fmtDur(diffMs(t.out, t.in || nowIso)) : '--'),
      c('Air time', t.off ? fmtDur(diffMs(t.off, t.on || nowIso)) : '--'),
      c('Position', pos)));
}

function recording(f) {
  const t = f.times;
  const c = (k, v, u) => h('div', null, h('span', null, k), h('b', null, v || '--', u && h('small', null, ' ' + u)));
  return h('div', { class: 'card dk-rec' }, h('h3', null, 'Recording'),
    h('div', { class: 'dk-grid2' }, c('Off blocks', t.out && z(t.out).slice(0, 5) + 'Z'), c('Distance flown', num(flownNm(f)), 'NM'), c('Take-off', t.off && z(t.off).slice(0, 5) + 'Z'), c('Landed', t.on && z(t.on).slice(0, 5) + 'Z')),
    h('p', { class: 'muted' }, f.closed ? 'This flight is signed and closed.' : 'Times, waypoints, fuel and the landing are recorded by themselves. Sign and close the flight once you are parked with the engines off.'),
    !f.closed && h('div', { class: 'row' }, h('a', { class: 'btn', href: '#fc' }, 'Flight Centre'), t.in && h('a', { class: 'btn primary', href: '#arrival' }, 'Sign and close')));
}

function render() {
  if (!root) return;
  const f = S.flight, s = S.sim;
  const tracking = s.connected && f.times.out && !f.times.in && !f.closed;
  if (!f.dep) {
    root.replaceChildren(h('div', { class: 'page-head' }, h('h2', null, 'Flight deck'), h('p', { class: 'sub' }, 'Load a flight plan and connect the simulator to see your aircraft here.')));
    return;
  }
  root.replaceChildren(
    h('div', { class: 'page-head' }, h('h2', null, 'Flight deck'), h('span', { class: 'spacer' }),
      tracking ? h('span', { class: 'dk-recb' }, 'Recording since ' + z(f.times.out).slice(0, 5) + 'Z') : h('span', { class: 'tag' }, s.connected ? 'Simulator connected' : 'Waiting for the simulator'),
      h('p', { class: 'sub' }, [aircraftName(f.type) || f.type, f.reg, s.aircraft && s.aircraft !== f.type && s.aircraft !== aircraftName(f.type) ? s.aircraft : null].filter(Boolean).join(', '))),
    h('div', { class: 'dk' },
      h('div', { class: 'dk-main' },
        h('div', { class: 'dk-top' }, h('div', { class: 'card dk-pfd', html: pfd(s) }), enginesCard(f, s)),
        stateCard(s),
        h('div', { class: 'dk-bottom' }, outside(s), sofar(f, s))),
      h('div', { class: 'dk-side' }, timeline(f), recording(f))));
}

export default {
  deps: ['flight', 'settings'],
  mount(el) { root = el; render(); },
  update() { render(); },
  unmount() { root = null; },
  live() { if (document.hidden || Date.now() - last < 1000) return; last = Date.now(); render(); },
};
