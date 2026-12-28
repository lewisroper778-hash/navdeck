// Safety: pilots open safety reports, complete them, then sign and close them. Closing locks the report and posts it to Discord.
import { S, h, api, set, del, fmtT, fmtDate } from '../core.js';
import { modal, confirmBox, toast, signaturePad } from '../widgets.js';
import { SAFETY_TYPES, SEVERITIES, OUTCOMES, safetyType, requiredReports } from '../safety-types.js';
import { asrEditor, asrFields, isAsrForm, OCCURRENCE_FOR_TYPE } from '../asr-form.js';

let filter = 'open', selected = '';
let root = null;

const reports = () => Object.values(S.safety?.reports || {}).sort((a, b) => (b.openedAt || '').localeCompare(a.openedAt || ''));
const icon = d => h('span', { style: { display: 'grid' }, 'aria-hidden': 'true', html: `<svg viewBox="0 0 24 24" class="sr-icon"><path d="${d}"/></svg>` });
const sevClass = s => (s === 'High' ? 'bad' : s === 'Medium' ? 'warn' : s === 'Low' ? 'good' : '');
const path = (r, ...p) => ['reports', r.id, ...p];

function flightRef(f) {
  if (!f || f.id === 'none' || !(f.dep || f.flightNo || f.callsign)) return {};
  return { id: f.id, flightNo: f.flightNo || f.callsign || '', dep: f.dep || '', arr: f.diversion?.to || f.arr || '', type: f.type || '', reg: f.reg || '', date: f.times?.out || f.created || '' };
}

export async function openReport(typeId) {
  const type = safetyType(typeId);
  if (!type) return null;
  const f = S.flight;
  const fields = {}, labels = {};
  for (const fd of type.fields) {
    labels[fd.k] = fd.label;
    const v = fd.auto ? fd.auto(f, S.settings) : '';
    if (v !== '' && v != null) fields[fd.k] = v;
  }
  // 3.1: every new report is the airline Air Safety Report form, filled in from the flight
  const form = asrFields(f, S.sim, OCCURRENCE_FOR_TYPE[type.id] || [], type.id);
  Object.assign(fields, form.fields); Object.assign(labels, form.labels);
  const r = await api('/api/safety/open', { method: 'POST', body: {
    type: type.id, typeName: type.id === 'asr' ? 'Air Safety Report' : 'Air Safety Report: ' + type.name, openedBy: f.crew?.find(c => c.role === 'PIC')?.name || S.settings.picName || '',
    flight: flightRef(f), fields, labels, required: ['occurrences', 'phase'], narrative: '',
  } });
  S.safety.reports[r.id] = r;
  selected = r.id; filter = 'open'; view = 'report';
  toast(`${r.number} is open. Complete it, then sign and close it.`, 'good', 'Safety report opened');
  if (location.hash !== '#safety') location.hash = 'safety'; else draw();
  return r;
}

export function continueReport(id) {
  selected = id; filter = 'open'; view = 'report';
  if (location.hash !== '#safety') location.hash = 'safety'; else draw();
}

async function chooseType() {
  const pick = await modal({
    title: 'New safety report', wide: true,
    body: h('div', { class: 'sr-types' }, SAFETY_TYPES.map(t => h('button', { class: 'sr-type', 'data-type': t.id, onclick: e => e.currentTarget.closest('.modal').dispatchEvent(new CustomEvent('pick', { detail: t.id })) },
      icon(t.icon), h('b', null, t.name), h('small', null, t.hint)))),
    buttons: [{ label: 'Cancel', value: null }],
    onOpen: (el, close) => el.addEventListener('pick', e => close(e.detail)),
  });
  if (pick) await openReport(pick);
}

function missing(r) {
  if (isAsrForm(r)) {
    const out = [];
    if (!(r.fields?.occurrences || '').trim()) out.push('What kind of occurrence (section 1)');
    if (!r.fields?.phase) out.push('Phase of flight');
    if ((r.narrative || '').trim().length < 10) out.push('Your account of what happened');
    if (!r.fields?.risk) out.push('Risk assessment');
    return out;
  }
  const type = safetyType(r.type);
  const out = [];
  if (!r.severity) out.push('Severity');
  if ((r.narrative || '').trim().length < 10) out.push('What happened');
  for (const fd of type?.fields || []) if (fd.req && (r.fields?.[fd.k] === '' || r.fields?.[fd.k] == null)) out.push(fd.label);
  return out;
}

