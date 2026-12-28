// Logbook: every closed flight in one table, newest first, with a search, the score ring and the journey log PDF.
import { S, h, api, num, fmtDur, fmtDate } from '../core.js';
import { exportLogbook, importLogbook } from '../logbook-io.js';
import { exportPdf } from '../actions.js';
import { confirmBox } from '../widgets.js';
import { career } from '../career.js';
import { aircraftName } from '../aircraft-types.js';
import { flightScore, scoreRing } from './dash.js';

let query = '';

function rows(list) {
  const q = query.trim().toUpperCase();
  return q ? list.filter(f => [f.flightNo, f.dep, f.arr, f.type, f.reg, aircraftName(f.type)].some(v => String(v || '').toUpperCase().includes(q))) : list;
}

async function remove(item) {
  if (!(await confirmBox('Delete flight?', `${item.flightNo || ''} ${item.dep} to ${item.arr} on ${fmtDate(item.date)} will be removed from the logbook.`, 'Delete', true))) return;
  await api('/api/history/' + encodeURIComponent(item.id), { method: 'DELETE' });
}

function table(list) {
  if (!list.length) return h('p', { class: 'empty' }, S.history.length ? 'No flights match the search.' : 'Closed flights appear here. You can also import flights from another logbook app.');
  return h('div', { class: 'table-wrap' }, h('table', { class: 'tbl lb-tbl' },
    h('thead', null, h('tr', null, ['Date', 'Flight', 'From', 'To', 'Aircraft', 'Block', 'Distance', 'Landing', 'Score', ''].map((x, i) => h('th', { class: i >= 5 && i <= 7 ? 'r' : '' }, x)))),
    h('tbody', null, list.map(f => h('tr', null,
      h('td', null, fmtDate(f.date)), h('td', null, f.flightNo || '--'), h('td', null, h('b', null, f.dep)), h('td', null, h('b', null, f.arr)),
      h('td', null, aircraftName(f.type) || f.type || '--', f.reg && h('span', { class: 'muted' }, '  ' + f.reg)),
      h('td', { class: 'r' }, f.blockMs ? fmtDur(f.blockMs) : '--'), h('td', { class: 'r' }, f.distanceNm ? num(f.distanceNm) : '--'),
      h('td', { class: 'r' + (f.rate >= 400 ? ' warn' : '') }, f.rate != null ? '−' + num(f.rate) : '--'),
      h('td', null, scoreRing(flightScore(f))),
      h('td', { class: 'r' }, h('div', { class: 'lb-acts' },
        f.imported ? h('span', { class: 'tag', title: 'Imported from ' + (f.source || 'CSV') }, 'Imported') : h('button', { class: 'btn small', onclick: () => exportPdf(f.id) }, 'PDF'),
        h('button', { class: 'icon-btn', 'aria-label': 'Delete this flight', title: 'Delete', onclick: () => remove(f), html: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3"/></svg>' }))))))));
}

function render(el) {
  const c = career(S.history);
  const list = [...S.history].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const tbl = h('div', { class: 'lb-body' }, table(rows(list)));
  el.replaceChildren(
    h('div', { class: 'page-head' }, h('h2', null, 'Logbook'), h('span', { class: 'spacer' }),
      h('input', { class: 'input lb-search', type: 'search', placeholder: 'Search flights', value: query, oninput: e => { query = e.target.value; tbl.replaceChildren(table(rows(list))); } }),
      h('button', { class: 'btn', onclick: importLogbook }, 'Import'),
      h('button', { class: 'btn', onclick: exportLogbook, disabled: !S.history.length }, 'Export CSV'),
      h('p', { class: 'sub' }, `${num(c.sectors)} flights, ${fmtDur(c.hours * 3600000)} block hours, ${num(c.distanceNm)} NM`)),
    h('div', { class: 'card lb-card' }, tbl));
}

export default { deps: ['history', 'settings'], render };
