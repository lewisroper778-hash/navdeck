// Flight: everything for the sector on one page, in the order it is flown.
// Boarding pass and "Now", loads, takeoff and times, arrival (landing), crew and aircraft, logbook.
import { S, h, fmtT, fmtW, fmtDur, fmtDate, diffMs, push, del, api, nowIso, flightTitle, now, fmtAlt } from '../core.js';
import { exportLogbook, importLogbook } from '../logbook-io.js';
import { starsText, delayText, money } from '../scores.js';
import { newFromSimbrief, newBlank, signAndClose, exportPdf } from '../actions.js';
import { modal, confirmBox, toast, rateRating, rateClass } from '../widgets.js';
import { CREW_ROLES } from '../data.js';
import { safetyType, requiredReports } from '../safety-types.js';
import { openReport, continueReport } from './safety.js';
import { chooseFlaps } from '../flaps.js';
import { flightProgress } from '../progress.js';
import { flightPhases, phaseLabel } from '../phase.js';
import { routeMap } from '../route-map.js';
import { pfd, ndInfo, mcdu } from '../flight-deck.js';
import { chatBubble } from '../landing-chat.js';
import { weatherCard } from '../weather.js';
import { airlineOf, airlineLogoImg, activeProfile } from '../airlines.js';
import { embed, section, sectionBar, watchSections } from '../sections.js';
import loads from './loads.js';
import times from './times.js';
import landing from './landing.js';