async function closeReport(r) {
  const gaps = missing(r);
  if (gaps.length) { toast('Complete first: ' + gaps.join(', ') + '.', 'bad', 'Not ready to close'); return; }
  const outcome = h('select', { class: 'input' }, OUTCOMES.map(o => h('option', null, o)));
  const actions = h('textarea', { class: 'input', rows: 3, placeholder: 'Actions taken or recommended (optional)' });
  const sig = await signaturePad({
    title: `Sign ${r.number} as pilot in command`, name: r.openedBy || S.settings.picName || '', okLabel: 'Sign and submit',
    extra: h('div', { class: 'stack' },
      h('p', { class: 'muted' }, 'I confirm this report is true and complete to the best of my knowledge. Submitting locks the report and posts it to the safety channel.'),
      h('label', { class: 'field' }, h('span', null, 'Outcome'), outcome),
      h('label', { class: 'field' }, h('span', null, 'Actions'), actions)),
  });
  if (!sig) return;
  try {
    const res = await api('/api/safety/close', { method: 'POST', body: { id: r.id, name: sig.name, signature: sig.image, outcome: outcome.value, actions: actions.value.trim() } });
    filter = 'closed'; selected = r.id; draw();   // keep the closed report on screen
    toast(res.sending ? 'Submitted. It is being posted to Discord and saved as a PDF.' : 'Submitted. Posting to Discord is switched off or not available in this build.', 'good', `${r.number} submitted`);
  } catch (err) {
    toast(err.message, 'bad', 'Could not close');
  }
}

// ---------------------------------------------------------------- drawing

function input(r, fd, locked) {
  const v = r.fields?.[fd.k] ?? '';
  const save = val => set('safety', path(r, 'fields', fd.k), val);
  if (locked) return h('div', { class: 'sr-val' }, v === '' ? '--' : String(v));
  if (fd.kind === 'select') {
    const el = h('select', { class: 'input' }, h('option', { value: '' }, 'Choose...'), fd.options.map(o => h('option', { selected: o === v }, o)));
    el.addEventListener('change', () => save(el.value));
    return el;
  }
  if (fd.kind === 'yesno') return h('div', { class: 'seg' }, ['Yes', 'No'].map(o => h('button', { class: v === o ? 'on' : '', onclick: () => save(o) }, o)));
  const el = h('input', { class: 'input', type: fd.kind === 'num' ? 'number' : 'text', inputmode: fd.kind === 'num' ? 'numeric' : undefined, value: v, placeholder: fd.placeholder || '' });
  el.addEventListener('change', () => save(fd.kind === 'num' ? (el.value === '' ? '' : +el.value) : el.value.trim()));
  return el;
}

