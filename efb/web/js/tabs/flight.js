// Flight: everything for the sector on one page, in the order it is flown.
// Boarding pass and "Now", the checklist, loads, takeoff and times, arrival (landing), crew and aircraft, logbook.
import { S, h, fmtT, fmtW, fmtDur, fmtDate, diffMs, push, del, api, nowIso, flightTitle, now, fmtAlt } from '../core.js';
import { exportLogbook, importLogbook } from '../logbook-io.js';
import { starsText, delayText, money } from '../scores.js';
import { newFromSimbrief, newBlank, signAndClose, exportPdf } from '../actions.js';
import { modal, confirmBox, toast, rateRating, rateClass } from '../widgets.js';
import { CREW_ROLES } from '../data.js';
import { safetyType, requiredReports } from '../safety-types.js';
import { openReport, continueReport } from './safety.js';
import { stepsCard } from '../steps.js';
import { chooseFlaps } from '../flaps.js';
import { flightProgress } from '../progress.js';
import { chatBubble } from '../landing-chat.js';
import { weatherCard } from '../weather.js';
import { checklistCard } from '../checklists.js';
import { airlineOf, airlineLogoImg } from '../airlines.js';
import { activeProfile } from '../app.js';
import { embed, section, sectionBar, watchSections } from '../sections.js';
import loads from './loads.js';
import times from './times.js';
import landing from './landing.js';

const PHASES = ['Parked', 'Taxi out', 'Airborne', 'Taxi in', 'Arrived'];

function phaseBar() {
  const f = S.flight;
  let stage = S.sim.connected ? (S.sim.stage ?? 0) : f.times.in ? 4 : f.times.on ? 3 : f.times.off ? 2 : f.times.out ? 1 : 0;
  if (f.times.in) stage = 4;
  return h('div', { class: 'phase', id: 'phase-bar' }, PHASES.map((p, i) => h('div', { class: (i <= stage ? 'done ' : '') + (i === stage ? 'now' : '') }, p)));
}

function startCard() {
  return h('div', { class: 'card c12' },
    h('h3', null, 'Start a flight'),
    h('div', { class: 'stack' },
      h('p', { class: 'muted' }, 'Load your latest SimBrief plan and NAVDECK EFB fills the NavLog, fuel plan, loads and times. Once the simulator is connected, block times, waypoint times and fuel on board are recorded automatically.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: newFromSimbrief }, 'Load SimBrief plan'),
        h('button', { class: 'btn', onclick: newBlank }, 'New flight without SimBrief'))));
}

