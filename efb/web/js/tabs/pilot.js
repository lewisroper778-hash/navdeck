// Pilot: career totals, rank, records, landing history and badges, from the logbook.
// The community leaderboard sits at the bottom when it is set up.
import { S, h, num, fmtDate, fmtDur } from '../core.js';
import { career, RANKS } from '../career.js';
import { leaderboardSection } from '../leaderboard.js';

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
    k('Distance', num(Math.round(c.distanceNm)) + ' nm', c.distanceNm > 21600 ? `${num(c.distanceNm / 21600, 1)} times round the world` : 'Planned route distance'));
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
  deps: ['history', 'settings'],
  render(root) {
    const c = career(S.history);
    root.append(
      h('div', { class: 'page-head' }, h('h2', null, 'Pilot')),
      h('div', { class: 'grid' }, idCard(c), kpis(c), landingsCard(c), recordsCard(c), badgesCard(c), monthsCard(c), leaderboardSection()));
  },
};