function legacyEditor(r) {
  const type = safetyType(r.type) || { name: r.typeName, fields: [], icon: '' };
  const locked = r.status === 'closed';
  const fl = r.flight || {};
  const gaps = locked ? [] : missing(r);
  const narrative = h('textarea', { class: 'input', rows: 6, placeholder: 'What happened, in time order. What you saw, what you did and why.', disabled: locked }, r.narrative || '');
  narrative.value = r.narrative || '';
  narrative.addEventListener('change', () => set('safety', path(r, 'narrative'), narrative.value));
  const title = h('input', { class: 'input', type: 'text', value: r.title || '', placeholder: 'Short title (optional)', disabled: locked });
  title.addEventListener('change', () => set('safety', path(r, 'title'), title.value.trim()));
  const discord = r.discord === 'sending' ? h('span', { class: 'tag' }, 'Posting to Discord...')
    : r.discord === 'failed' ? h('span', { class: 'tag bad' }, 'Discord did not accept it')
      : r.discord === 'off' ? h('span', { class: 'tag' }, 'Not posted (reports off)')
        : r.discord ? h('span', { class: 'tag good' }, 'Posted to Discord ' + fmtT(r.discord) + 'z') : null;

  return h('div', { class: 'card sr-editor' },
    h('div', { class: 'sr-head' },
      h('div', { class: 'sr-badge' }, icon(type.icon)),
      h('div', { style: { flex: '1', minWidth: '0' } },
        h('div', { class: 'muted mono', style: { fontSize: '12px' } }, r.number + '  ·  opened ' + fmtDate(r.openedAt) + ' ' + fmtT(r.openedAt) + 'z' + (r.openedBy ? '  ·  ' + r.openedBy : '')),
        h('h3', { style: { margin: '2px 0 0', textTransform: 'none', letterSpacing: '0', fontSize: '18px' } }, type.name)),
      h('span', { class: 'chip ' + (locked ? 'c-good' : 'c-warn') }, locked ? 'Closed' : 'Open')),
    h('div', { class: 'kv', style: { margin: '12px 0' } },
      h('div', null, h('span', null, 'Flight'), h('b', null, fl.flightNo || '--')),
      h('div', null, h('span', null, 'Route'), h('b', null, fl.dep ? `${fl.dep}-${fl.arr}` : '--')),
      h('div', null, h('span', null, 'Aircraft'), h('b', null, [fl.type, fl.reg].filter(Boolean).join(' ') || '--'))),
    h('div', { class: 'stack' },
      locked ? (r.title && h('div', { class: 'sr-val', style: { fontWeight: '700' } }, r.title)) : title,
      h('div', { class: 'field' }, h('span', null, 'Severity *'),
        locked ? h('div', null, h('span', { class: 'tag ' + sevClass(r.severity) }, r.severity || '--'))
          : h('div', { class: 'seg' }, SEVERITIES.map(([s, hint]) => h('button', { class: r.severity === s ? 'on' : '', title: hint, onclick: () => set('safety', path(r, 'severity'), s) }, s)))),
      h('div', { class: 'sr-fields' }, type.fields.map(fd => h('label', { class: 'field' }, h('span', null, fd.label + (fd.req ? ' *' : '')), input(r, fd, locked)))),
      h('label', { class: 'field' }, h('span', null, 'What happened *'), locked ? h('div', { class: 'sr-val sr-text' }, r.narrative) : narrative)),
    locked
      ? h('div', { class: 'sr-closed' },
        h('div', { class: 'row' }, h('b', null, 'Closed ' + fmtDate(r.closed?.time) + ' ' + fmtT(r.closed?.time) + 'z by ' + (r.closed?.name || '--')), h('span', { class: 'spacer' }), discord),
        h('div', null, h('span', { class: 'muted' }, 'Outcome: '), r.closed?.outcome || '--'),
        r.closed?.actions && h('div', null, h('span', { class: 'muted' }, 'Actions: '), r.closed.actions),
        r.closed?.signature && h('img', { class: 'sig-img', src: r.closed.signature, alt: 'Signature', style: { maxWidth: '220px' } }))
      : h('div', { class: 'row sr-foot' },
        h('span', { class: gaps.length ? 'warn-text' : 'muted' }, gaps.length ? 'Still needed: ' + gaps.join(', ') : 'Ready to close.'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: async () => { if (await confirmBox('Delete report', `Delete ${r.number}? Open reports can be deleted; closed ones cannot.`, 'Delete', true)) { del('safety', path(r)); selected = ''; draw(); } } }, 'Delete'),
        h('button', { class: 'btn primary', onclick: () => closeReport(r) }, 'Sign and close')));
}

function listItem(r) {
  const t = safetyType(r.type);
  return h('button', { class: 'sr-item' + (r.id === selected ? ' on' : ''), onclick: () => { selected = r.id; draw(); } },
    h('div', { class: 'sr-badge small' }, icon(t?.icon || '')),
    h('div', { class: 'sr-item-body' },
      h('div', { class: 'sr-item-top' }, h('b', null, r.typeName || t?.name), h('span', { class: 'tag ' + sevClass(r.severity) }, r.severity || 'No severity')),
      h('small', { class: 'muted mono' }, `${r.number}  ·  ${r.flight?.flightNo || '--'} ${r.flight?.dep ? r.flight.dep + '-' + r.flight.arr : ''}`),
      r.title && h('small', null, r.title)),
    h('span', { class: 'sr-dot ' + (r.status === 'closed' ? 'closed' : 'open') }));
}