// What matters right now, for the current stage of the flight, in one place.
function nowCard() {
  const f = S.flight, t = f.times, fu = f.fuel, sim = S.sim;
  const fob = sim.connected && sim.fobKg > 0 ? sim.fobKg : null;
  const flapsBtn = phase => h('button', { class: 'tap', onclick: () => chooseFlaps(phase) }, f.flaps?.[phase] || 'Choose');
  const cell = (label, value, small) => h('div', null, h('span', null, label), h('b', { class: 'mono' }, value ?? '--'), small ? h('small', null, small) : null);
  const since = iso => (iso ? fmtDur(diffMs(iso, now().toISOString())) : '--');
  let title, cells, hint = null;
  if (!t.out) {
    title = 'Before departure';
    cells = [cell('STD', t.std ? fmtT(t.std) + 'z' : '--', t.tsat ? 'TSAT ' + fmtT(t.tsat) + 'z' : null), cell('CTOT', t.ctot ? fmtT(t.ctot) + 'z' : '--'),
      cell('Fuel on board', fmtW(fob ?? fu.out), 'Plan block ' + fmtW(fu.planRamp)), cell('Passengers', f.load?.final ? String(f.load.final.pax) : f.load ? String(f.load.booked) + ' booked' : '--', f.load?.sheetSig ? 'Load sheet signed' : 'Load sheet signed at pushback'),
      h('div', null, h('span', null, 'Takeoff flaps'), h('b', null, flapsBtn('takeoff')))];
    hint = 'Off blocks is recorded when you push back or start to taxi.';
  } else if (!t.off) {
    title = 'Taxi out';
    cells = [cell('Off blocks', fmtT(t.out) + 'z', since(t.out) + ' ago'), cell('CTOT', t.ctot ? fmtT(t.ctot) + 'z' : '--'),
      cell('Fuel on board', fmtW(fob ?? fu.out), 'Taxi burn ' + (fob != null && fu.out != null ? fmtW(fu.out - fob) : '--')),
      cell('Departure', f.dep, f.altn ? 'Alternate ' + f.altn : null), h('div', null, h('span', null, 'Takeoff flaps'), h('b', null, flapsBtn('takeoff')))];
  } else if (!t.on) {
    const next = f.navlog.find(x => !x.ata);
    const last = [...f.navlog].reverse().find(x => x.ata && x.fob != null && x.planFob != null);
    const diff = last ? last.fob - last.planFob : null;
    title = 'In flight';
    cells = [cell('Next fix', next ? next.ident : '--', next && sim.nextDistNm != null ? Math.round(sim.nextDistNm) + ' nm to go' : null),
      cell('Fuel vs plan', diff == null ? '--' : (diff >= 0 ? '+' : '−') + fmtW(Math.abs(diff)), last ? 'at ' + last.ident : 'after the first fix'),
      cell('Fuel on board', fmtW(fob), 'Plan landing ' + fmtW(fu.planLanding)), cell('Airborne', since(t.off), t.sta ? 'STA ' + fmtT(t.sta) + 'z' : null),
      h('div', null, h('span', null, 'Landing flaps'), h('b', null, flapsBtn('landing')))];
  } else if (!t.in) {
    title = 'Landed, taxi in';
    cells = [cell('Landing', fmtT(t.on) + 'z', since(t.on) + ' ago'), cell('Landing rate', f.landing?.rate != null ? f.landing.rate + ' fpm' : '--', rateRating(f.landing?.rate)),
      cell('Runway', f.landing?.runway ? `${f.landing.airport || f.arr} ${f.landing.runway}` : '--'), cell('Fuel on board', fmtW(fob ?? fu.on)),
      h('div', null, h('span', null, 'Landing flaps'), h('b', null, flapsBtn('landing')))];
    hint = 'On blocks is recorded when you stop at the gate.';
  } else {
    title = 'Arrived';
    cells = [cell('Block time', fmtDur(diffMs(t.out, t.in)), 'Plan ' + (t.planBlockMin != null ? fmtDur(t.planBlockMin * 60000) : '--')),
      cell('Fuel burned', fu.out != null && fu.in != null ? fmtW(fu.out - fu.in) : '--', 'Plan trip ' + fmtW(fu.planTrip)),
      cell('Landing rate', f.landing?.rate != null ? f.landing.rate + ' fpm' : '--', rateRating(f.landing?.rate)), cell('On blocks', fmtT(t.in) + 'z')];
    hint = 'Shut down the engines and the EFB asks you to sign and close.';
  }
  return h('div', { class: 'card c12 now-card', id: 'now-card' },
    h('h3', null, 'Now: ' + title, h('span', { class: 'spacer' }), hint && h('small', { class: 'muted', style: { textTransform: 'none', letterSpacing: '0', fontWeight: '500' } }, hint)),
    h('div', { class: 'kv' }, cells),
    t.on && chatBubble(f),
    !f.closed && trackingRow());
}

