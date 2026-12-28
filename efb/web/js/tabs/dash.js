// Dashboard: the flight now, over a globe with the route and the other NAVDECK pilots; your totals; block hours
// by month; the last flights with their scores. With no flight loaded it invites you to import one.
import { S, h, num, fmtT, fmtDur, diffMs, fmtW, fmtAlt } from '../core.js';
import { career } from '../career.js';
import { globeSvg, loadLand } from '../globe.js';
import { trafficNow, trafficCount } from '../traffic.js';
import { navTimes } from './navlog.js';
import { phaseLabel } from '../phase.js';
import { loadLatestSimbrief } from '../actions.js';
import { aircraftName } from '../aircraft-types.js';
import { flightProgress } from '../progress.js';

let root = null, heroMap = null, lastGlobe = 0;
// the Earth seen from orbit: its curve across the top right, the flight on its face
const GLOBE = { w: 1200, h: 520, maxR: 1.5, lift: 45, cxk: 0.8 };

const z = iso => (iso ? fmtT(iso) + 'Z' : '--');
const unit = (v, u) => [v, u && h('small', null, ' ' + u)];
const stat = (k, v, u) => h('div', { class: 'ds-stat' }, h('span', null, k), h('b', null, unit(v, u)));

// The score ring on each flight: the approach score, or one from the landing rate when there is none.
export function flightScore(f) {
  if (Number.isFinite(f.approachScore)) return Math.round(f.approachScore);
  if (!Number.isFinite(f.rate)) return null;
  const r = Math.abs(f.rate);
  return Math.max(40, Math.round(100 - Math.max(0, r - 200) / 8));
}
export function scoreRing(score) {
  const s = Number.isFinite(score) ? score : null;
  const cls = s == null ? '' : s >= 90 ? 'good' : s >= 75 ? 'info' : 'warn';
  return h('span', { class: 'ring ' + cls, title: s == null ? 'No score' : 'Score ' + s + ' of 100' }, s == null ? '--' : String(s));
}

function headline(f) {
  if (!f.dep) return ['Ready when you are', 'Import your SimBrief plan to start a flight.'];
  const to = f.arrName ? f.arrName.split(/[-–,]/)[0].trim() : f.arr;
  const phase = phaseLabel(f);
  const words = { 'At the gate': 'Ready at the gate for', 'Taxi out': 'Taxiing out for', Climb: 'Climbing out to', Cruise: 'Cruising to', Descent: 'Descending into', Approach: 'On approach to', 'Taxi in': 'Taxiing in at', 'On blocks': 'Arrived at' };
  const lead = f.closed ? 'Flight closed at' : f.diversion ? 'Diverting to' : (words[phase] || 'Flying to');
  return [`${lead} ${f.diversion?.to || to}`, [f.callsign || f.flightNo, aircraftName(f.type) || f.type, f.reg].filter(Boolean).join(', ')];
}

// Distance to go: to the next fix, then the legs after it.
export function toGo(f, s) {
  const nav = f.navlog || [], i = nav.findIndex(x => !x.ata);
  if (i < 0) return null;
  const rest = nav.slice(i + 1).reduce((a, x) => a + (Number.isFinite(x.distNm) ? x.distNm : 0), 0);
  return (Number.isFinite(s.nextDistNm) ? s.nextDistNm : (nav[i].distNm || 0)) + rest;
}

// A newer SimBrief plan than the one loaded (found by the app every few minutes, not while flying).
export function newPlanChip() {
  const p = S.newPlan;
  if (!p || p.id === S.flight.ofpId) return null;
  return h('span', { class: 'ds-chip plan' }, p.text, h('button', { class: 'btn small primary', onclick: () => { S.newPlan = null; loadLatestSimbrief(); } }, 'Load it'),
    h('button', { class: 'btn small', onclick: e => { S.newPlan = { ...p, id: S.flight.ofpId }; e.currentTarget.parentElement.remove(); } }, 'Not now'));
}

