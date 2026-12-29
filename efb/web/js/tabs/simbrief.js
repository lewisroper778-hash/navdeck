// SimBrief: the flight plan at a glance. Route, distance, times, level and fuel over the globe, then the three
// airports with their runways and the aircraft and load. Import or replace the plan from here.
import { S, h, num, fmtT, fmtDur, fmtW, fmtSignedW, fmtAlt, wUnit } from '../core.js';

let tab = 'summary';
import { loadLatestSimbrief, newFromSimbrief, editTime, editWeight } from '../actions.js';
import { navTimes } from './navlog.js';
import { globeSvg, loadLand } from '../globe.js';
import { aircraftName } from '../aircraft-types.js';
import { newPlanChip } from './dash.js';
import { weatherCard } from '../weather.js';
import { openCharts } from './charts.js';

const z = iso => (iso ? fmtT(iso) + 'Z' : '--');
const stat = (k, v, u) => h('div', { class: 'ds-stat' }, h('span', null, k), h('b', null, v ?? '--', u && h('small', null, ' ' + u)));

function airport(kind, code, name, rwy, right, rightSub) {
  return h('div', { class: 'card sb-apt' },
    h('div', { class: 'sb-apt-top' }, h('span', null, kind), rwy && h('span', { class: 'tag accent' }, 'Runway ' + rwy)),
    h('div', { class: 'sb-apt-mid' }, h('b', null, code || '----'), h('div', { class: 'r' }, h('b', { class: 'v' }, right), h('small', null, rightSub))),
    h('small', { class: 'muted' }, name || ''));
}

function render(el) {
  const f = S.flight, t = f.times, fu = f.fuel, p = f.plan || {};
  if (!f.dep) {
    el.replaceChildren(h('div', { class: 'page-head' }, h('h2', null, 'SimBrief'), h('p', { class: 'sub' }, 'No flight plan loaded yet.')),
      h('div', { class: 'card sb-empty' }, h('h3', null, 'Import your flight plan'),
        h('p', { class: 'muted' }, S.settings.simbriefUser ? `Loads the latest plan for ${S.settings.simbriefUser}.` : 'Add your SimBrief username, or open a downloaded plan file.'),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => (S.settings.simbriefUser ? loadLatestSimbrief() : newFromSimbrief()) }, 'Import from SimBrief'),
          h('button', { class: 'btn', onclick: newFromSimbrief }, 'Other options'))));
    return;
  }
  const blockMin = t.planBlockMin, airMin = t.planAirMin;
  const pax = f.load?.final?.pax ?? f.load?.booked ?? p.pax;
  el.replaceChildren(
    h('div', { class: 'page-head' }, h('h2', null, f.callsign || f.flightNo || 'Flight plan'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn primary', onclick: loadLatestSimbrief }, 'Import from SimBrief'),
      h('button', { class: 'btn', onclick: newFromSimbrief }, 'Other options'),
      newPlanChip(),
      h('p', { class: 'sub' }, `${f.depName || f.dep} to ${f.arrName || f.arr}.${t.std ? ' Scheduled off blocks ' + z(t.std) + '.' : ''}`)),
    h('nav', { class: 'sb-tabs' },
      [['summary', 'Summary'], ['plan', 'Flight plan'], ['fuel', 'Fuel and weights'], ['wx', 'Weather'], ['charts', 'Charts']].map(([k, l]) => h('a', { href: '#simbrief', class: tab === k ? 'on' : '', onclick: e => { e.preventDefault(); tab = k; render(el); } }, l))),
    tab === 'plan' ? planTable(f) : tab === 'fuel' ? fuelTab(f) : tab === 'wx' ? weatherCard() : tab === 'charts' ? chartsTab(f) : [
    h('section', { class: 'card sb-hero' },
      h('div', { class: 'ds-globe', html: globeSvg(f, S.sim, [], { w: 1200, h: 470, maxR: 1.5, lift: 45, cxk: 0.8 }) }),
      h('div', { class: 'sb-front' },
        h('div', { class: 'ds-route' },
          h('div', null, h('b', null, f.dep), h('span', null, f.depName), h('small', null, z(t.std))),
          h('div', { class: 'ds-line' }, h('b', { style: { left: '50%' } }, '✈')),
          h('div', { class: 'r' }, h('b', null, f.arr), h('span', null, f.arrName), h('small', null, z(t.sta)))),
        h('div', { class: 'sb-route' }, h('span', null, 'Route'), h('p', null, f.route || 'Direct')),
        h('div', { class: 'ds-stats sb-stats' },
          stat('Distance', num(f.distanceNm), 'NM'), stat('Flight time', airMin != null ? fmtDur(airMin * 60000) : '--'),
          stat('Level', f.cruiseFl || '--'), stat('Cost index', f.costIndex || '--'), stat('Block fuel', fmtW(fu.planRamp))))),
    h('div', { class: 'sb-apts' },
      airport('Departure', f.dep, f.depName, f.depRwy, z(t.std), 'off blocks'),
      airport('Arrival', f.arr, f.arrName, f.arrRwy, z(t.sta), 'on blocks'),
      airport('Alternate', f.altn, f.altnName, null, fmtW(fu.planAltn), 'fuel to divert')),
    h('div', { class: 'card' }, h('h3', null, 'Aircraft and load'),
      h('div', { class: 'kv' },
        h('div', null, h('span', null, 'Type'), h('b', null, aircraftName(f.type) || f.type || '--')),
        h('div', null, h('span', null, 'Registration'), h('b', null, f.reg || '--')),
        h('div', null, h('span', null, 'Passengers'), h('b', null, pax != null ? num(pax) : '--')),
        h('div', null, h('span', null, 'Take-off weight'), h('b', null, fmtW(p.estTow))),
        h('div', null, h('span', null, 'Landing weight'), h('b', null, fmtW(p.estLdw))),
        h('div', null, h('span', null, 'Trip fuel'), h('b', null, fmtW(fu.planTrip))),
        h('div', null, h('span', null, 'Block time'), h('b', null, blockMin != null ? fmtDur(blockMin * 60000) : '--'))))]);
}