// What the automatic tracking is doing right now, with a way to correct it.
const WAITING = ['Waiting for pushback or taxi', 'Taxiing out, waiting for take-off', 'Airborne, waiting for the landing', 'Landed, waiting for on blocks', 'On blocks'];
function trackingRow() {
  const sim = S.sim;
  const state = !sim.connected ? ['off', sim.hostLost ? 'The EFB host on the PC is not reachable' : 'Not tracking: waiting for the simulator (is FSUIPC running?)']
    : ['on', WAITING[sim.stage ?? 0] || WAITING[0]];
  return h('div', { class: 'track-row ' + state[0] },
    h('span', { class: 'track-dot' }),
    h('span', null, h('b', null, 'Tracking  '), state[1]),
    h('span', { class: 'spacer' }),
    sim.connected && h('button', { class: 'btn small', onclick: changePhase }, 'Not right?'));
}

async function changePhase() {
  const options = [['parked', 'At the gate', 'Not moved yet. Off blocks is recorded at pushback.'], ['taxiout', 'Taxiing out', 'Pushed back. Take-off is recorded next.'],
    ['airborne', 'Airborne', 'Flying. The landing is recorded next.'], ['taxiin', 'Landed, taxiing in', 'On blocks is recorded when you park.']];
  const current = ['parked', 'taxiout', 'airborne', 'taxiin', 'taxiin'][S.sim.stage ?? 0];
  let chosen = current;
  const buttons = options.map(([id, label, note]) => h('button', { class: 'phase-opt' + (id === current ? ' on' : ''), type: 'button', 'data-phase': id },
    h('b', null, label), h('small', null, note)));
  buttons.forEach(b => b.addEventListener('click', () => { chosen = b.dataset.phase; buttons.forEach(x => x.classList.toggle('on', x === b)); }));
  const ok = await modal({
    title: 'Where is the flight now?',
    body: h('div', { class: 'stack' },
      h('p', { class: 'muted' }, 'If NAVDECK is waiting for the wrong thing, choose where the flight really is. Times already recorded are kept.'),
      h('div', { class: 'phase-pick' }, buttons)),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Set', primary: true, value: true }],
  });
  if (!ok) return;
  try { await api('/api/flight/phase', { method: 'POST', body: { phase: chosen } }); }
  catch (e) { toast(e.message, 'bad', 'Could not change the phase'); }
}

function crewCard() {
  const f = S.flight;
  const add = async () => {
    const role = h('select', { class: 'input' }, CREW_ROLES.map(r => h('option', null, r)));
    const name = h('input', { class: 'input', type: 'text', placeholder: 'Name' });
    const ok = await modal({ title: 'Add crew member', body: h('div', { class: 'stack' }, role, name), buttons: [{ label: 'Cancel', value: false }, { label: 'Add', value: true, primary: true }] });
    if (ok && name.value.trim()) push('flight', ['crew'], { role: role.value, name: name.value.trim() });
  };
  return h('div', { class: 'card c6' },
    h('h3', null, 'Crew', h('span', { class: 'spacer' }), !f.closed && h('button', { class: 'btn small', onclick: add }, 'Add')),
    f.crew.length ? h('table', { class: 'tbl' }, h('tbody', null, f.crew.map((c, i) => h('tr', null,
      h('td', { style: { width: '110px' } }, h('span', { class: 'tag' }, c.role)), h('td', null, c.name),
      h('td', { style: { width: '44px' } }, !f.closed && h('button', { class: 'btn small', 'aria-label': 'Remove', onclick: () => del('flight', ['crew', i]) }, '✕'))))))
      : h('div', { class: 'empty' }, 'No crew entered.'));
}

