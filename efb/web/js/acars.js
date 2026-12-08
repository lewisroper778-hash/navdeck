// ACARS on the Ops page: messages with ATC and others on the Hoppie network (VATSIM / IVAO datalink).
// ATIS and weather requests, departure clearance (PDC), CPDLC logon, requests and WILCO / UNABLE answers, free telex.
import { S, h, api, fmtT } from './core.js';
import { modal, toast } from './widgets.js';

const send = async body => {
  try { await api('/api/acars/send', { method: 'POST', body }); return true; }
  catch (e) { toast(e.message, 'bad', 'ACARS'); return false; }
};

const ANSWERS = { WU: ['WILCO', 'UNABLE', 'STANDBY'], AN: ['AFFIRM', 'NEGATIVE', 'STANDBY'], R: ['ROGER', 'STANDBY'], Y: ['ROGER', 'UNABLE', 'STANDBY'] };

function messageRow(m) {
  const up = m.dir === 'up';
  const answers = up && m.type === 'cpdlc' && !m.answered ? ANSWERS[m.ra] : null;
  return h('div', { class: 'acars-msg ' + (up ? 'up' : 'down') },
    h('div', { class: 'acars-meta' }, h('b', null, up ? m.from : 'To ' + m.to), h('span', null, `${m.type.toUpperCase()}  ·  ${fmtT(m.time)}z`), m.answered ? h('span', { class: 'tag good' }, m.answered) : null),
    h('div', { class: 'acars-text mono' }, m.text),
    answers ? h('div', { class: 'acars-answers' }, answers.map(a => h('button', { class: 'btn small' + (a === answers[0] ? ' primary' : ''), onclick: () => send({ kind: 'cpdlc-reply', replyTo: m.id, text: a }) }, a))) : null);
}

async function askPdc() {
  const f = S.flight;
  const station = h('input', { class: 'input mono', value: f.dep || '', maxlength: 8, placeholder: 'EGLL' });
  const stand = h('input', { class: 'input mono', maxlength: 8, placeholder: '512' });
  const atis = h('input', { class: 'input mono', maxlength: 1, placeholder: 'A' });
  const ok = await modal({
    title: 'Request departure clearance',
    body: h('div', { class: 'stack' },
      h('p', { class: 'muted' }, `Sends a pre-departure clearance request for ${f.callsign || f.flightNo || 'your flight'} to ${f.arr || '?'}. The controller answers here.`),
      h('label', { class: 'field' }, h('span', null, 'Station (usually the departure airport)'), station),
      h('div', { class: 'row' }, h('label', { class: 'field', style: { flex: 1 } }, h('span', null, 'Stand'), stand), h('label', { class: 'field', style: { flex: 1 } }, h('span', null, 'ATIS letter'), atis))),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Send request', primary: true, value: true }],
  });
  if (ok) send({ kind: 'pdc', to: station.value, stand: stand.value, atis: atis.value });
}

async function askText(kind) {
  const f = S.flight;
  const to = h('input', { class: 'input mono', maxlength: 8, placeholder: kind === 'cpdlc-logon' ? 'EGTT' : 'Callsign or station' });
  const text = h('textarea', { class: 'input mono', rows: 3, maxlength: 220, placeholder: kind === 'cpdlc-request' ? 'REQUEST CLIMB TO FL370' : 'Message' });
  const titles = { 'cpdlc-logon': 'CPDLC logon', 'cpdlc-request': `Request to ${f.acarsStation || 'ATC'}`, telex: 'Send a telex' };
  const ok = await modal({
    title: titles[kind],
    body: h('div', { class: 'stack' },
      kind === 'cpdlc-logon' ? h('p', { class: 'muted' }, 'Enter the ATC station shown in the controller\'s information (for example EGTT or EDGG).') : null,
      kind !== 'cpdlc-request' ? h('label', { class: 'field' }, h('span', null, kind === 'cpdlc-logon' ? 'Station' : 'To'), to) : null,
      kind !== 'cpdlc-logon' ? h('label', { class: 'field' }, h('span', null, 'Message'), text) : null),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Send', primary: true, value: true }],
  });
  if (ok) send({ kind, to: to.value, text: text.value });
}