// A value the flight log fills in by itself; tap it to correct it or to enter one that is missing.
const logged = (f, value, auto, edit) => (f.closed ? value ?? '--' : h('button', { class: 'tap' + (value == null ? '' : auto ? ' auto' : ' set'), onclick: edit }, value ?? '--'));
const minsLate = (actual, plan) => (actual && plan ? Math.round((Date.parse(actual) - Date.parse(plan)) / 60000) : null);
const lateText = m => (m == null ? '' : m === 0 ? 'on time' : `${m > 0 ? '+' : '−'}${Math.abs(m)} min`);
const fuelDiff = (fob, plan) => (fob == null || plan == null ? '' : h('span', { class: fob >= plan ? 'good' : 'bad' }, fmtSignedW(fob - plan)));

// Off blocks, take-off, landing and on blocks: planned against logged, with the fuel on board at each.
function timesCard(f) {
  const t = f.times, fu = f.fuel, taxi = fu.planTaxi ?? null;
  const at = (iso, min) => (iso && min != null ? new Date(Date.parse(iso) + min * 60000).toISOString() : null);
  const planIn = t.sta || at(t.std, t.planBlockMin);
  const rows = [['Off blocks', 'out', t.std, fu.planRamp], ['Take-off', 'off', null, fu.planTakeoff ?? (fu.planRamp != null && taxi != null ? fu.planRamp - taxi : null)],
    ['Landing', 'on', at(t.off, t.planAirMin), fu.planLanding], ['On blocks', 'in', planIn, null]];
  return h('div', { class: 'card sb-plan' }, h('h3', null, 'Times and fuel'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'tbl sb-tbl sb-times' },
      h('thead', null, h('tr', null, ['', 'Planned time', 'Actual time', '', 'Planned fuel', 'Actual fuel', ''].map((x, i) => h('th', { class: i ? 'r' : '' }, x)))),
      h('tbody', null, rows.map(([name, k, plan, planFuel]) => { const late = minsLate(t[k], plan);
        return h('tr', { 'data-k': k }, h('td', null, h('b', null, name)), h('td', { class: 'r muted' }, z(plan)),
          h('td', { class: 'r' }, logged(f, t[k] ? z(t[k]) : null, true, () => editTime(name, ['times', k], t[k], plan))),
          h('td', { class: 'r sb-d ' + (late > 2 ? 'warn' : 'muted') }, lateText(late)),
          h('td', { class: 'r muted' }, fmtW(planFuel)), h('td', { class: 'r' }, logged(f, fu[k] != null ? fmtW(fu[k]) : null, true, () => editWeight('Fuel at ' + name.toLowerCase(), ['fuel', k], fu[k]))),
          h('td', { class: 'r sb-d' }, fuelDiff(fu[k], planFuel))); })))));
}

const level = ft => (ft == null ? '--' : ft >= 18000 ? 'FL' + Math.round(ft / 100) : fmtAlt(ft));