// Safety reports linked to this flight. They are filed, completed and closed in the Safety section.
function safetyCard() {
  const f = S.flight;
  const mine = Object.values(S.safety?.reports || {}).filter(r => r.flight?.id === f.id);
  const tips = requiredReports(f, S.safety?.reports, S.settings).filter(t => !t.done);
  return h('div', { class: 'card c6' },
    h('h3', null, 'Safety reports', h('span', { class: 'spacer' }), h('a', { class: 'btn small', href: '#safety' }, 'Open Safety')),
    tips.map(t => h('div', { class: 'row', style: { marginBottom: '8px' } }, h('span', { class: 'tag bad' }, 'Required'), h('span', { style: { flex: '1' } }, `${safetyType(t.type).name}: ${t.why}`),
      t.report ? h('button', { class: 'btn small primary', onclick: () => continueReport(t.report.id) }, 'Continue')
        : h('button', { class: 'btn small primary', onclick: () => openReport(t.type) }, 'Open'))),
    mine.length ? h('div', { class: 'stack' }, mine.map(r => h('a', { class: 'msg', href: '#safety', style: { textDecoration: 'none', color: 'inherit' } },
      h('div', { class: 'body' }, h('div', { class: 'meta' }, `${r.number}  ·  ${r.status === 'closed' ? 'Closed' : 'Open'}${r.severity ? '  ·  ' + r.severity : ''}`), r.typeName + (r.title ? ': ' + r.title : '')))))
      : !tips.length && h('div', { class: 'empty' }, 'No safety reports for this flight.'));
}

// Aircraft faults: detected automatically from the aircraft's warning lights, or reported by the pilot.
// Each one is posted to the NAVDECK faults Discord channel.
export const FAULT_REPORTERS = ['Plane (ECAM / EICAS warning)', 'Flight crew', 'Engineer', 'Cabin crew', 'Ground crew', 'ATC', 'Passenger'];
const FAULT_SYSTEMS = ['Engines', 'APU', 'Electrical', 'Hydraulics', 'Flight controls', 'Landing gear and brakes', 'Fuel', 'Air and pressurisation', 'Ice and rain', 'Navigation', 'Autoflight', 'Fire protection', 'Doors', 'Cabin', 'Other'];

async function reportFault(prefill = '') {
  const message = h('input', { class: 'input mono', type: 'text', maxlength: 300, value: prefill, placeholder: 'ECAM / EICAS message, for example HYD G RSVR LO LVL', autocapitalize: 'characters' });
  const system = h('select', { class: 'input' }, h('option', { value: '' }, 'Choose the system…'), FAULT_SYSTEMS.map(x => h('option', null, x)));
  const reporter = h('select', { class: 'input' }, FAULT_REPORTERS.map(x => h('option', null, x)));
  const remarks = h('input', { class: 'input', type: 'text', placeholder: 'What you did, effect on the flight (optional)' });
  const ok = await modal({
    title: 'Report a fault',
    body: h('div', { class: 'stack' },
      h('p', { class: 'muted' }, 'Posted to the NAVDECK faults channel straight away, with the flight, aircraft, phase and altitude.'),
      h('label', { class: 'field' }, h('span', null, 'Reported by'), reporter),
      h('label', { class: 'field' }, h('span', null, 'ECAM / EICAS message or fault'), message),
      h('label', { class: 'field' }, h('span', null, 'System'), system),
      h('label', { class: 'field' }, h('span', null, 'Remarks'), remarks)),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Report fault', value: true, primary: true, validate: () => (message.value.trim() ? true : (message.focus(), false)) }],
    onOpen: () => setTimeout(() => message.focus(), 50),
  });
  if (!ok) return;
  try {
    const res = await api('/api/fault', { method: 'POST', body: { message: message.value.trim(), reportedBy: reporter.value, system: system.value, remarks: remarks.value.trim(), altFt: S.sim.connected ? S.sim.altFt : null } });
    toast(res.sending ? 'Posted to the NAVDECK faults channel.' : 'Saved with the flight. Posting faults is switched off or not available.', 'good', 'Fault reported');
  } catch (err) {
    toast(err.message, 'bad', 'Could not report the fault');
  }
}

