// Pilot: career totals, rank, records, landing history and badges, from the logbook.
// The community leaderboard sits at the bottom when it is set up.
import { S, h, num, fmtDate, fmtDur } from '../core.js';
import { career, RANKS } from '../career.js';
import { leaderboardSection } from '../leaderboard.js';
import { money, starsText } from '../scores.js';
import { newFromSimbrief } from '../actions.js';
import { flightProgress } from '../progress.js';
import { phaseLabel } from '../phase.js';
import { historyCard, phasePageFor } from './flight.js';
import { newBlank } from '../actions.js';

// The start page leads into flying: carry on with the loaded flight, or load the next one.
function goCard() {
  const f = S.flight;
  if (f.dep && !f.closed) {
    const p = (flightProgress(f) * 100).toFixed(1) + '%';
    return h('a', { class: 'card c12 go-card link-card', href: '#flight' },
      h('div', { class: 'go-route' }, h('b', null, f.dep),
        h('span', { class: 'fs-line' }, h('span', { class: 'fs-fill', style: { width: p } }), h('span', { class: 'fs-plane', style: { left: p }, html: '<svg viewBox="0 0 24 24"><path d="M21 12l-7-2-4-7H8l2 7-5 1-2-2H2l1 3-1 3h1l2-2 5 1-2 7h2l4-7z"/></svg>' })),
        h('b', null, f.diversion?.to || f.arr)),
      h('div', { class: 'go-text' }, h('b', null, `${f.flightNo || f.callsign || 'Your flight'}: ${phaseLabel(f)}`), h('small', null, [f.type, f.reg, f.depName && f.arrName ? `${f.depName} to ${f.arrName}` : null].filter(Boolean).join(' · '))),
      h('span', { class: 'btn primary' }, 'Open ' + ({ preflight: 'Pre-flight', departure: 'Departure', navlog: 'Cruise', descent: 'Descent', arrival: 'Arrival' }[phasePageFor(f)] || 'the flight')));
  }
  return h('div', { class: 'card c12 go-card' },
    h('div', { class: 'go-text' }, h('b', null, f.closed ? 'Ready for the next flight' : 'Import your flight plan'),
      h('small', null, 'Your SimBrief plan opens on the Pre-flight page. Boarding, block times, waypoints, fuel and the landing are then recorded from the simulator.')),
    h('button', { class: 'btn', onclick: newBlank }, 'Without SimBrief'),
    h('button', { class: 'btn primary', onclick: newFromSimbrief }, 'Import flight plan'));
}


const rateCls = r => (r < 120 ? 'good' : r < 250 ? 'good' : r < 400 ? 'accent' : r < 600 ? 'warn' : 'bad');

function epaulette(stripes) {
  return h('div', { class: 'epaulette', 'aria-hidden': 'true' }, Array.from({ length: 4 }, (_, i) => h('span', { class: i < stripes ? 'on' : '' })));
}

function idCard(c) {
  const name = S.settings.picName || 'Pilot';
  const r = c.rank;
  return h('div', { class: 'c12 crew-id' },
    h('div', { class: 'crew-id-main' },
      h('div', { class: 'crew-id-top' }, h('small', null, 'Crew ID  ·  NAVDECK'), h('span', { class: 'spacer' }), h('small', { class: 'mono' }, 'Since ' + (c.flights[0] ? fmtDate(c.flights[0].date) : '--'))),
      h('div', { class: 'crew-id-name' }, h('b', null, name), h('span', null, r.name)),
      h('div', { class: 'crew-id-progress' },
        h('div', { class: 'crew-bar' }, h('div', { style: { width: (r.progress * 100).toFixed(1) + '%' } })),
        h('small', null, r.next ? `${num(Math.floor(c.hours))} of ${num(r.next.hours)} hours to ${r.next.name}` : 'Highest rank reached'))),
    h('div', { class: 'crew-id-side' }, epaulette(r.stripes), h('small', null, 'Rank ' + (r.index + 1) + ' of ' + RANKS.length)));
}

