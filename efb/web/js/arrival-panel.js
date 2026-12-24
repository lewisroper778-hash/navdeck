// Arrival sidebar: the touchdown in numbers and on the runway, from what the flight recorded at touchdown.
import { h, num } from './core.js';
import { lateralText, rateRating, rateClass } from './widgets.js';

// one decimal for attitudes (pitch, bank), whole numbers otherwise
const figure = v => (v == null ? '--' : Number.isInteger(v) ? num(v) : v.toFixed(1));
const stat = (label, value, unit) => h('div', { class: 'ar-stat' },
  h('span', { class: 'ar-label' }, label),
  h('b', { class: 'mono' }, figure(value), unit && value != null ? h('i', null, ' ' + unit) : null));

// Runway drawn to scale from the threshold: touchdown point, rollout and the 1,000 ft marks.
// Only numbers from the landing record go into the markup.
function runwayStrip(l) {
  const L = l.lengthFt, d = l.distFt;
  if (!L || d == null) return h('p', { class: 'muted ar-note' }, 'Runway position not recorded for this landing.');
  const W = 520, H = 78, pad = 12, top = 18, rh = 36;
  const x = ft => pad + (Math.max(0, Math.min(ft, L)) / L) * (W - 2 * pad);
  const roll = l.rolloutFt != null ? Math.min(d + l.rolloutFt, L) : null;
  let ticks = '';
  for (let t = 1000; t < L; t += 1000) ticks += `<line x1="${x(t).toFixed(1)}" x2="${x(t).toFixed(1)}" y1="${top + rh}" y2="${top + rh + 6}" class="ar-tick"/>`;
  const rollRect = roll != null ? `<rect x="${x(d).toFixed(1)}" y="${top}" width="${Math.max(0, x(roll) - x(d)).toFixed(1)}" height="${rh}" rx="4" class="ar-roll"/>` : '';
  const svg = `<svg viewBox="0 0 ${W} ${H}" class="ar-strip" role="img" aria-label="Runway ${L} feet, touchdown ${d} feet from the threshold">`
    + `<rect x="${pad}" y="${top}" width="${W - 2 * pad}" height="${rh}" rx="6" class="ar-rwy"/>${rollRect}`
    + `<line x1="${pad}" x2="${W - pad}" y1="${top + rh / 2}" y2="${top + rh / 2}" class="ar-centre"/>`
    + `<circle cx="${x(d).toFixed(1)}" cy="${top + rh / 2}" r="5" class="ar-touch"/>${ticks}`
    + `<text x="${pad}" y="${H - 2}" class="ar-lbl">0</text><text x="${W - pad}" y="${H - 2}" text-anchor="end" class="ar-lbl">${num(L)} ft</text></svg>`;
  return h('div', { class: 'ar-strip-wrap', html: svg });
}

// How much of the runway was used: before touchdown, rollout and what was left.
function usedBar(l) {
  const L = l.lengthFt, d = l.distFt;
  if (!L || d == null || l.rolloutFt == null) return null;
  const before = d, roll = l.rolloutFt, left = Math.max(0, L - d - roll);
  const pct = v => ((v / L) * 100).toFixed(2) + '%';
  return h('div', null,
    h('div', { class: 'ar-used' },
      h('i', { class: 'before', style: { width: pct(before) } }),
      h('i', { class: 'roll', style: { width: pct(roll) } })),
    h('div', { class: 'ar-legend' },
      h('span', null, h('em', { class: 'dot before' }), `Before touchdown ${num(before)} ft`),
      h('span', null, h('em', { class: 'dot roll' }), `Rollout ${num(roll)} ft`),
      h('span', null, `${num(left)} ft left`)));
}

export function arrivalSidebar(f) {
  const l = f.landing;
  if (!l) return h('div', null, h('h3', null, 'Arrival'), h('p', { class: 'muted' }, 'Recorded automatically at touchdown.'));
  return h('div', { class: 'ar' },
    h('div', { class: 'ar-head' },
      h('div', null, h('span', { class: 'ar-label' }, 'Touchdown rate'), h('span', { class: 'ar-rate mono ' + rateClass(l.rate) }, l.rate != null ? `${num(l.rate)} fpm` : '--')),
      l.rate != null && h('span', { class: 'ar-tag' }, rateRating(l.rate))),
    h('div', { class: 'ar-grid' },
      h('div', { class: 'ar-stat' }, h('span', { class: 'ar-label' }, 'Wind'),
        h('b', { class: 'mono' }, l.windDir != null ? `${String(l.windDir).padStart(3, '0')}° / ${l.windKt ?? '--'} kt` : '--')),
      stat('Ground speed', l.gsKt, 'kt'), stat('IAS', l.iasKt, 'kt'), stat('Pitch', l.pitch, '°'), stat('Bank', l.bank, '°')),
    h('div', { class: 'ar-runway-title' }, h('span', { class: 'ar-label' }, `Runway ${l.runway || ''} ${l.airport || ''}`.trim())),
    runwayStrip(l),
    usedBar(l),
    h('div', { class: 'ar-grid two' },
      stat('Rollout', l.rolloutFt, 'ft'),
      h('div', { class: 'ar-stat' }, h('span', { class: 'ar-label' }, 'Off centreline'), h('b', { class: 'mono' }, l.offsetFt != null ? lateralText(l.offsetFt) : '--')),
      stat('Peak G', l.peakG, 'G'),
      stat('Flare from', l.flareFt, 'ft')));
}