function faultsCard() {
  const f = S.flight;
  const list = [...(f.faults || [])].reverse();
  const levelTag = x => h('span', { class: 'tag ' + (x.level === 'warning' ? 'bad' : x.level === 'caution' ? 'warn' : 'accent') }, x.source === 'pilot' ? (x.reportedBy || 'Pilot report') : x.level === 'warning' ? 'Warning' : x.level === 'caution' ? 'Caution' : 'Fault');
  const posted = x => (x.discord === 'sending' ? 'Posting…' : x.discord === 'failed' ? 'Not accepted by Discord' : x.discord === 'off' ? 'Not posted' : x.discord ? 'Posted' : '');
  return h('div', { class: 'card c12' },
    h('h3', null, 'Aircraft faults', h('span', { class: 'spacer' }), S.sim.connected && S.sim.faultProfile && h('span', { class: 'tag' }, 'Monitoring: ' + S.sim.faultProfile),
      !f.closed && h('button', { class: 'btn small', onclick: () => reportFault() }, 'Report a fault')),
    list.length ? h('table', { class: 'tbl' }, h('tbody', null, list.map(x => h('tr', null,
      h('td', { class: 'mono', style: { width: '70px' } }, fmtT(x.time) + 'z'),
      h('td', { style: { width: '120px' } }, levelTag(x)),
      h('td', null, h('b', null, x.message || x.label), x.system ? h('small', { class: 'muted' }, '  ' + x.system) : null,
        h('div', { class: 'muted', style: { fontSize: '12px' } }, 'Reported by ' + (x.source === 'pilot' ? (x.reportedBy || 'flight crew') : 'plane (detected automatically)')),
        x.remarks ? h('div', { class: 'muted', style: { fontSize: '13px' } }, x.remarks) : null),
      h('td', { class: 'muted', style: { whiteSpace: 'nowrap' } }, [x.phase, x.altFt != null ? Math.round(x.altFt).toLocaleString('en-GB') + ' ft' : ''].filter(Boolean).join(' · ')),
      h('td', { class: 'muted', style: { whiteSpace: 'nowrap', textAlign: 'right' } }, posted(x),
        !f.closed && (x.key === 'mc' || x.key === 'mw') && h('button', { class: 'btn small', style: { marginLeft: '8px' }, onclick: () => reportFault() }, 'Add message'))))))
      : h('div', { class: 'empty' }, 'No faults on this flight. Faults the aircraft shows are reported to Discord automatically; use Report a fault for anything else.'));
}

function historyCard() {
  const open = async item => { window.open('report.html?id=' + encodeURIComponent(item.id), '_blank'); };
  const remove = async item => {
    if (!(await confirmBox('Delete flight?', `${item.flightNo || ''} ${item.dep} to ${item.arr} on ${fmtDate(item.date)} will be removed from the logbook.`, 'Delete', true))) return;
    await api('/api/history/' + encodeURIComponent(item.id), { method: 'DELETE' });
  };
  return h('div', { class: 'card c12' },
    h('h3', null, 'Logbook', h('span', { class: 'spacer' }),
      h('button', { class: 'btn small', onclick: importLogbook }, 'Import flights'),
      h('button', { class: 'btn small', onclick: exportLogbook, disabled: !S.history.length }, 'Export CSV')),
    S.history.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tbl logbook-tbl' },
      h('thead', null, h('tr', null, ['Date', 'Flight', 'From', 'To', 'Aircraft', 'Block', 'Landing', 'Passengers', 'Arrival', 'Profit', ''].map(x => h('th', null, x)))),
      h('tbody', null, S.history.map(item => h('tr', null,
        h('td', null, fmtDate(item.date)), h('td', null, item.flightNo || '-'), h('td', null, item.dep), h('td', null, item.arr), h('td', null, item.type || ''),
        h('td', { class: 'mono' }, fmtDur(item.blockMs)), h('td', { class: 'mono ' + rateClass(item.rate) }, item.rate != null ? item.rate + ' fpm' : '-'),
        h('td', { class: 'mono stars-sm' }, item.paxStars != null ? starsText(item.paxStars) : '-'),
        h('td', { class: 'mono ' + (item.arrDelayMin == null ? '' : item.arrDelayMin <= 15 ? 'good' : 'warn') }, item.arrDelayMin != null ? (Math.abs(item.arrDelayMin) <= 1 ? 'On time' : (item.arrDelayMin > 0 ? '+' : '−') + Math.abs(item.arrDelayMin) + ' min') : '-'),
        h('td', { class: 'mono ' + (item.profit > 0 ? 'good' : item.profit < 0 ? 'bad' : '') }, item.profit != null ? money(item.profit, item.currency || 'EUR') : '-'),
        h('td', null, h('div', { class: 'row', style: { justifyContent: 'flex-end', flexWrap: 'nowrap' } },
          item.imported ? h('span', { class: 'tag', title: 'Imported from ' + (item.source || 'CSV') }, 'Imported') : [
            h('button', { class: 'btn small', onclick: () => open(item) }, 'Report'),
            h('button', { class: 'btn small', onclick: () => exportPdf(item.id) }, 'PDF')],
          h('button', { class: 'btn small danger', 'aria-label': 'Delete', onclick: () => remove(item) }, '✕'))))))))
      : h('div', { class: 'empty' }, 'Closed flights appear here.'));
}