function legacyDraw() {
  if (!root) return;
  const all = reports();
  const open = all.filter(r => r.status !== 'closed'), closed = all.filter(r => r.status === 'closed');
  const shown = filter === 'open' ? open : filter === 'closed' ? closed : all;
  if (!shown.some(r => r.id === selected)) selected = shown[0]?.id || '';
  const current = S.safety.reports[selected];
  const due = requiredReports(S.flight, S.safety.reports, S.settings).filter(t => !t.done);

  root.replaceChildren(
    h('div', { class: 'page-head' }, h('h2', null, 'Safety'),
      h('div', { class: 'seg' }, [['open', `Open (${open.length})`], ['closed', `Closed (${closed.length})`], ['all', 'All']].map(([k, l]) => h('button', { class: filter === k ? 'on' : '', onclick: () => { filter = k; draw(); } }, l))),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn primary', onclick: chooseType }, 'New report')),
    due.length ? h('div', { class: 'banner b-bad sr-required' }, h('div', { class: 'stack', style: { gap: '6px', flex: '1' } },
      h('b', null, `Safety report required: the flight cannot be signed and closed until ${due.length === 1 ? 'this report is' : 'these reports are'} completed and closed.`),
      due.map(t => h('div', { class: 'row' }, h('span', { style: { flex: '1' } }, h('b', null, safetyType(t.type).name + ': '), t.why + (t.report ? ` (${t.report.number} open)` : '.')),
        t.report ? h('button', { class: 'btn small primary', onclick: () => continueReport(t.report.id) }, 'Continue report')
          : h('button', { class: 'btn small primary', onclick: () => openReport(t.type) }, 'Open report'))))) : null,
    h('div', { class: 'sr-layout' },
      h('div', { class: 'card sr-list' }, shown.length ? shown.map(listItem)
        : h('div', { class: 'empty' }, filter === 'closed' ? 'No closed reports yet.' : 'No open safety reports. Use New report to file one.')),
      current ? editor(current) : h('div', { class: 'card' }, h('div', { class: 'empty' },
        h('div', { style: { fontWeight: '700', marginBottom: '6px' } }, 'Safety reports'),
        'Open a report for anything that affected safety. Complete it, then sign and close it. Closed reports are locked and posted to the NAVDECK Discord.'))));
}

// ---------------------------------------------------------------- report trends (3.1)
// Reports by kind over the last 12 months, as stacked bars: what keeps happening.
const KINDS = [
  ['Go-arounds and approaches', '#7fb2ff', r => /go-around|unstable/i.test(kindText(r))],
  ['Hard landings', '#ffb547', r => /hard landing|tail strike|long or deep|abnormal runway/i.test(kindText(r))],
  ['Fuel', '#ffd36b', r => /fuel/i.test(kindText(r))],
  ['Weather', '#5fe0a0', r => /wind|turbulence|icing|lightning|visibility|gust/i.test(kindText(r))],
  ['Hull loss', '#ff6b6b', r => r.type === 'crash' || /hull loss/i.test(r.fields?.occClass || '')],
  ['Other', '#8a96a3', () => true],
];
const kindText = r => [r.type, r.typeName, r.fields?.occurrences].join(' ');
const kindOf = r => (r.type === 'crash' || /hull loss/i.test(r.fields?.occClass || '') ? KINDS[4] : KINDS.find(k => k[2](r)));
function trends(all) {
  if (!all.length) return null;
  const months = [];
  const d = new Date(); d.setUTCDate(1);
  for (let i = 11; i >= 0; i--) { const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)); months.push(m.toISOString().slice(0, 7)); }
  const counts = months.map(m => { const c = new Map(); for (const r of all) if (String(r.openedAt).slice(0, 7) === m) { const k = kindOf(r)[0]; c.set(k, (c.get(k) || 0) + 1); } return c; });
  const max = Math.max(1, ...counts.map(c => [...c.values()].reduce((a, b) => a + b, 0)));
  const used = KINDS.filter(k => counts.some(c => c.has(k[0])));
  const name = m => new Date(m + '-01T00:00:00Z').toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  return h('div', { class: 'card asr-trend' }, h('h3', null, 'Reports over the last 12 months', h('span', { class: 'spacer' }), h('small', null, `${all.length} in all`)),
    h('div', { class: 'asr-bars' }, months.map((m, i) => {
      const c = counts[i], n = [...c.values()].reduce((a, b) => a + b, 0);
      return h('div', { class: 'asr-bar', title: `${name(m)}: ${n} report${n === 1 ? '' : 's'}` },
        h('div', { class: 'stack', style: { height: (n / max * 100) + '%' } }, KINDS.filter(k => c.has(k[0])).map(k => h('i', { style: { flex: String(c.get(k[0])), background: k[1] } }))),
        h('small', null, name(m)));
    })),
    h('div', { class: 'asr-legend' }, used.map(k => h('span', null, h('i', { style: { background: k[1] } }), k[0]))));
}