function startCard() {
  return h('div', { class: 'card c12 start-card' },
    h('h3', null, 'No flight loaded'),
    h('div', { class: 'stack' },
      h('p', { class: 'muted' }, 'Import your flight plan on the Pilot page (or here). NAVDECK EFB fills the NavLog, fuel plan, loads and times, and opens Pre-flight. Once the simulator is connected, block times, waypoint times and fuel on board are recorded automatically.'),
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
    h('h3', null, h('span', { class: 'now-k' }, 'Now'), title, h('span', { class: 'spacer' }), hint && h('small', { class: 'muted' }, hint)),
    h('div', { class: 'kv' }, cells),
    t.on && chatBubble(f),
    !f.closed && trackingRow());
}

// What the automatic tracking is doing right now, with a way to correct it.
const WAITING = ['Waiting for pushback or taxi', 'Taxiing out, waiting for take-off', 'Airborne, waiting for the landing', 'Landed, waiting for on blocks', 'On blocks'];
const NO_SIM = {
  sim: 'can’t find the simulator. Start MSFS and it connects by itself.',
  fsuipc: 'FSUIPC7 isn’t answering. Start FSUIPC7, or choose Automatic under Settings, Simulator connection.',
  loading: 'connected to the simulator, waiting for your flight to load.',
};
function trackingRow() {
  const sim = S.sim;
  const state = !sim.connected ? ['off', sim.hostLost ? 'The EFB host on the PC is not reachable' : 'Not tracking: ' + (NO_SIM[sim.waiting] || NO_SIM.sim)]
    : ['on', WAITING[sim.stage ?? 0] || WAITING[0]];
  return h('div', { class: 'track-row ' + state[0] },
    h('span', { class: 'track-dot' }),
    h('span', null, sim.connected && h('b', null, 'Tracking  '), state[1]),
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

// The top of the page: the flight deck. PFD, ND (the route with the aircraft live on it) and MCDU side by side,
// with the phases of the flight along the bottom.
let moveAircraft = null;
function hero() {
  const f = S.flight;
  const air = airlineOf(f), prof = activeProfile();
  const ph = flightPhases(f);
  const map = routeMap(f, S.sim, flightProgress(f), { w: 460, h: 330 });
  moveAircraft = map.move;
  const date = new Date(f.times.std || f.created || Date.now());
  return h('section', { class: 'c12 hero' + (f.closed ? ' closed' : ''), id: 'hero' },
    h('div', { class: 'hero-head' },
      h('span', { class: 'hero-logo' }, airlineLogoImg(f, prof, S.settings, h)),
      h('div', { class: 'hero-title' }, h('b', null, prof?.name || air?.name || 'NAVDECK EFB'),
        h('span', null, [f.flightNo || f.callsign, date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }),
          f.callsign && f.flightNo && f.callsign !== f.flightNo ? 'callsign ' + f.callsign : null].filter(Boolean).join(' · '))),
      h('div', { class: 'spacer' }),
      h('span', { class: 'sr-only' }, flightTitle(f))),
    h('div', { class: 'deck-units' },
      pfd(f, S.sim),
      h('div', { class: 'du du-nd' }, map.el, ndInfo(f, S.sim)),
      mcdu(f)),
    h('ol', { class: 'phase-rail' + (ph.closed ? ' closed' : ''), id: 'phase-bar', 'aria-label': 'Phases of the flight' }, ph.list.map((p, i) =>
      h('li', { class: ph.closed || i < ph.cur ? 'done' : i === ph.cur ? 'now' : '', 'aria-current': !ph.closed && i === ph.cur ? 'step' : null },
        h('i'), h('b', null, p.label), h('small', null, p.at ? fmtT(p.at) + 'z' : i < ph.cur || ph.closed ? 'Done' : i === ph.cur ? 'Now' : '\u00a0')))));
}

// ---------------------------------------------------------------- the Fly pages, one for each phase of the flight
// Pre-flight, Departure, Cruise (the NavLog page), Descent and Arrival. Each starts with the flight deck and "Now",
// followed only by what that phase needs. The EFB opens the right one by itself as the flight goes on.
export function phasePageFor(f = S.flight) {
  const t = f?.times || {};
  const nav = f?.navlog || [];
  if (!f?.dep) return 'preflight';
  if (f.closed || t.on) return 'arrival';
  if (nav.find(x => x.type === 'tod')?.ata) return 'descent';
  if (nav.find(x => x.type === 'toc')?.ata) return 'navlog';
  if (t.out || t.off) return 'departure';
  return 'preflight';
}

// "Now" at the top of every phase page (also used by the Cruise page). The flight deck has a page of its own: Live.
export function deckTop() {
  const f = S.flight;
  return h('div', { class: 'grid deck-top' }, f.closed ? null : nowCard());
}
export function deckLive(sim) {
  const nowEl = document.getElementById('now-card');
  if (nowEl && !nowEl.contains(document.activeElement)) nowEl.replaceWith(nowCard());
  moveAircraft?.(sim);
  document.getElementById('du-pfd')?.replaceWith(pfd(S.flight, sim));
  document.getElementById('nd-info')?.replaceWith(ndInfo(S.flight, sim));
}

function banners(f) {
  const needReason = f.goArounds.some(g => !g.reason);
  return [
    f.closed && h('div', { class: 'banner b-good' }, h('div', null, h('b', null, 'Flight closed. '), `Signed by ${f.closed.name} at ${fmtT(f.closed.time)}z.`), h('div', { class: 'spacer' }), h('a', { class: 'btn small', href: '#report' }, 'Open journey log')),
    !f.closed && needReason && h('div', { class: 'banner' }, h('div', null, h('b', null, (() => { const open = f.goArounds.filter(g => !g.reason); const tg = open.some(g => g.kind === 'touch-and-go'), ga = open.some(g => g.kind !== 'touch-and-go'); return (ga && tg ? 'Go-around and touch-and-go detected. ' : tg ? 'Touch-and-go detected. ' : 'Go-around detected. '); })()), 'The reason must be entered before the flight can be signed and closed.'), h('div', { class: 'spacer' }), h('button', { class: 'btn small', onclick: signAndClose }, 'Enter reason')),
    f.diversion && h('div', { class: 'banner b-bad' }, h('div', null, h('b', null, `Diverted to ${f.diversion.to}. `), `${fmtT(f.diversion.time)}z  ${f.diversion.reason || ''}`)),
  ];
}

const reimport = () => h('button', { class: 'btn small', onclick: newFromSimbrief }, 'Re-import flight plan');
const PAGES = {
  preflight: {
    title: 'Pre-flight',
    bar: f => [['now', 'Now'], ['weather', 'Weather'], ['loads', 'Loads', f.load?.sheetSig ? { text: '✓', cls: 'good' } : null], ['times', 'Times & slots'], ['crew', 'Crew & aircraft']],
    actions: () => [reimport(), h('button', { class: 'btn small', onclick: newBlank }, 'New flight')],
    body: () => [
      section('weather', 'Weather', 'Departure, arrival and alternate, with the wind on your runway', h('div', { class: 'grid' }, weatherCard())),
      section('loads', 'Loads', 'Load sheet and LID, signed automatically at pushback', ...embed(loads)),
      section('times', 'Times & slots', 'Schedule, TSAT and CTOT, boarding', ...embed(times)),
      section('crew', 'Crew & aircraft', 'Crew on board and aircraft faults', h('div', { class: 'grid' }, crewCard(), safetyCard(), faultsCard()))],
  },
  departure: {
    title: 'Departure',
    bar: () => [['now', 'Now'], ['times', 'Take-off & times'], ['weather', 'Weather'], ['faults', 'Aircraft']],
    actions: () => [],
    body: () => [
      section('times', 'Take-off & times', 'Off blocks, take-off and the movement message', ...embed(times)),
      section('weather', 'Weather', 'Departure, arrival and alternate', h('div', { class: 'grid' }, weatherCard())),
      section('faults', 'Aircraft', 'Faults shown by the aircraft or reported by the crew', h('div', { class: 'grid' }, faultsCard()))],
  },
  descent: {
    title: 'Descent',
    bar: () => [['now', 'Now'], ['weather', 'Arrival weather'], ['faults', 'Aircraft']],
    actions: () => [h('a', { class: 'btn small', href: '#navlog' }, 'NavLog')],
    body: () => [
      section('weather', 'Arrival weather', 'Destination and alternate, with the wind on your runway', h('div', { class: 'grid' }, weatherCard())),
      section('faults', 'Aircraft', 'Faults shown by the aircraft or reported by the crew', h('div', { class: 'grid' }, faultsCard()))],
  },
  arrival: {
    title: 'Arrival',
    bar: f => [['now', 'Now'], ['landing', 'Landing', f.goArounds.some(g => !g.reason) ? { text: '!', cls: 'bad' } : f.times.on ? { text: '✓', cls: 'good' } : null],
      ['times', 'Block times'], ['crew', 'Reports', requiredReports(f, S.safety?.reports, S.settings).some(x => !x.done) ? { text: '!', cls: 'bad' } : null]],
    actions: f => [f.closed ? h('button', { class: 'btn small primary', onclick: () => exportPdf(f.id) }, 'Export PDF')
      : h('button', { class: 'btn small primary', onclick: signAndClose }, 'Sign and close flight')],
    body: () => [
      section('landing', 'Landing', 'Landing rate, approach analysis and go-arounds', ...embed(landing)),
      section('times', 'Block times', 'On blocks, punctuality and the arrival message', ...embed(times)),
      section('crew', 'Reports', 'Safety reports, crew and aircraft faults', h('div', { class: 'grid' }, safetyCard(), crewCard(), faultsCard()))],
  },
};

// Live: the flight deck on a page of its own. PFD, ND and MCDU,
// the phases of the flight, and what matters now.
export const deck = {
  deps: ['flight', 'settings', 'history', 'safety'],
  render(root) {
    const f = S.flight;
    if (!f.dep) { root.append(h('div', { class: 'page-head' }, h('h2', null, 'Live')), h('div', { class: 'grid' }, startCard())); return; }
    root.append(h('div', { class: 'grid live-deck' }, hero(), !f.closed && nowCard()));
  },
  live: deckLive,
};

let stopWatch = null;
function phasePage(id) {
  const P = PAGES[id];
  return {
    deps: ['flight', 'settings', 'history', 'safety'],
    render(root) {
      const f = S.flight;
      stopWatch?.();
      if (!f.dep) {
        root.append(h('div', { class: 'page-head' }, h('h2', null, P.title)), h('div', { class: 'grid' }, startCard()));
        return;
      }
      root.append(
        sectionBar(id, P.bar(f), ...P.actions(f)),
        banners(f),
        section('now', null, null, deckTop()),
        P.body());
      times.tick?.();
      stopWatch = watchSections(root);
    },
    unmount() { stopWatch?.(); stopWatch = null; },
    tick() { times.tick?.(); },
    live: deckLive,
  };
}
export const preflight = phasePage('preflight');
export const departure = phasePage('departure');
export const descent = phasePage('descent');
export const arrival = phasePage('arrival');
export { historyCard, faultsCard };