// The boarding pass at the top of the page: route, flight, aircraft, how far along the flight is, and the stub.
const BAR = [3, 1, 2, 1, 1, 3, 1, 2, 2, 1, 3, 1, 1, 2, 1, 3, 2, 1, 1, 2, 3, 1, 2, 1, 1, 3, 1, 2];
export function barcode(seed = '') {
  let x = [...String(seed)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  let pos = 0;
  const bars = [];
  for (let i = 0; i < 34; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    const w = BAR[(x >>> 8) % BAR.length];
    if (i % 2 === 0) bars.push(`<rect x="${pos}" y="0" width="${w}" height="40"/>`);
    pos += w + 1;
  }
  return h('span', { class: 'barcode', html: `<svg viewBox="0 0 ${pos} 40" preserveAspectRatio="none">${bars.join('')}</svg>` });
}

function arc(p) {
  // quadratic curve from (12,58) over (160,-6) to (308,58)
  const q = (a, b, c) => (1 - p) ** 2 * a + 2 * (1 - p) * p * b + p ** 2 * c;
  const x = q(12, 160, 308), y = q(58, -6, 58);
  const dx = 2 * (1 - p) * (160 - 12) + 2 * p * (308 - 160), dy = 2 * (1 - p) * (-6 - 58) + 2 * p * (58 + 6);
  const ang = Math.atan2(dy, dx) * 180 / Math.PI;
  return h('div', { class: 'bp-arc', html: `<svg viewBox="0 0 320 70">
    <path class="arc-base" d="M12 58 Q160 -6 308 58" pathLength="100"/>
    <path class="arc-done" d="M12 58 Q160 -6 308 58" pathLength="100" stroke-dasharray="${(p * 100).toFixed(1)} 200"/>
    <circle class="arc-end" cx="12" cy="58" r="4"/><circle class="arc-end" cx="308" cy="58" r="4"/>
    <g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${ang.toFixed(1)})"><circle class="arc-glow" r="13"/>
      <path class="arc-plane" d="M10 0L3-2-1-9H-3L-1-2-6-1.5-8-4H-9.5L-8.5 0-9.5 4H-8L-6 1.5-1 2-3 9H-1L3 2Z"/></g></svg>` });
}

function boardingPass() {
  const f = S.flight, t = f.times;
  const p = flightProgress(f);
  const air = airlineOf(f);
  const pic = (f.crew || []).find(c => c.role === 'PIC')?.name || S.settings.picName || '--';
  const arr = f.diversion?.to || f.arr;
  const stage = f.closed ? 'Closed' : t.in ? 'Arrived' : t.on ? 'Taxi in' : t.off ? 'In flight' : t.out ? 'Taxi out' : 'Boarding';
  const flapsBtn = phase => h('button', { class: 'tap', disabled: !!f.closed, onclick: () => chooseFlaps(phase) }, f.flaps?.[phase] || '--');
  const field = (label, value, cls = '') => h('div', { class: cls }, h('span', null, label), h('b', null, value || '--'));
  const date = new Date(t.std || f.created || Date.now());
  return h('div', { class: 'c12 bpass' + (f.closed ? ' closed' : '') },
    h('div', { class: 'bp-main' },
      h('div', { class: 'bp-top' },
        h('span', { class: 'bp-logo' }, airlineLogoImg(f, activeProfile(), S.settings, h)),
        h('div', { class: 'bp-airline' }, h('b', null, activeProfile()?.name || air?.name || 'NAVDECK EFB'), h('small', null, 'Boarding pass · Electronic flight bag')),
        h('div', { class: 'spacer' }),
        h('div', { class: 'bp-flight' }, h('small', null, 'Flight'), h('b', null, f.flightNo || f.callsign || '--')),
        h('div', { class: 'bp-flight' }, h('small', null, 'Date'), h('b', null, date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }).toUpperCase()))),
      h('div', { class: 'bp-route' },
        h('div', { class: 'bp-apt' }, h('small', null, 'From'), h('b', null, f.dep || '----'), h('span', null, f.depName || 'Departure'), h('em', null, 'STD ' + (t.std ? fmtT(t.std) + 'z' : '--'))),
        h('div', { class: 'bp-mid', id: 'phase-bar' }, arc(p), h('span', { class: 'bp-stage' }, stage), h('span', { class: 'sr-only' }, flightTitle(f))),
        h('div', { class: 'bp-apt right' }, h('small', null, f.diversion ? 'Diverting to' : 'To'), h('b', { class: f.diversion ? 'warn' : '' }, arr || '----'), h('span', null, f.diversion ? 'Planned ' + f.arr : f.arrName || 'Arrival'), h('em', null, 'STA ' + (t.sta ? fmtT(t.sta) + 'z' : '--')))),
      h('div', { class: 'bp-fields' },
        field('Aircraft', f.type), field('Registration', f.reg), field('Alternate', f.altn), field('Cruise', f.cruiseFl),
        field('Block', t.planBlockMin != null ? fmtDur(t.planBlockMin * 60000) : null),
        h('div', { class: 'flaps' }, h('span', null, 'Flaps T/O'), h('b', null, flapsBtn('takeoff'))),
        h('div', { class: 'flaps' }, h('span', null, 'Flaps LDG'), h('b', null, flapsBtn('landing'))))),
    h('div', { class: 'bp-stub' },
      h('div', null, h('small', null, 'Pilot in command'), h('b', null, pic)),
      h('div', { class: 'bp-stub-row' },
        h('div', null, h('small', null, 'Pax'), h('b', null, f.load?.final ? String(f.load.final.pax) : f.load ? String(f.load.booked) : '--')),
        h('div', null, h('small', null, 'Seq'), h('b', null, String((S.history?.length || 0) + 1).padStart(3, '0')))),
      h('div', { class: 'bp-stub-row' },
        h('div', null, h('small', null, 'Block fuel'), h('b', null, fmtW(f.fuel?.planRamp))),
        h('div', null, h('small', null, 'Off blocks'), h('b', null, t.out ? fmtT(t.out) + 'z' : '--'))),
      f.closed ? h('div', { class: 'bp-stamp' }, 'Signed', h('small', null, fmtT(f.closed.time) + 'z')) : barcode(f.id + (f.flightNo || ''))),
    f.route && h('div', { class: 'bp-routeline mono' }, f.route));
}