// The flight plan and the flight log in one: every fix with its airway, distances, and the planned altitude, time and
// fuel next to what was flown. The host fills the actual values in as each fix is passed.
function planTable(f) {
  let cum = 0;
  const times = navTimes(f), nav = f.navlog || [], next = f.times.on ? -1 : nav.findIndex(x => !x.ata);
  const rows = nav.map((x, i) => { cum += Number.isFinite(x.distNm) ? x.distNm : 0; return { x, i, cum, t: times[i] }; });
  const passed = nav.filter(x => x.ata).length;
  const pair = (l, cls = '') => h('th', { colspan: 2, class: 'c ' + cls }, l);
  return [timesCard(f), h('div', { class: 'card sb-plan' },
    h('h3', null, 'Flight plan', h('span', { class: 'spacer' }), h('small', { id: 'sb-next' }, `${rows.length} fixes, ${num(cum)} NM`)),
    h('div', { class: 'sb-plan-route' }, f.route || 'Direct'),
    h('p', { class: 'muted sb-plan-note' }, f.closed ? `${passed} of ${rows.length} fixes logged on this flight.`
      : passed ? 'Time, fuel and altitude are logged as you pass each fix. Tap a value to change it.' : 'Actual times, fuel and altitudes fill in by themselves after take-off, as you pass each fix.'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'tbl sb-tbl sb-log' },
      h('thead', null,
        h('tr', { class: 'sb-group' }, h('th', { colspan: 4 }), pair('Altitude', 'g'), h('th', { colspan: 3, class: 'c g' }, 'Time'), h('th', { colspan: 3, class: 'c g' }, 'Fuel on board')),
        h('tr', null, [['Fix'], ['Airway'], ['Leg', 'r'], ['Total', 'r'], ['Planned', 'r g'], ['Actual', 'r'], ['Planned', 'r g'], ['Actual', 'r'], ['', 'r'], ['Planned', 'r g'], ['Actual', 'r'], ['', 'r']].map(([x, c]) => h('th', { class: c || '' }, x)))),
      h('tbody', null, h('tr', { class: f.times.off ? 'passed' : '' }, h('td', null, h('b', null, f.dep)), h('td', { class: 'muted' }, f.depRwy ? 'Runway ' + f.depRwy : ''), h('td', { class: 'r' }, '--'), h('td', { class: 'r' }, '0'),
        h('td', { class: 'r g' }, ''), h('td', { class: 'r' }, ''), h('td', { class: 'r g muted' }, f.times.off ? '' : '0:00'), h('td', { class: 'r' }, f.times.off ? z(f.times.off) : '--'), h('td'),
        h('td', { class: 'r g muted' }, fmtW(f.fuel.planTakeoff, false)), h('td', { class: 'r' }, fmtW(f.fuel.off, false)), h('td', { class: 'r sb-d' }, fuelDiff(f.fuel.off, f.fuel.planTakeoff))),
        rows.map(({ x, i, cum, t }) => { const late = minsLate(x.ata, t.plan);
          return h('tr', { class: (x.ata ? 'passed' : '') + (i === next ? ' next' : ''), 'data-fix': x.ident },
            h('td', null, h('b', null, x.ident), (x.type === 'toc' || x.type === 'tod') && h('span', { class: 'tag' }, x.type === 'toc' ? 'Top of climb' : 'Top of descent'), i === next && f.times.off && h('span', { class: 'tag accent' }, 'Next')),
            h('td', { class: 'muted' }, x.via || ''), h('td', { class: 'r' }, x.distNm != null ? num(x.distNm) : '--'), h('td', { class: 'r' }, num(cum)),
            h('td', { class: 'r g muted' }, level(x.planAlt)), h('td', { class: 'r act' }, x.ata ? level(x.alt) : '--'),
            h('td', { class: 'r g muted' }, t.plan ? z(t.plan) : x.planT != null ? '+' + fmtDur(x.planT * 1000) : '--'),
            h('td', { class: 'r act' }, x.ata || !t.est ? logged(f, x.ata ? z(x.ata) : null, x.auto, () => editTime(`Time at ${x.ident}`, ['navlog', i, 'ata'], x.ata, t.est || t.plan)) : h('span', { class: 'muted', title: 'Estimated' }, 'est ' + z(t.est))),
            h('td', { class: 'r sb-d ' + (late > 2 ? 'warn' : 'muted') }, lateText(late)),
            h('td', { class: 'r g muted' }, fmtW(x.planFob, false)),
            h('td', { class: 'r act' }, logged(f, x.fob != null ? fmtW(x.fob, false) : null, x.auto, () => editWeight(`Fuel at ${x.ident}`, ['navlog', i, 'fob'], x.fob))),
            h('td', { class: 'r sb-d' }, fuelDiff(x.fob, x.planFob))); })))),
    h('p', { class: 'muted sb-plan-note' }, `Fuel in ${wUnit()}.`))];
}

