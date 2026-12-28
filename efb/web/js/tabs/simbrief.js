// SimBrief: the flight plan at a glance. Route, distance, times, level and fuel over the globe, then the three
// airports with their runways and the aircraft and load. Import or replace the plan from here.
import { S, h, num, fmtT, fmtDur, fmtW, fmtAlt } from '../core.js';

let tab = 'summary';
import { loadLatestSimbrief, newFromSimbrief } from '../actions.js';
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

// The flight plan: every fix of the SimBrief plan with its airway, height, distances, time and planned fuel.
function planTable(f) {
  let cum = 0;
  const rows = (f.navlog || []).map(x => { cum += Number.isFinite(x.distNm) ? x.distNm : 0; return { x, cum }; });
  return h('div', { class: 'card sb-plan' },
    h('h3', null, 'Flight plan', h('span', { class: 'spacer' }), h('small', null, `${rows.length} fixes, ${num(cum)} NM`)),
    h('div', { class: 'sb-plan-route' }, f.route || 'Direct'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'tbl sb-tbl' },
      h('thead', null, h('tr', null, ['Fix', 'Airway', 'Altitude', 'Leg', 'Total', 'Time', 'Planned fuel'].map((t, i) => h('th', { class: i > 1 ? 'r' : '' }, t)))),
      h('tbody', null, h('tr', null, h('td', null, h('b', null, f.dep)), h('td', { class: 'muted' }, f.depRwy ? 'Runway ' + f.depRwy : ''), h('td', { class: 'r' }, '0 ft'), h('td', { class: 'r' }, '--'), h('td', { class: 'r' }, '0'), h('td', { class: 'r' }, '0:00'), h('td', { class: 'r' }, fmtW(f.fuel.planTakeoff))),
        rows.map(({ x, cum }) => h('tr', { class: x.ata ? 'passed' : '' },
          h('td', null, h('b', null, x.ident), (x.type === 'toc' || x.type === 'tod') && h('span', { class: 'tag' }, x.type === 'toc' ? 'Top of climb' : 'Top of descent')),
          h('td', { class: 'muted' }, x.via || ''),
          h('td', { class: 'r' }, x.planAlt != null ? (x.planAlt >= 18000 ? 'FL' + Math.round(x.planAlt / 100) : fmtAlt(x.planAlt)) : '--'),
          h('td', { class: 'r' }, x.distNm != null ? num(x.distNm) : '--'), h('td', { class: 'r' }, num(cum)),
          h('td', { class: 'r' }, x.planT != null ? fmtDur(x.planT * 1000) : '--'), h('td', { class: 'r' }, fmtW(x.planFob))))))));
}

export default { deps: ['flight', 'settings'], render(el) { render(el); loadLand().then(() => { if (el.isConnected) render(el); }); } };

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