export default {
  deps: ['flight', 'settings', 'history', 'safety'],
  render(root) {
    const f = S.flight;
    stopWatch?.();
    if (!f.dep) {
      root.append(h('div', { class: 'page-head' }, h('h2', null, 'Flight')), h('div', { class: 'grid' }, startCard(), historyCard()));
      return;
    }
    const t = f.times;
    const needReason = f.goArounds.some(g => !g.reason);
    const required = requiredReports(f, S.safety?.reports, S.settings).filter(x => !x.done).length;
    const faults = (f.faults || []).length;
    root.append(
      sectionBar('flight', [
        ['now', 'Now'],
        ['checklist', 'Checklist'],
        ['weather', 'Weather'],
        ['loads', 'Loads', f.load?.sheetSig ? { text: '✓', cls: 'good' } : null],
        ['times', 'Times'],
        ['arrival', 'Arrival', needReason ? { text: '!', cls: 'bad' } : t.on ? { text: '✓', cls: 'good' } : null],
        ['crew', 'Crew & aircraft', required || faults ? { text: String(required + faults), cls: required ? 'bad' : 'warn' } : null],
        ['logbook', 'Logbook'],
      ],
        h('button', { class: 'btn small', onclick: newFromSimbrief }, 'Load SimBrief plan'),
        h('button', { class: 'btn small', onclick: newBlank }, 'New flight'),
        f.closed ? h('button', { class: 'btn small primary', onclick: () => exportPdf(f.id) }, 'Export PDF')
          : h('button', { class: 'btn small primary', onclick: signAndClose }, 'Sign and close flight')),
      f.closed && h('div', { class: 'banner b-good' }, h('div', null, h('b', null, 'Flight closed. '), `Signed by ${f.closed.name} at ${fmtT(f.closed.time)}z.`), h('div', { class: 'spacer' }), h('a', { class: 'btn small', href: '#report' }, 'Open journey log')),
      !f.closed && needReason && h('div', { class: 'banner' }, h('div', null, h('b', null, (() => { const open = f.goArounds.filter(g => !g.reason); const tg = open.some(g => g.kind === 'touch-and-go'), ga = open.some(g => g.kind !== 'touch-and-go'); return (ga && tg ? 'Go-around and touch-and-go detected. ' : tg ? 'Touch-and-go detected. ' : 'Go-around detected. '); })()), 'The reason must be entered before the flight can be signed and closed.'), h('div', { class: 'spacer' }), h('button', { class: 'btn small', onclick: signAndClose }, 'Enter reason')),
      f.diversion && h('div', { class: 'banner b-bad' }, h('div', null, h('b', null, `Diverted to ${f.diversion.to}. `), `${fmtT(f.diversion.time)}z  ${f.diversion.reason || ''}`)),
      section('now', null, null, h('div', { class: 'grid' }, boardingPass(), !f.closed && nowCard(), !f.closed && stepsCard())),
      section('checklist', 'Checklist', 'Normal checklists for your aircraft; the one for this phase opens by itself', h('div', { class: 'grid' }, checklistCard())),
      section('weather', 'Weather', 'Departure, arrival and alternate, with the wind on your runway', h('div', { class: 'grid' }, weatherCard())),
      section('loads', 'Loads', 'Load sheet and LID, signed automatically at pushback', ...embed(loads)),
      section('times', 'Takeoff and times', 'Block times, slots and movement messages', ...embed(times)),
      section('arrival', 'Arrival', 'Landing rate, approach analysis, passengers and economics', ...embed(landing)),
      section('crew', 'Crew & aircraft', 'Crew, safety reports and aircraft faults', h('div', { class: 'grid' }, crewCard(), safetyCard(), faultsCard())),
      section('logbook', 'Logbook', 'Your closed flights', h('div', { class: 'grid' }, historyCard())));
    times.tick?.();
    stopWatch = watchSections(root);
  },
  unmount() { stopWatch?.(); stopWatch = null; },
  tick() { times.tick?.(); },
  live() {
    const nowEl = document.getElementById('now-card');
    if (nowEl && !nowEl.contains(document.activeElement)) nowEl.replaceWith(nowCard());
  },
};
let stopWatch = null;