function kpis(c) {
  const k = (label, value, small, cls = '') => h('div', { class: 'kpi-tile ' + cls }, h('span', null, label), h('b', null, value), small ? h('small', null, small) : null);
  return h('div', { class: 'c12 kpi-row' },
    k('Block hours', num(c.hours, 1), `${num(c.airHours, 1)} h in the air`),
    k('Sectors', num(c.sectors), `${c.airports} airports, ${c.types} types`),
    k('Average landing', c.avgRate != null ? num(Math.round(c.avgRate)) + ' fpm' : '--', `${c.butter} butter, ${c.hard} hard`, c.avgRate != null ? rateCls(c.avgRate) : ''),
    k('Fuel accuracy', c.fuelAccuracy != null ? '± ' + num(Math.round(c.fuelAccuracy)) + ' kg' : '--', 'Arrival fuel against plan'),
    k('Distance', num(Math.round(c.distanceNm)) + ' nm', c.distanceNm > 21600 ? `${num(c.distanceNm / 21600, 1)} times round the world` : 'Planned route distance'),
    k('Passengers', c.pax.avg != null ? num(c.pax.avg, 1) + ' ★' : '--', c.pax.flights ? `${c.pax.five} five-star flights` : 'Rated on each flight', c.pax.avg >= 4.5 ? 'good' : c.pax.avg != null && c.pax.avg < 3.5 ? 'warn' : ''),
    k('On time', c.otp.arrPct != null ? Math.round(c.otp.arrPct) + '%' : '--', c.otp.arrFlights ? `arrivals within 15 min (${c.otp.arrFlights})` : 'Arrivals against STA', c.otp.arrPct >= 85 ? 'good' : c.otp.arrPct != null && c.otp.arrPct < 70 ? 'warn' : ''),
    k('Stable approaches', c.approach.stablePct != null ? Math.round(c.approach.stablePct) + '%' : '--', c.approach.avg != null ? `average score ${Math.round(c.approach.avg)}/100` : 'Gates at 1,000 and 500 ft'));
}

function landingsCard(c) {
  const rates = c.recentRates;
  const max = Math.max(700, ...rates.map(r => r.rate));
  return h('div', { class: 'card c7' },
    h('h3', null, 'Last landings', h('span', { class: 'spacer' }), h('small', { class: 'muted' }, 'fpm, newest on the right')),
    rates.length ? h('div', { class: 'rate-bars' }, rates.map(r => h('div', { class: 'rate-bar ' + rateCls(r.rate), title: `${r.label}: ${Math.round(r.rate)} fpm` },
      h('div', { style: { height: Math.max(4, (r.rate / max) * 100) + '%' } }), h('small', null, Math.round(r.rate)))))
      : h('div', { class: 'empty' }, 'Your landing rates appear here after your first closed flight.'),
    rates.length ? h('div', { class: 'rate-legend' }, h('span', { class: 'good' }, 'under 250'), h('span', { class: 'accent' }, '250 to 400'), h('span', { class: 'warn' }, '400 to 600'), h('span', { class: 'bad' }, '600 and over')) : null);
}

function recordsCard(c) {
  const row = (label, value, small) => h('div', { class: 'rec' }, h('span', null, label), h('b', null, value), small ? h('small', null, small) : null);
  return h('div', { class: 'card c5' },
    h('h3', null, 'Records'),
    h('div', { class: 'recs' },
      row('Best landing', c.bestLanding ? `${Math.round(c.bestLanding.rate)} fpm` : '--', c.bestLanding ? `${c.bestLanding.flightNo || ''} at ${c.bestLanding.arr}, ${fmtDate(c.bestLanding.date)}` : null),
      row('Longest flight', c.longest?.blockMs ? fmtDur(c.longest.blockMs) : '--', c.longest ? `${c.longest.flightNo || ''} ${c.longest.dep}-${c.longest.arr}` : null),
      row('Favourite aircraft', c.favouriteType ? c.favouriteType[0] : '--', c.favouriteType ? `${c.favouriteType[1]} flights` : null),
      row('Favourite route', c.favouriteRoute ? c.favouriteRoute[0] : '--', c.favouriteRoute ? `${c.favouriteRoute[1]} times` : null)));
}