const STATUS = { online: ['good', 'Connected'], idle: ['', 'Ready, connects when you send something'], off: ['warn', 'Add your Hoppie logon code in Settings'], offline: ['warn', 'Network not reachable'],
  'bad logon': ['bad', 'Logon code not accepted'], 'callsign in use': ['bad', 'Callsign already in use on Hoppie'], error: ['bad', 'Hoppie reported an error'] };

let status = 'idle';
async function refreshStatus() {
  try { status = (await api('/api/acars/status')).status || 'idle'; } catch { status = 'offline'; }
  const chip = document.getElementById('acars-status');
  if (chip) { const [cls, text] = STATUS[status] || STATUS.idle; chip.className = 'tag ' + cls; chip.textContent = text; }
}

export function acarsCard() {
  const f = S.flight;
  const msgs = (f.acars || []).slice(-30);
  const hasLogon = !!S.settings.hoppieLogon;
  const dep = f.dep, arr = f.diversion?.to || f.arr;
  queueMicrotask(refreshStatus);
  const [cls, text] = STATUS[hasLogon ? status : 'off'] || STATUS.idle;
  return h('div', { class: 'card c12', id: 'acars-card' },
    h('h3', null, 'ACARS', h('span', { class: 'spacer' }), h('span', { id: 'acars-status', class: 'tag ' + cls }, text)),
    !hasLogon ? h('div', { class: 'banner' }, h('div', null, h('b', null, 'Set up ACARS. '), 'ACARS uses the free Hoppie network, the same one VATSIM and IVAO controllers use for datalink. Get your own logon code at hoppie.nl, then add it in Settings > ACARS.'),
      h('span', { class: 'spacer' }), h('a', { class: 'btn small', href: 'https://www.hoppie.nl/acars/system/register.html', target: '_blank', rel: 'noopener' }, 'Get a code'), h('a', { class: 'btn small', href: '#settings' }, 'Settings')) : null,
    h('div', { class: 'acars-actions' },
      h('div', { class: 'acars-group' }, h('small', null, 'Information'),
        dep && h('button', { class: 'btn small', disabled: !hasLogon, onclick: () => send({ kind: 'inforeq', text: `vatatis ${dep}` }) }, `ATIS ${dep}`),
        arr && h('button', { class: 'btn small', disabled: !hasLogon, onclick: () => send({ kind: 'inforeq', text: `vatatis ${arr}` }) }, `ATIS ${arr}`),
        arr && h('button', { class: 'btn small', disabled: !hasLogon, onclick: () => send({ kind: 'inforeq', text: `metar ${arr}` }) }, `METAR ${arr}`)),
      h('div', { class: 'acars-group' }, h('small', null, 'Clearance'),
        h('button', { class: 'btn small', disabled: !hasLogon || !f.dep, onclick: askPdc }, 'Departure clearance')),
      h('div', { class: 'acars-group' }, h('small', null, f.acarsStation ? `CPDLC: logged on to ${f.acarsStation}` : 'CPDLC'),
        f.acarsStation ? [h('button', { class: 'btn small', onclick: () => askText('cpdlc-request') }, 'Request'), h('button', { class: 'btn small', onclick: () => send({ kind: 'cpdlc-logoff' }) }, 'Log off')]
          : h('button', { class: 'btn small', disabled: !hasLogon, onclick: () => askText('cpdlc-logon') }, 'Log on to ATC')),
      h('div', { class: 'acars-group' }, h('small', null, 'Free text'),
        h('button', { class: 'btn small', disabled: !hasLogon, onclick: () => askText('telex') }, 'Telex'))),
    msgs.length ? h('div', { class: 'acars-list' }, msgs.map(messageRow))
      : h('div', { class: 'empty' }, hasLogon ? 'No ACARS messages on this flight yet. Ask for the ATIS or a departure clearance to start.' : 'Messages appear here.'));
}