// ---------------------------------------------------------------- the page (3.1)
// Opens on the report: a report this flight needs first, then the newest open one, otherwise a new Air Safety Report
// for the flight (created when you first fill something in). "My reports" lists every report.
let view = 'report';
function draw() {
  if (!root) return;
  const all = reports();
  const open = all.filter(r => r.status !== 'closed');
  const due = requiredReports(S.flight, S.safety.reports, S.settings).filter(t => !t.done);
  if (view === 'report' && (!selected || !S.safety.reports[selected])) selected = (due.find(t => t.report)?.report || open[0])?.id || '';
  const current = S.safety.reports[selected];
  const tabs = h('nav', { class: 'sb-tabs asr-tabs' },
    [['report', current ? (current.status === 'closed' ? current.number : 'Report') : 'New report'], ['mine', `My reports (${all.length})`], ['open', `Open (${open.length})`]]
      .map(([k, l]) => h('a', { href: '#safety', class: view === k ? 'on' : '', onclick: e => { e.preventDefault(); view = k; if (k === 'report' && current?.status === 'closed') selected = ''; draw(); } }, l)));
  const firstDue = !current ? due.find(t => !t.report) : null;   // a new report starts as the one this flight needs
  const others = due.filter(t => t.report?.id !== selected && t !== firstDue);
  const dueBanner = others.length ? h('div', { class: 'asr-due' }, others.map(t => h('div', { class: 'row' },
    h('span', { style: { flex: '1' } }, h('b', null, 'A report is needed before this flight can be signed and closed: '), t.why + '.'),
    h('button', { class: 'btn small primary', onclick: () => (t.report ? continueReport(t.report.id) : openReport(t.type)) }, t.report ? 'Continue the report' : 'Write the report')))) : null;
  if (view !== 'report') {
    const list = view === 'open' ? open : all;
    root.replaceChildren(
      h('div', { class: 'page-head' }, h('h2', null, 'Air Safety Reports'), h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: () => { view = 'report'; selected = ''; draw(); } }, 'New report'),
        h('p', { class: 'sub' }, 'Every report you have filed. Open reports can still be changed; submitted ones are locked.')),
      tabs, dueBanner, trends(all),
      h('div', { class: 'card asr-list' }, list.length ? list.map(r => h('button', { class: 'asr-row', onclick: () => { selected = r.id; view = 'report'; draw(); } },
        h('b', null, r.number), h('div', null, (r.fields?.occurrences || r.typeName || '').split(',').slice(0, 2).join(', ') || r.typeName, h('small', null, `${r.flight?.flightNo || '--'} ${r.flight?.dep ? r.flight.dep + ' to ' + r.flight.arr : ''}, ${fmtDate(r.openedAt)}`)),
        h('span', { class: 'muted' }, r.status === 'closed' ? 'Submitted ' + fmtDate(r.closed?.time) : 'Opened ' + fmtDate(r.openedAt)),
        h('span', { class: 'tag ' + (r.status === 'closed' ? 'good' : requiredReports(S.flight, S.safety.reports, S.settings).some(t => t.report?.id === r.id) ? 'bad' : 'warn') }, r.status === 'closed' ? 'Submitted' : 'Open')))
        : h('p', { class: 'empty' }, view === 'open' ? 'No open reports.' : 'No reports yet.')));
    return;
  }
  if (current && !isAsrForm(current)) { root.replaceChildren(tabs, legacyEditor(current)); return; }
  root.replaceChildren(dueBanner || '', asrEditor({
    report: current, flight: S.flight, sim: S.sim, tabs, preset: firstDue ? (OCCURRENCE_FOR_TYPE[firstDue.type] || []) : [], why: firstDue?.why, type: firstDue?.type || '',
    savePhotos: (r, list) => set('safety', path(r, 'photos'), list),
    saveReview: (r, rv) => set('safety', path(r, 'review'), rv),
    start: async () => openReport(firstDue?.type || 'asr'),
    save: (r, key, value, label) => { set('safety', path(r, 'fields', key), value); if (label && r.labels?.[key] !== label) set('safety', path(r, 'labels', key), label); },
    saveNarrative: (r, v) => set('safety', path(r, 'narrative'), v),
    saveSeverity: (r, v) => set('safety', path(r, 'severity'), v),
    missing, submit: closeReport,
    remove: async r => { if (await confirmBox('Delete this report?', `Delete ${r.number}? Open reports can be deleted; submitted ones cannot.`, 'Delete', true)) { del('safety', path(r)); selected = ''; draw(); } },
  }));
}

export default {
  deps: ['safety', 'flight', 'settings'],
  mount(el) { root = el; view = 'report'; draw(); },
  update() { draw(); },
  unmount() { root = null; },
};