export function airlineCard(c) {
  const e = c.economics, cur = e.currency;
  const max = Math.max(1, ...e.recent.map(r => Math.abs(r.profit)));
  return h('div', { class: 'card c7 airline-card' },
    h('h3', null, 'Airline economics', h('span', { class: 'spacer' }), h('small', { class: 'muted' }, 'Profit per flight, newest on the right')),
    h('div', { class: 'kv' },
      h('div', null, h('span', null, 'Company balance'), h('b', { class: 'mono ' + (e.balance >= 0 ? 'good' : 'bad') }, money(e.balance, cur)), h('small', null, `${num(e.flights)} costed flights`)),
      h('div', null, h('span', null, 'Profit per flight'), h('b', { class: 'mono' }, e.perFlight != null ? money(e.perFlight, cur) : '--'), h('small', null, e.flights ? `${e.profitable} of ${e.flights} profitable` : '')),
      h('div', null, h('span', null, 'Revenue'), h('b', { class: 'mono' }, money(e.revenue, cur))),
      h('div', null, h('span', null, 'Best flight'), h('b', { class: 'mono' }, e.best ? money(e.best.profit, cur) : '--'), h('small', null, e.best ? `${e.best.flightNo || ''} ${e.best.dep}-${e.best.arr}` : ''))),
    e.recent.length ? h('div', { class: 'profit-bars' }, e.recent.map(r => h('div', { class: 'profit-bar ' + (r.profit >= 0 ? 'up' : 'down'), title: `${r.label}: ${money(r.profit, cur)}` },
      h('div', { style: { height: Math.max(3, Math.abs(r.profit) / max * 100) + '%' } }))))
      : h('div', { class: 'empty' }, 'Every flight closed from V2.0 on earns revenue and costs money. Your company balance builds up here.'));
}

function punctualityCard(c) {
  const o = c.otp;
  return h('div', { class: 'card c5' },
    h('h3', null, 'Punctuality'),
    h('div', { class: 'recs' },
      h('div', { class: 'rec' }, h('span', null, 'Arrivals on time'), h('b', null, o.arrPct != null ? Math.round(o.arrPct) + '%' : '--'), h('small', null, o.arrFlights ? `${o.arrFlights} flights with an STA` : 'Needs STD and STA in the plan')),
      h('div', { class: 'rec' }, h('span', null, 'Departures on time'), h('b', null, o.depPct != null ? Math.round(o.depPct) + '%' : '--')),
      h('div', { class: 'rec' }, h('span', null, 'Average delay when late'), h('b', null, o.avgLate != null ? Math.round(o.avgLate) + ' min' : '--')),
      h('div', { class: 'rec' }, h('span', null, 'Most used delay codes'), h('b', null, o.codes.length ? o.codes.map(([code, n]) => `${code} (${n})`).join(', ') : '--'))));
}

function badgesCard(c) {
  const earned = c.badges.filter(b => b.earned).length;
  return h('div', { class: 'card c12' },
    h('h3', null, 'Badges', h('span', { class: 'spacer' }), h('span', { class: 'tag accent' }, `${earned} of ${c.badges.length}`)),
    h('div', { class: 'badges' }, c.badges.map(b => h('div', { class: 'badge' + (b.earned ? ' earned' : ''), title: b.how },
      h('span', { class: 'badge-medal' }, b.icon),
      h('b', null, b.name),
      h('small', null, b.earned ? `Earned ${fmtDate(b.on)}` : b.how)))));
}

function monthsCard(c) {
  const months = c.byMonth;
  const max = Math.max(1, ...months.map(m => m[1]));
  return h('div', { class: 'card c12' },
    h('h3', null, 'Hours by month'),
    months.length ? h('div', { class: 'month-bars' }, months.map(([m, hrs]) => h('div', { class: 'month-bar' },
      h('small', null, num(hrs, 1)), h('div', { style: { height: Math.max(3, (hrs / max) * 100) + '%' } }),
      h('span', null, new Date(m + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })))))
      : h('div', { class: 'empty' }, 'No flights yet.'));
}

export default {
  deps: ['history', 'settings', 'flight'],
  render(root) {
    const c = career(S.history);
    root.append(
      h('div', { class: 'page-head' }, h('h2', null, 'Pilot')),
      h('div', { class: 'grid' }, goCard(), idCard(c), kpis(c), landingsCard(c), recordsCard(c), airlineCard(c), punctualityCard(c), badgesCard(c), monthsCard(c), historyCard(), leaderboardSection()));
  },
};