// The next fix and how far it is, while flying
function live(sim) {
  const el = document.getElementById('sb-next'), f = S.flight;
  const next = (f.navlog || []).find(x => !x.ata);
  if (el && next && sim?.connected && sim.stage === 2 && sim.nextDistNm != null) el.textContent = `Next: ${next.ident}, ${num(sim.nextDistNm)} NM to go`;
}

export default { deps: ['flight', 'settings'], live, render(el) { render(el); loadLand().then(() => { if (el.isConnected) render(el); }); } };

// Fuel and weights from the plan: the fuel figures, then the weights against their limits.
function fuelTab(f) {
  const fu = f.fuel, p = f.plan || {};
  const row = (k, v, note) => h('tr', null, h('td', null, k), h('td', { class: 'r' }, h('b', null, v)), h('td', { class: 'muted' }, note || ''));
  const wt = (k, est, max) => h('tr', null, h('td', null, k), h('td', { class: 'r' }, h('b', null, fmtW(est))), h('td', { class: 'r' }, fmtW(max)),
    h('td', null, est != null && max ? h('div', { class: 'sb-bar' + (est > max ? ' over' : '') }, h('i', { style: { width: Math.min(100, est / max * 100) + '%' } })) : ''),
    h('td', { class: 'r ' + (est > max ? 'bad' : 'muted') }, est != null && max ? (est > max ? 'over by ' + fmtW(est - max) : fmtW(max - est) + ' spare') : ''));
  const pax = f.load?.final?.pax ?? f.load?.booked ?? p.pax;
  return h('div', { class: 'sb-two' },
    h('div', { class: 'card' }, h('h3', null, 'Fuel'),
      h('table', { class: 'tbl sb-tbl' }, h('tbody', null,
        row('Taxi', fmtW(fu.planTaxi)), row('Trip', fmtW(fu.planTrip), `${f.dep} to ${f.arr}`), row('Alternate', fmtW(fu.planAltn), f.altn ? 'to ' + f.altn : ''),
        row('Final reserve', fmtW(fu.planReserve)), row('Take-off fuel', fmtW(fu.planTakeoff)), row('Block fuel', fmtW(fu.planRamp), 'at the gate'),
        row('Landing fuel', fmtW(fu.planLanding), 'planned on arrival')))),
    h('div', { class: 'card' }, h('h3', null, 'Weights', h('span', { class: 'spacer' }), h('small', null, pax != null ? `${num(pax)} passengers, ${num(p.cargo || 0)} kg cargo` : '')),
      h('table', { class: 'tbl sb-tbl' }, h('thead', null, h('tr', null, ['', 'Planned', 'Maximum', '', ''].map(t => h('th', { class: t ? 'r' : '' }, t)))),
        h('tbody', null, h('tr', null, h('td', null, 'Empty weight'), h('td', { class: 'r' }, h('b', null, fmtW(p.oew))), h('td'), h('td'), h('td')),
          wt('Zero fuel weight', p.estZfw, p.maxZfw), wt('Take-off weight', p.estTow, p.maxTow), wt('Landing weight', p.estLdw, p.maxLdw))),
      h('p', { class: 'muted', style: { marginTop: '12px' } }, 'From your SimBrief plan. The final load sheet is signed at pushback in Flight Centre.')));
}

// Charts for each airport of the plan, from ChartFox.
function chartsTab(f) {
  const apts = [['Departure', f.dep, f.depName, f.depRwy], ['Arrival', f.arr, f.arrName, f.arrRwy], ['Alternate', f.altn, f.altnName]].filter(a => a[1]);
  return h('div', { class: 'sb-apts' }, apts.map(([kind, code, name, rwy]) => h('div', { class: 'card ch-apt' },
    h('div', { class: 'sb-apt-top' }, h('span', null, kind), rwy && h('span', { class: 'tag accent' }, 'Runway ' + rwy)),
    h('div', { class: 'sb-apt-mid' }, h('b', null, code)), h('small', { class: 'muted' }, name || ''),
    h('div', { class: 'row', style: { marginTop: '16px' } }, h('button', { class: 'btn primary', onclick: () => openCharts(code) }, 'Open charts')))));
}
