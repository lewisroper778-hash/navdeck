// SimBrief: the flight plan at a glance. Route, distance, times, level and fuel over the globe, then the three
// airports with their runways and the aircraft and load. Import or replace the plan from here.
import { S, h, num, fmtT, fmtDur, fmtW, fmtAlt } from '../core.js';

let tab = 'summary';
import { loadLatestSimbrief, newFromSimbrief } from '../actions.js';
import { globeSvg, loadLand } from '../globe.js';
import { aircraftName } from '../aircraft-types.js';
import { newPlanChip } from './dash.js';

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
      [['summary', 'Summary'], ['plan', 'Flight plan']].map(([k, l]) => h('a', { href: '#simbrief', class: tab === k ? 'on' : '', onclick: e => { e.preventDefault(); tab = k; render(el); } }, l)),
      [['Fuel and weights', '#preflight/loads'], ['Weather', '#weather'], ['Charts', '#charts']].map(([l, href]) => h('a', { href }, l))),
    tab === 'plan' ? planTable(f) : [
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
