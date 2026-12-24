// Landing debrief: its own page, opened when a flight is signed and closed. It sums up how the flight went (landing,
// touchdown, approach, passengers, profit, punctuality and safety reports) and goes back to the start page (Pilot).
// It is shown only at the end of a flight: once you go back to the start page it is hidden again (debriefDone), until the next flight is closed.
import { S, h, fmtT, fmtAlt, num, setF } from '../core.js';
import { drawTouchdown, lateralText, rateRating, rateClass } from '../widgets.js';
import { approachCard } from '../approach.js';
import { paxCard, econCard, otpCard } from '../scorecards.js';
import { safetyType } from '../safety-types.js';
import { exportPdf } from '../actions.js';
import { aiCard } from '../ai-debrief.js';
import { replayCard, stopReplay } from '../replay.js';

export const DEBRIEF_TAB = { id: 'debrief', code: 'DBR', label: 'Debrief', icon: 'M5 12l5 5L20 7' };

// Minutes between two ISO times, or null when either is missing.
const minutesBetween = (a, b) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 60000) : null);

// The debrief exists only at the end of a flight: closed, and not yet taken back to the start page.
export const debriefVisible = f => !!f?.closed && !f.debriefDone;

// Back to the start page: the debrief is hidden again until the next flight is closed.
async function goHome() {
  await setF(['debriefDone'], true);
  location.hash = '#pilot';
}

export default {
  deps: ['flight', 'settings', 'safety', 'history'],
  render(root) {
    const f = S.flight;
    if (!debriefVisible(f)) {
      root.append(h('div', { class: 'page-head' }, h('h2', null, 'Landing debrief')),
        h('div', { class: 'card c12' }, h('p', { class: 'muted' }, 'The debrief opens once a flight is signed and closed.'),
          h('button', { class: 'btn primary', onclick: () => (location.hash = '#pilot') }, 'Back to start page')));
      return;
    }
    const l = f.landing;
    const pic = f.crew?.find(c => c.role === 'PIC')?.name || S.settings.picName || '--';
    const reports = Object.values(S.safety?.reports || {}).filter(r => r.flight?.id === f.id);
    const block = minutesBetween(f.times.out || f.times.off, f.times.in);
    const canvas = h('canvas', { style: { width: '100%', height: '260px', display: 'block', borderRadius: '10px' } });

    root.append(
      h('div', { class: 'page-head' }, h('h2', null, 'Landing debrief'),
        h('span', { class: 'muted' }, `${f.flightNo || f.callsign || ''} ${f.dep || ''}–${f.diversion?.to || f.arr || ''} · closed ${fmtT(f.closed.time, true)}z`)),
      h('div', { class: 'debrief-actions', style: { display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' } },
        h('button', { class: 'btn primary', onclick: goHome }, 'Back to start page'),
        h('button', { class: 'btn', onclick: () => (location.hash = '#report') }, 'Journey log'),
        h('button', { class: 'btn', onclick: () => exportPdf(f.id) }, 'Export PDF')),
      h('div', { class: 'grid' },
        h('section', { class: 'c12 db-hero' + (rateClass(l?.rate) ? ' tone-' + rateClass(l?.rate) : '') },
          h('div', { class: 'db-rate' }, h('small', null, l?.runway ? `Landing rate on runway ${l.runway}${l.airport ? ' at ' + l.airport : ''}` : 'Landing rate'),
            h('b', { class: 'mono' }, l?.rate != null ? num(l.rate) : '--', h('i', null, 'fpm')),
            h('span', null, l?.rate != null ? rateRating(l.rate) : 'No landing recorded')),
          h('div', { class: 'db-facts' },
            h('div', null, h('span', null, 'From threshold'), h('b', null, l?.distFt != null ? fmtAlt(l.distFt) : '--')),
            h('div', null, h('span', null, 'Centreline'), h('b', null, l?.offsetFt != null ? lateralText(l.offsetFt) : '--')),
            h('div', null, h('span', null, 'Ground speed'), h('b', null, l?.gsKt != null ? num(l.gsKt) + ' kt' : '--')),
            h('div', null, h('span', null, 'Peak G'), h('b', null, l?.peakG != null ? num(l.peakG, 2) + ' G' : '--')),
            h('div', null, h('span', null, 'Block time'), h('b', null, block != null ? Math.floor(block / 60) + ':' + String(block % 60).padStart(2, '0') : '--')),
            h('div', null, h('span', null, 'Go-arounds'), h('b', null, String(f.goArounds?.length || 0))))),
        aiCard(f),
        replayCard(f),
        h('div', { class: 'card c12' }, h('h3', null, 'Flight'),
          h('div', { class: 'kv' },
            h('div', null, h('span', null, 'Captain'), h('b', null, pic)),
            h('div', null, h('span', null, 'Aircraft'), h('b', null, [f.type, f.reg].filter(Boolean).join(' · ') || '--')),
            h('div', null, h('span', null, 'Off blocks'), h('b', { class: 'mono' }, f.times.out ? fmtT(f.times.out) + 'z' : '--')),
            h('div', null, h('span', null, 'Take-off'), h('b', { class: 'mono' }, f.times.off ? fmtT(f.times.off) + 'z' : '--')),
            h('div', null, h('span', null, 'Landed'), h('b', { class: 'mono' }, f.times.on ? fmtT(f.times.on) + 'z' : '--')),
            h('div', null, h('span', null, 'On blocks'), h('b', { class: 'mono' }, f.times.in ? fmtT(f.times.in) + 'z' : '--')))),
        h('div', { class: 'card c12' }, h('h3', null, 'Touchdown on the runway'), canvas),
        approachCard(f),
        paxCard(f),
        econCard(f),
        otpCard(f),
        h('div', { class: 'card c12' }, h('h3', null, 'Safety reports for this flight'),
          reports.length
            ? h('ul', { class: 'sr-due' }, reports.map(r => h('li', null, h('b', null, safetyType(r.type)?.name || r.type), ' · ', r.number || '', ' ',
              h('span', { class: 'tag ' + (r.status === 'closed' ? 'good' : 'warn') }, r.status === 'closed' ? 'Closed' : 'Open'))))
            : h('p', { class: 'muted' }, 'No safety reports were needed for this flight.'))));
    requestAnimationFrame(() => drawTouchdown(canvas, l));
  },
  unmount() { stopReplay(); },
};
