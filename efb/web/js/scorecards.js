// Cards for the Flight page: passenger satisfaction, flight economics and punctuality.
import { S, h } from './core.js';
import { passengerScore, economics, onTime, starsText, money, delayText } from './scores.js';

export function paxCard(f = S.flight) {
  const saved = f.scores;
  const p = saved ? { stars: saved.paxStars, factors: saved.paxFactors || [] } : passengerScore(f);
  const done = !!(f.times?.in || f.closed);
  return h('div', { class: 'card c6 pax-card' },
    h('h3', null, 'Passenger satisfaction', h('span', { class: 'spacer' }), !done && h('span', { class: 'tag' }, 'So far')),
    h('div', { class: 'row' }, h('div', { class: 'stars', 'aria-label': `${p.stars} out of 5 stars` }, starsText(p.stars)), h('b', { class: 'big mono' }, p.stars.toFixed(1))),
    p.factors.length ? h('ul', { class: 'factors' }, p.factors.map(x => h('li', { class: x.pts < 0 ? 'bad' : 'good' }, h('span', null, x.label), h('em', null, x.text), x.pts ? h('b', { class: 'mono' }, x.pts.toFixed(2).replace(/\.?0+$/, '')) : h('b', null, '✓'))))
      : h('p', { class: 'muted' }, 'Passengers rate the landing, approach, punctuality, catering and any go-arounds or diversion.'));
}

export function econCard(f = S.flight) {
  const e = f.scores ? { currency: f.scores.currency, revenue: f.scores.revenueLines || [], costs: f.scores.costLines || [], totalRevenue: f.scores.revenue, totalCost: f.scores.cost, profit: f.scores.profit } : economics(f, S.settings);
  const cur = e.currency;
  const line = (label, amt, cls = '') => h('tr', { class: cls }, h('td', null, label), h('td', { class: 'num mono' }, money(amt, cur)));
  return h('div', { class: 'card c6 econ-card' },
    h('h3', null, 'Flight economics', h('span', { class: 'spacer' }), h('span', { class: 'tag ' + (e.profit >= 0 ? 'good' : 'bad') }, (e.profit >= 0 ? 'Profit ' : 'Loss ') + money(Math.abs(e.profit), cur))),
    h('table', { class: 'tbl econ' },
      h('tbody', null,
        e.revenue.map(r => line(r.label, r.amount)),
        line('Revenue', e.totalRevenue, 'sum'),
        e.costs.map(r => line(r.label, -r.amount, 'cost')),
        line('Costs', -e.totalCost, 'sum'),
        line(e.profit >= 0 ? 'Profit' : 'Loss', e.profit, 'total ' + (e.profit >= 0 ? 'good' : 'bad')))),
    h('p', { class: 'muted' }, 'Tickets and cargo by distance; fuel burned at your fuel price; GSX receipts and airport charges; crew and maintenance by block time; delay compensation for arrivals over 3 hours late.'));
}

export function otpCard(f = S.flight) {
  const o = onTime(f);
  const cell = (label, m, sched) => h('div', null, h('span', null, label),
    h('b', { class: 'mono ' + (m == null ? 'muted' : m <= 15 ? 'good' : m <= 60 ? 'warn' : 'bad') }, delayText(m)),
    h('small', null, sched ? (m == null ? '' : m <= 15 ? 'On time (within 15 min)' : 'Late') : 'No schedule time'));
  return h('div', { class: 'card c12' },
    h('h3', null, 'Punctuality'),
    h('div', { class: 'kv' },
      cell('Departure', o.depDelayMin, f.times?.std), cell('Arrival', o.arrDelayMin, f.times?.sta),
      h('div', null, h('span', null, 'Delay codes'), h('b', null, o.codes.length ? o.codes.map(c => c.code).join(', ') : '--'), h('small', null, o.codes.length ? o.codes.map(c => `${c.code}: ${c.minutes} min`).join(' · ') : 'Add delay codes in OPS when late'))),
    (o.depDelayMin ?? 0) > 15 && !o.codes.length && !f.closed && h('p', { class: 'muted', style: { marginTop: '10px' } }, 'This departure is late. Add a delay code in OPS → OCC so the reason is on the record.'));
}
