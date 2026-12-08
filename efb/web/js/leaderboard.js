// Community leaderboard on the Pilot page: every NAVDECK pilot's flights, collected by the NAVDECK Google script.
import { money } from './scores.js';
import { S, h, api, num } from './core.js';

let cache = { at: 0, data: null, error: '' };
let view = 'week';
let loading = null;

function load() {
  if (loading || (cache.data && Date.now() - cache.at < 5 * 60000)) return loading;
  loading = api('/api/leaderboard')
    .then(d => { cache = { at: Date.now(), data: d, error: '' }; })
    .catch(e => { cache = { at: Date.now(), data: cache.data, error: e.message }; })
    .finally(() => { loading = null; const el = document.getElementById('board-card'); if (el) el.replaceWith(card()); });
  return loading;
}

let sortBy = 'hours';

function card() {
  const d = cache.data, me = (S.settings.picName || '').trim().toLowerCase();
  const SORTS = { hours: p => p.hours, profit: p => p.profit ?? -1e12, pax: p => p.paxStars ?? -1, otp: p => p.otp ?? -1, landing: p => (p.avgRate != null ? -p.avgRate : -1e12) };
  const rows = (d ? (view === 'week' ? d.week : d.allTime) || [] : []).slice().sort((a, b) => SORTS[sortBy](b) - SORTS[sortBy](a));
  const sortSeg = h('div', { class: 'seg small' }, [['hours', 'Hours'], ['landing', 'Landings'], ['profit', 'Profit'], ['pax', 'Passengers'], ['otp', 'On time']].map(([id, label]) =>
    h('button', { class: id === sortBy ? 'on' : '', type: 'button', onclick: () => { sortBy = id; document.getElementById('board-card')?.replaceWith(card()); } }, label)));
  const seg = h('div', { class: 'seg' }, [['week', 'This week'], ['all', 'All time']].map(([id, label]) =>
    h('button', { class: id === view ? 'on' : '', type: 'button', onclick: () => { view = id; document.getElementById('board-card')?.replaceWith(card()); } }, label)));
  return h('div', { class: 'card c12', id: 'board-card' },
    h('h3', null, 'Community leaderboard', h('span', { class: 'spacer' }), seg),
    !d ? h('div', { class: 'empty' }, cache.error || 'Loading the leaderboard…')
      : h('div', null,
        view === 'week' && d.smoothest ? h('div', { class: 'smoothest' },
          h('span', { class: 'badge-medal' }, '🧈'),
          h('div', null, h('small', null, 'Smoothest landing this week'), h('b', null, `${num(d.smoothest.rate)} fpm by ${d.smoothest.pilot}`),
            h('span', null, `${d.smoothest.flightNo || ''} ${d.smoothest.dep ? d.smoothest.dep + '-' : ''}${d.smoothest.arr || ''} ${d.smoothest.type ? '· ' + d.smoothest.type : ''}`.trim()))) : null,
        h('div', { class: 'row', style: { margin: '4px 0 10px' } }, h('small', { class: 'muted' }, 'Rank by'), sortSeg),
        rows.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl board' },
          h('thead', null, h('tr', null, ['#', 'Pilot', 'Hours', 'Sectors', 'Average landing', 'Best landing', 'Passengers', 'On time', 'Profit'].map((x, i) => h('th', { class: i >= 2 ? 'num' : '' }, x)))),
          h('tbody', null, rows.slice(0, 20).map((p, i) => h('tr', { class: p.pilot.trim().toLowerCase() === me ? 'me' : '' },
            h('td', null, h('span', { class: 'pos p' + (i + 1) }, String(i + 1))),
            h('td', null, h('b', null, p.pilot)),
            h('td', { class: 'num' }, num(p.hours, 1)),
            h('td', { class: 'num' }, String(p.sectors)),
            h('td', { class: 'num' }, p.avgRate != null ? num(p.avgRate) + ' fpm' : '--'),
            h('td', { class: 'num' }, p.best ? `${num(p.best.rate)} fpm` : '--'),
            h('td', { class: 'num' }, p.paxStars != null ? num(p.paxStars, 1) + ' ★' : '--'),
            h('td', { class: 'num' }, p.otp != null ? p.otp + '%' : '--'),
            h('td', { class: 'num ' + (p.profit > 0 ? 'good' : p.profit < 0 ? 'bad' : '') }, p.profit ? money(p.profit, p.currency || 'EUR') : '--'))))))
          : h('div', { class: 'empty' }, view === 'week' ? 'No flights closed this week yet. Be the first!' : 'No flights on the leaderboard yet.'),
        h('small', { class: 'muted', style: { display: 'block', marginTop: '10px' } }, `${num(d.flights || 0)} flights from all NAVDECK pilots. Updated ${new Date(d.updated || Date.now()).toISOString().slice(11, 16)}z. Posted to Discord every Monday.`)));
}

export function leaderboardSection() {
  if (S.settings.leaderboard === false) return null;
  load();
  return card();
}
