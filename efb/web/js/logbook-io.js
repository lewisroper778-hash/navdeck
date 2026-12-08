// Logbook export (CSV that opens in Excel, Numbers or Google Sheets) and import of past flights from another
// logbook app's CSV export. The columns of the imported file are recognised by their names; the pilot can
// check and change the match before anything is added.
import { S, h, api } from './core.js';
import { modal, toast } from './widgets.js';

// ---------------------------------------------------------------- export
const hm = ms => (ms == null ? '' : `${Math.floor(ms / 3600000)}:${String(Math.round(ms / 60000) % 60).padStart(2, '0')}`);
const cell = v => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function logbookCsv(list = S.history) {
  const cols = [
    ['Date', f => (f.date || '').slice(0, 10)], ['Off blocks (UTC)', f => (f.date || '').slice(11, 16)], ['Flight', f => f.flightNo], ['From', f => f.dep], ['To', f => f.arr],
    ['Aircraft', f => f.type], ['Registration', f => f.reg], ['PIC', f => f.pic], ['Block time', f => hm(f.blockMs)], ['Air time', f => hm(f.airMs)],
    ['Block hours', f => (f.blockMs != null ? (f.blockMs / 3600000).toFixed(2) : '')], ['Distance (nm)', f => f.distanceNm != null ? Math.round(f.distanceNm) : ''],
    ['Landing rate (fpm)', f => f.rate != null ? Math.round(f.rate) : ''], ['Runway', f => f.runway], ['Fuel burned (kg)', f => f.burnKg != null ? Math.round(f.burnKg) : ''],
    ['Arrival fuel vs plan (kg)', f => f.arrFuelDiffKg != null ? Math.round(f.arrFuelDiffKg) : ''], ['Go-arounds', f => f.goArounds || 0], ['Diverted', f => (f.diverted ? 'Yes' : '')],
    ['Approach score', f => f.approachScore ?? ''], ['Stable approach', f => (f.stable == null ? '' : f.stable ? 'Yes' : 'No')],
    ['Passenger stars', f => f.paxStars ?? ''], ['Departure delay (min)', f => f.depDelayMin ?? ''], ['Arrival delay (min)', f => f.arrDelayMin ?? ''], ['Delay codes', f => (f.delayCodes || []).join(' ')],
    ['Revenue', f => f.revenue ?? ''], ['Profit', f => f.profit ?? ''], ['Currency', f => f.currency || ''], ['Imported from', f => (f.imported ? f.source || 'CSV' : '')],
  ];
  const rows = list.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return '﻿' + [cols.map(c => c[0]), ...rows.map(f => cols.map(c => c[1](f)))].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

export function exportLogbook() {
  if (!S.history.length) { toast('There are no closed flights to export yet.'); return; }
  const blob = new Blob([logbookCsv()], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: `NAVDECK logbook ${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  toast(`${S.history.length} flights exported. The file opens in Excel, Numbers or Google Sheets.`, 'good', 'Logbook exported');
}

// ---------------------------------------------------------------- import
export function parseCsv(text) {
  text = String(text).replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = [',', ';', '\t'].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], val = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { val += '"'; i++; } else if (c === '"') q = false; else val += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(val); val = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(val); val = ''; if (row.some(x => x.trim())) rows.push(row); row = []; }
    else val += c;
  }
  row.push(val);
  if (row.some(x => x.trim())) rows.push(row);
  return rows.map(r => r.map(x => x.trim()));
}

// What each field is usually called in other logbooks' exports (lower case, spaces and punctuation removed).
export const FIELDS = [
  ['date', 'Date', ['date', 'flightdate', 'departuredate', 'dateutc', 'day', 'blockoffdate', 'startdate', 'departuretime', 'deptime', 'offblocks', 'blockoff', 'outtime', 'departure datetime']],
  ['flightNo', 'Flight number', ['flight', 'flightnumber', 'flightno', 'flightnum', 'callsign', 'flt', 'fltno']],
  ['dep', 'From', ['from', 'dep', 'departure', 'origin', 'departureairport', 'depicao', 'fromicao', 'departureicao', 'orig', 'depairport']],
  ['arr', 'To', ['to', 'arr', 'arrival', 'destination', 'arrivalairport', 'arricao', 'toicao', 'arrivalicao', 'dest', 'arrairport']],
  ['type', 'Aircraft type', ['aircraft', 'type', 'aircrafttype', 'actype', 'model', 'icaotype', 'aircrafticao', 'typecode', 'equipment']],
  ['reg', 'Registration', ['registration', 'reg', 'tail', 'tailnumber', 'aircraftregistration', 'aircraftreg']],
  ['pic', 'Pilot in command', ['pic', 'pilot', 'captain', 'commander', 'nameofpic', 'picname']],
  ['blockMin', 'Block time', ['block', 'blocktime', 'totaltime', 'total', 'duration', 'totalflighttime', 'blockhours', 'totalduration', 'time']],
  ['airMin', 'Air time', ['airtime', 'flighttime', 'airborne', 'airbornetime', 'timeinair']],
  ['out', 'Off blocks time', ['out', 'offblocks', 'blockoff', 'outtime', 'offblock', 'blockout', 'departuretime', 'deptime']],
  ['off', 'Take-off time', ['off', 'takeoff', 'takeofftime', 'offtime', 'wheelsup']],
  ['on', 'Landing time', ['on', 'landing', 'landingtime', 'ontime', 'touchdown', 'wheelsdown']],
  ['in', 'On blocks time', ['in', 'onblocks', 'blockon', 'intime', 'onblock', 'blockin', 'arrivaltime', 'arrtime']],
  ['rate', 'Landing rate', ['landingrate', 'landingfpm', 'fpm', 'touchdownrate', 'landingvs', 'touchdownvs', 'vs', 'landingratefpm']],
  ['distanceNm', 'Distance (nm)', ['distance', 'distancenm', 'nm', 'routedistance', 'dist', 'gcd', 'greatcircledistance']],
  ['remarks', 'Remarks', ['remarks', 'notes', 'comment', 'comments', 'remark']],
];
const norm = s => String(s).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '');

export function guessColumns(header) {
  const used = new Set(), map = {};
  const cols = header.map(norm);
  for (const [key, , names] of FIELDS) {
    for (const n of names) {     // the most likely name first
      const i = cols.findIndex((c, j) => !used.has(j) && c === norm(n));
      if (i >= 0) { map[key] = i; used.add(i); break; }
    }
  }
  return map;
}

// "1:25", "1h25", "85" (minutes), "1.42" (hours) → minutes
export function toMinutes(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  let m = s.match(/^(\d+)\s*[:h]\s*(\d{1,2})/);
  if (m) return +m[1] * 60 + +m[2];
  m = s.match(/^(\d+(?:[.,]\d+)?)\s*(h|hrs?|hours?)?$/);
  if (!m) return null;
  const n = parseFloat(m[1].replace(',', '.'));
  return m[2] || /[.,]/.test(m[1]) || n < 24 ? Math.round(n * 60) : Math.round(n);
}

// A date, or a date and time, in the usual formats: 2025-05-01, 2025-05-01 08:10, 01/05/2025, 01.05.2025.
export function toDate(v, time = '') {
  const s = String(v ?? '').trim();
  if (!s) return null;
  let y, mo, d, rest = '';
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(.*)$/);
  if (m) [, y, mo, d, rest] = m;
  else if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(.*)$/))) {
    [, d, mo, y, rest] = m;
    if (+mo > 12 && +d <= 12) [d, mo] = [mo, d];   // US month/day
    if (y.length === 2) y = '20' + y;
  } else { const t = Date.parse(s); return isNaN(t) ? null : new Date(t).toISOString(); }
  const tm = (rest.match(/(\d{1,2}):?(\d{2})/) || String(time).match(/(\d{1,2}):?(\d{2})/) || [, '0', '0']);
  const dt = new Date(Date.UTC(+y, +mo - 1, +d, +tm[1], +tm[2]));
  return isNaN(dt) || +y < 1950 || +y > 2100 ? null : dt.toISOString();
}

export function buildFlights(rows, map) {
  const get = (r, k) => (map[k] != null && map[k] >= 0 ? r[map[k]] : '');
  const out = [];
  for (const r of rows) {
    const date = toDate(get(r, 'date'), get(r, 'out'));
    if (!date) continue;
    const at = t => { const v = String(t || '').match(/(\d{1,2}):?(\d{2})/); if (!v) return null; const d = new Date(date); d.setUTCHours(+v[1], +v[2], 0, 0); return d; };
    const times = {};
    let prev = null;
    for (const k of ['out', 'off', 'on', 'in']) {
      const t = at(get(r, k));
      if (!t) continue;
      if (prev && t < prev) t.setUTCDate(t.getUTCDate() + 1);   // past midnight
      times[k] = t.toISOString();
      prev = t;
    }
    const ap = s => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    const num = s => { const n = parseFloat(String(s || '').replace(',', '.')); return isFinite(n) ? n : null; };
    out.push({
      date: times.out || date, flightNo: get(r, 'flightNo'), dep: ap(get(r, 'dep')), arr: ap(get(r, 'arr')), type: get(r, 'type'), reg: get(r, 'reg'), pic: get(r, 'pic'),
      blockMin: toMinutes(get(r, 'blockMin')), airMin: toMinutes(get(r, 'airMin')), rate: num(get(r, 'rate')) != null ? Math.abs(num(get(r, 'rate'))) : null,
      distanceNm: num(get(r, 'distanceNm')), remarks: get(r, 'remarks'), times,
    });
  }
  return out.filter(f => f.dep || f.arr);
}

export async function importLogbook() {
  const input = h('input', { type: 'file', accept: '.csv,text/csv,text/plain', style: { display: 'none' } });
  document.body.append(input);
  const file = await new Promise(res => { input.onchange = () => res(input.files[0] || null); input.click(); setTimeout(() => window.addEventListener('focus', () => setTimeout(() => res(input.files[0] || null), 800), { once: true }), 100); });
  input.remove();
  if (!file) return;
  const rows = parseCsv(await file.text());
  if (rows.length < 2) { toast('That file has no flights in it. Export a CSV from your other logbook and try again.', 'bad', 'Nothing to import'); return; }
  const [header, ...data] = rows;
  const map = guessColumns(header);
  const source = h('input', { class: 'input', value: file.name.replace(/\.[^.]+$/, '').slice(0, 40) });
  const selects = FIELDS.map(([key, label]) => {
    const sel = h('select', { class: 'input' }, h('option', { value: '-1' }, '(not in this file)'), header.map((c, i) => h('option', { value: String(i), selected: map[key] === i }, c || `Column ${i + 1}`)));
    sel.onchange = () => { map[key] = +sel.value; preview(); };
    return h('label', { class: 'field' }, h('span', null, label), sel);
  });
  const info = h('p', { class: 'muted' });
  const preview = () => {
    const f = buildFlights(data, map);
    info.textContent = `${f.length} of ${data.length} rows will be imported.` + (f[0] ? ` First: ${f[0].date.slice(0, 10)} ${f[0].flightNo || ''} ${f[0].dep}-${f[0].arr} ${f[0].type || ''}.` : ' Match at least the date and the airports.');
  };
  preview();
  const ok = await modal({
    title: 'Import past flights',
    body: h('div', { class: 'stack' },
      h('p', null, 'The columns were matched by their names. Check them, then import. Imported flights count towards your hours, rank and badges, but are not posted to Discord or the leaderboard. A flight already in the logbook is skipped.'),
      h('label', { class: 'field' }, h('span', null, 'Imported from'), source),
      h('div', { class: 'import-map' }, selects), info),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Import', value: true, primary: true }],
  });
  if (!ok) return;
  const flights = buildFlights(data, map);
  if (!flights.length) { toast('No rows had a date and an airport.', 'bad', 'Nothing imported'); return; }
  try {
    const res = await api('/api/logbook/import', { method: 'POST', body: { source: source.value.trim(), flights } });
    toast(`${res.added} flights added` + (res.skipped ? `, ${res.skipped} skipped (already in the logbook or incomplete)` : '') + '.', 'good', 'Logbook imported');
  } catch (e) {
    toast(e.message, 'bad', 'Import failed');
  }
}
