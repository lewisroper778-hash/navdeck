// The top of the Flight page as a flight deck: three display units side by side.
//   PFD: the flight mode boxes (phase, next fix, fuel, ETA, tracking), speed, altitude, vertical speed and a heading tape.
//   ND:  the route display (route-map.js) with ground speed, wind and the next waypoint in its corners.
//   MCDU: the flight's details as display lines, the flap settings on line keys and the route in the scratchpad.
// The PFD and the ND corners follow the simulator live; without it they show failure flags, as a real display does.
import { S, h, fmtT, fmtW, fmtDur, num, wUnit } from './core.js';
import { navTimes } from './tabs/navlog.js';
import { phaseLabel } from './phase.js';
import { chooseFlaps } from './flaps.js';
import { flightSteps } from './steps.js';

const live = sim => !!(sim?.connected && sim.hasPosition);
const z = iso => (iso ? fmtT(iso) + 'z' : '--:--');
const pad3 = n => String(Math.round(((n % 360) + 360) % 360) || 360).padStart(3, '0');

function fuelVsPlan(f) {
  const last = [...(f.navlog || [])].reverse().find(x => x.ata && x.fob != null && x.planFob != null);
  return last ? last.fob - last.planFob : null;
}
function eta(f) {
  if (f.times.on) return f.times.on;
  const times = navTimes(f), dest = times[times.length - 1];
  return dest?.est || dest?.plan || f.times.sta;
}