function hero() {
  const f = S.flight, s = S.sim, t = f.times;
  const [title, sub] = headline(f);
  const times = navTimes(f), dest = times[times.length - 1];
  const live = s.connected && s.hasPosition && !s.onGround && !f.closed;
  const togo = live ? toGo(f, s) : null;
  const nextLeft = dest?.est ? Math.max(0, Date.parse(dest.est) - Date.now()) : null;
  const stats = f.dep ? [
    togo != null && stat('To go', num(togo), 'NM'),
    live && nextLeft != null && stat('Time left', fmtDur(nextLeft)),
    stat(live ? 'Level' : 'Cruise', live ? (s.altFt > 17500 ? 'FL' + String(Math.round(s.altFt / 100)).padStart(3, '0') : fmtAlt(Math.round(s.altFt / 10) * 10)) : (f.cruiseFl || '--')),
    stat(live ? 'Ground speed' : 'Distance', live ? num(s.gsKt) : num(f.distanceNm), live ? 'kt' : 'NM'),
    stat(live ? 'Fuel on board' : 'Block fuel', fmtW(live ? s.fobKg : f.fuel.planRamp)),
  ].filter(Boolean) : [];
  const p = f.dep ? flightProgress(f) : 0;
  heroMap = h('div', { class: 'ds-globe', html: globeSvg(f, s, trafficNow(), GLOBE) });
  const n = trafficCount();
  return h('section', { class: 'ds-hero' },
    heroMap,
    h('div', { class: 'ds-chips' }, newPlanChip(), n > 0 && h('span', { class: 'ds-chip good' }, h('i'), `${n} NAVDECK pilot${n === 1 ? '' : 's'} flying now`)),
    h('div', { class: 'ds-front' },
      h('h1', null, title), h('p', { class: 'ds-sub' }, sub),
      f.dep && h('div', { class: 'ds-route' },
        h('div', null, h('b', null, f.dep), h('span', null, f.depName || ''), h('small', null, z(t.out || t.std) + (t.out ? ' off blocks' : ' scheduled'))),
        h('div', { class: 'ds-line' }, h('i', { style: { width: (p * 100) + '%' } }), h('b', { style: { left: (p * 100) + '%' } }, '✈')),
        h('div', { class: 'r' }, h('b', { class: f.diversion ? 'warn' : '' }, f.diversion?.to || f.arr), h('span', null, f.diversion ? 'Diversion' : (f.arrName || '')), h('small', null, z(t.in || dest?.est || t.sta) + (t.in ? ' on blocks' : ' estimate')))),
      stats.length > 0 && h('div', { class: 'ds-stats' }, stats),
      h('div', { class: 'ds-btns' },
        f.dep ? [h('a', { class: 'btn primary', href: '#map' }, 'Open the live map'), h('a', { class: 'btn', href: '#fc' }, 'Flight Centre'), h('a', { class: 'btn', href: '#charts' }, 'Charts')]
          : [h('button', { class: 'btn primary', onclick: () => loadLatestSimbrief() }, 'Import from SimBrief'), h('a', { class: 'btn', href: '#pilot' }, 'Profile')])));
}

function totals(c) {
  return h('section', { class: 'ds-totals' },
    stat('Flights', num(c.sectors)),
    stat('Block hours', fmtDur(c.hours * 3600000)),
    stat('Distance flown', num(c.distanceNm), 'NM'),
    stat('Average landing', c.avgRate != null ? '−' + num(c.avgRate) : '--', c.avgRate != null ? 'fpm' : ''),
    stat('Rank', c.rank?.name || '--'));
}

function blockHours(c) {
  const months = c.byMonth.length ? c.byMonth : [];
  const max = Math.max(1, ...months.map(m => m[1]));
  const name = k => new Date(k + '-01T00:00:00Z').toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  return h('div', { class: 'card ds-bars' }, h('h3', null, 'Block hours', h('span', { class: 'spacer' }), h('small', null, 'Last 12 months')),
    months.length ? h('div', { class: 'bars' }, months.map(([k, v]) => h('div', { class: 'bar', title: `${name(k)}: ${v.toFixed(1)} h` },
      h('i', { style: { height: Math.max(3, v / max * 100) + '%' } }), h('small', null, name(k)))))
      : h('p', { class: 'empty' }, 'Your block hours appear here after your first closed flight.'));
}

function recent(c) {
  const list = c.flights.slice(-5).reverse();
  return h('div', { class: 'card ds-recent' }, h('h3', null, 'Recent flights', h('span', { class: 'spacer' }), h('a', { class: 'link', href: '#logbook' }, 'All flights')),
    list.length ? list.map(f => h('div', { class: 'ds-row' },
      h('b', { class: 'rt' }, `${f.dep || '----'} → ${f.arr || '----'}`),
      h('div', null, aircraftName(f.type) || f.type || 'Aircraft', h('small', null, [f.flightNo, f.date && new Date(f.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })].filter(Boolean).join(', '))),
      h('div', { class: 'r' }, f.blockMs ? fmtDur(f.blockMs) : '--', h('small', null, 'block')),
      h('div', { class: 'r' + (f.rate >= 400 ? ' warn' : '') }, f.rate != null ? '−' + num(f.rate) : '--', h('small', null, 'fpm')),
      scoreRing(flightScore(f))))
      : h('p', { class: 'empty' }, 'No flights in the logbook yet.'));
}

function render(el) {
  root = el;
  const c = career(S.history);
  el.replaceChildren(h('div', { class: 'dash' }, hero(), totals(c), h('div', { class: 'ds-cards' }, blockHours(c), recent(c))));
}

export default {
  deps: ['flight', 'history', 'settings'],
  render(el) { render(el); loadLand().then(() => { if (root === el && el.isConnected) render(el); }); },
  live() { if (document.hidden || Date.now() - lastGlobe < 3000) return; lastGlobe = Date.now(); if (root?.isConnected && heroMap) heroMap.innerHTML = globeSvg(S.flight, S.sim, trafficNow(), GLOBE); },
  traffic() { if (root?.isConnected) render(root); },
};