// The heading scale along the bottom of the PFD: 3 px a degree, labels every 10 degrees.
function headingTape(hdg) {
  const W = 320, c = W / 2, k = 3;
  let ticks = '';
  if (hdg != null) {
    const from = Math.floor((hdg - 55) / 5) * 5;
    for (let d = from; d <= hdg + 55; d += 5) {
      const x = c + (d - hdg) * k;
      const ten = ((d % 10) + 10) % 10 === 0;
      ticks += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="4" y2="${ten ? 14 : 9}"/>`;
      if (ten) ticks += `<text x="${x.toFixed(1)}" y="28">${String((((d / 10) % 36) + 36) % 36 || 36).padStart(2, '0')}</text>`;
    }
  }
  return h('div', { class: 'hdg-tape', html: `<svg viewBox="0 0 ${W} 40" preserveAspectRatio="xMidYMid meet"><g class="ht-scale">${ticks}</g>
    <line class="ht-lubber" x1="${c}" x2="${c}" y1="0" y2="18"/>${hdg == null ? `<text class="ht-flag" x="${c}" y="26">HDG</text>` : ''}</svg>` });
}

export function pfd(f = S.flight, sim = S.sim) {
  const on = live(sim) && !f.closed;
  const diff = fuelVsPlan(f);
  const next = (f.navlog || []).find(x => !x.ata);
  const phase = phaseLabel(f);
  const box = (cls, top, bottom) => h('div', { class: 'fma-box ' + cls }, h('b', null, top), h('small', null, bottom || '\u00a0'));
  const fma = h('div', { class: 'fma' },
    box(f.closed ? 'g' : f.diversion && !f.times.on ? 'a' : 'g', ({ 'At the gate': 'GATE', 'On blocks': 'IN BLOCKS', Closed: 'CLOSED' }[phase] || (phase.startsWith('Diverting') ? 'DIVERT' : phase.toUpperCase())), f.closed ? 'SIGNED ' + z(f.closed.time) : 'PHASE'),
    box('c', next ? next.ident : f.times.on ? 'LANDED' : '----', next && sim?.nextDistNm != null && on ? num(sim.nextDistNm) + ' NM' : 'NEXT FIX'),
    box(diff == null ? 'w' : diff >= 0 ? 'g' : 'a', diff == null ? 'FUEL' : (diff >= 0 ? '+' : '−') + fmtW(Math.abs(diff), false), diff == null ? 'VS PLAN' : wUnit().toUpperCase() + ' VS PLAN'),
    box('w', z(eta(f)), f.times.on ? 'ON' : 'ETA'),
    box(on ? 'g' : 'a', on ? 'TRK' : 'NO TRK', on ? 'LIVE' : sim?.hostLost ? 'NO HOST' : 'NO SIM'));
  const read = (cls, label, value, sub, flag) => h('div', { class: 'pfd-read ' + cls }, h('small', null, label),
    on && value != null ? h('b', null, value) : h('span', { class: 'flag' }, flag), h('i', null, on ? sub || '\u00a0' : '\u00a0'));
  const vs = on ? Math.round((sim.vsFpm || 0) / 100) * 100 : null;
  return h('div', { class: 'du du-pfd', id: 'du-pfd' },
    fma,
    h('div', { class: 'pfd-grid' },
      read('spd', 'SPD', sim?.iasKt != null ? num(sim.iasKt) : sim?.gsKt != null ? num(sim.gsKt) : null, sim?.mach > 0.4 ? 'M.' + String(Math.round(sim.mach * 100)).padStart(2, '0') : 'KT', 'SPD'),
      read('alt', 'ALT', sim?.altFt != null ? num(Math.round(sim.altFt / 10) * 10) : null, sim?.altFt > 10000 ? 'FL' + String(Math.round(sim.altFt / 100)).padStart(3, '0') : 'FT', 'ALT'),
      read('vs ' + (vs > 0 ? 'up' : vs < 0 ? 'dn' : ''), 'V/S', vs != null ? (vs > 0 ? '+' : vs < 0 ? '−' : '') + num(Math.abs(vs)) : null, 'FT/MIN', 'V/S'),
      read('gs', 'GS', sim?.gsKt != null ? num(sim.gsKt) : null, sim?.windKt != null ? `${pad3(sim.windDir ?? 0)}°/${num(sim.windKt)}` : 'KT', 'GS')),
    h('div', { class: 'pfd-hdg' }, h('span', { class: 'hdg-box' }, on && sim.hdg != null ? pad3(sim.hdg) : '---'), headingTape(on ? sim.hdg : null)),
    h('span', { class: 'du-id' }, 'PFD'));
}

// The corners of the navigation display.
export function ndInfo(f = S.flight, sim = S.sim) {
  const on = live(sim) && !f.closed;
  const next = (f.navlog || []).find(x => !x.ata);
  return h('div', { class: 'nd-info', id: 'nd-info' },
    h('div', { class: 'nd-tl' }, h('span', null, 'GS ', h('b', null, on ? num(sim.gsKt) : '---')), on && sim.windKt != null ? h('span', null, h('b', { class: 'c' }, `${pad3(sim.windDir ?? 0)}°/${num(sim.windKt)}`)) : null),
    h('div', { class: 'nd-tr' }, next ? [h('b', { class: 'm' }, next.ident), h('span', null, on && sim.nextDistNm != null ? h('b', null, num(sim.nextDistNm) + ' NM') : '-- NM'), h('span', null, z(navTimes(f)[(f.navlog || []).indexOf(next)]?.est || navTimes(f)[(f.navlog || []).indexOf(next)]?.plan))]
      : h('b', { class: 'g' }, f.times.on ? 'LANDED' : 'NO ROUTE')),
    h('div', { class: 'nd-bl' }, 'PLAN'),
    h('span', { class: 'du-id' }, 'ND'));
}

// The MCDU: the flight as display lines. Labels small, data large, the flaps on line keys you can tap.
export function mcdu(f = S.flight) {
  const t = f.times;
  const arr = f.diversion?.to || f.arr;
  const pax = f.load?.final ? String(f.load.final.pax) : f.load ? f.load.booked + ' BKD' : '---';
  const line = (l, lv, r, rv, cls = '') => h('div', { class: 'mc-line ' + cls },
    h('div', { class: 'mc-l' }, h('small', null, l), lv), h('div', { class: 'mc-r' }, h('small', null, r), rv));
  const d = (v, cls = 'g') => h('b', { class: v ? cls : 'none' }, v || '-----');
  const flap = (phase, side) => h('button', { class: 'mc-key ' + side, disabled: !!f.closed, onclick: () => chooseFlaps(phase),
    title: f.flaps?.[phase + 'Auto'] ? 'The usual setting for this aircraft. Tap to change it.' : 'Tap to change' },
    side === 'l' ? '<' : '', h('b', { class: f.flaps?.[phase] ? (f.flaps[phase + 'Auto'] ? 'c' : 'g') : 'a' }, f.flaps?.[phase] || '[  ]'), side === 'r' ? '>' : '');
  return h('div', { class: 'du du-mcdu' },
    h('div', { class: 'mc-title' }, h('b', null, f.dep || '----'), h('span', { class: 'mc-arrow' }, '/'), h('b', { class: f.diversion ? 'a' : '' }, arr || '----'),
      h('small', null, f.flightNo || f.callsign || '')),
    line('FROM', d(f.depName ? f.depName.toUpperCase() : null, 'w'), 'TO', d(f.diversion ? 'DIVERT ' + f.diversion.to : f.arrName ? f.arrName.toUpperCase() : null, f.diversion ? 'a' : 'w'), 'names'),
    line('STD', d(t.std ? z(t.std) : null), 'STA', d(t.sta ? z(t.sta) : null)),
    line('ACFT / REG', d([f.type, f.reg].filter(Boolean).join(' ') || null), 'ALTN', d(f.altn)),
    line('CRZ FL', d(f.cruiseFl), 'BLOCK', d(t.planBlockMin != null ? fmtDur(t.planBlockMin * 60000) : null)),
    line('BLOCK FUEL', d(f.fuel?.planRamp != null ? fmtW(f.fuel.planRamp) : null), 'PAX', d(pax === '---' ? null : pax)),
    line('T.O FLAPS', flap('takeoff', 'l'), 'LDG FLAPS', flap('landing', 'r'), 'keys'),
    h('div', { class: 'mc-scratch' }, f.route || 'NO ROUTE'),
    h('span', { class: 'du-id' }, 'MCDU'));
}

// On the ground before departure the left screen is the pre-flight checklist: every step, done, automatic or to do.
export function checklistDu(f = S.flight) {
  const steps = flightSteps(f).filter(x => x.id !== 'landing' && x.id !== 'ldgflaps' && x.id !== 'sign' && x.id !== 'ga');
  const done = steps.filter(x => x.state === 'done').length;
  const mark = { done: '✓', todo: '!', auto: 'A', later: '·' };
  return h('div', { class: 'du du-check', id: 'du-check' },
    h('div', { class: 'ck-title' }, h('b', null, 'PRE-FLIGHT'), h('span', { class: done === steps.length ? 'g' : 'c' }, `${done}/${steps.length} DONE`)),
    h('ol', { class: 'ck-list' }, steps.map(x => h('li', { class: 'ck ' + x.state, title: x.detail },
      h('i', null, mark[x.state]), h('b', null, x.title.toUpperCase()), h('span', { class: 'ck-dots' }),
      x.state === 'todo' && x.action ? h('button', { class: 'ck-do', onclick: x.action.run }, x.action.label.toUpperCase())
        : h('em', null, x.state === 'done' ? 'DONE' : x.state === 'auto' ? 'AUTO' : '')))),
    h('div', { class: 'ck-note' }, 'A = recorded automatically from the simulator'),
    h('span', { class: 'du-id' }, 'ECAM'));
}
