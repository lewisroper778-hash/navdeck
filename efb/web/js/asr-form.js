// The Air Safety Report form (3.1), laid out like an airline's: classification with the occurrence types, the
// flight details filled in from the flight, the conditions, your account, the risk assessment and the declaration.
// Every answer is saved as a field with its label, so the Discord post and the PDF list them as written here.
import { h, num, fmtT, fmtDate } from './core.js';

export const FORM = 'asr31';
export const isAsrForm = r => r?.fields?.form === FORM;

export const REPORT_TYPES = ['Air Safety Report (ASR)', 'Ground Occurrence Report', 'Cabin Safety Report', 'Technical Report', 'Fatigue Report', 'Security Report'];
export const OCC_CLASSES = ['Occurrence', 'Incident', 'Serious incident', 'Accident', 'Accident, hull loss'];
export const PHASES = ['Parked', 'Pushback', 'Taxi out', 'Take-off', 'Initial climb', 'Climb', 'Cruise', 'Descent', 'Approach', 'Landing, touchdown', 'Landing roll', 'Taxi in'];
export const LIGHT = ['Day', 'Night', 'Dawn', 'Dusk'];
export const SURFACE = ['Dry', 'Wet', 'Standing water', 'Snow or slush', 'Ice', 'Not applicable'];
export const APPROACH = ['ILS', 'RNP or RNAV', 'VOR or NDB', 'Visual', 'Circling', 'Not applicable'];
export const FACTORS = ['Gusty wind', 'Crosswind', 'Workload', 'Late runway change', 'Late flare', 'Rushed approach', 'Fatigue', 'Distraction', 'Procedure not followed', 'Technical fault', 'ATC pressure', 'Unfamiliar airport', 'Weather', 'Communication'];
export const OCCURRENCES = [
  ['Landing and take-off', ['Hard landing', 'Long or deep landing', 'Tail strike', 'Runway excursion', 'Rejected take-off', 'Abnormal runway contact']],
  ['Approach and flight path', ['Unstable approach', 'Go-around', 'Altitude or level bust', 'Speed deviation', 'Loss of control', 'Wrong runway or airport']],
  ['Collision avoidance', ['TCAS resolution advisory', 'Airprox, loss of separation', 'GPWS or terrain warning', 'Runway incursion', 'Ground collision', 'Wildlife on runway']],
  ['Weather', ['Wind shear', 'Severe turbulence', 'Gusts or crosswind', 'Icing', 'Lightning strike', 'Low visibility']],
  ['Technical', ['Engine failure or shutdown', 'Flight controls', 'Hydraulics', 'Electrical', 'Landing gear or brakes', 'Instruments or avionics']],
  ['Fire and fuel', ['Fire, smoke or fumes', 'Fuel below minimum', 'Fuel leak or imbalance', 'Diversion', 'Overweight landing', 'Fuel figure error']],
  ['People on board', ['Medical emergency', 'Turbulence injury', 'Unruly passenger', 'Crew incapacitation', 'Crew fatigue', 'Evacuation']],
  ['ATC, ground and security', ['ATC instruction or clearance', 'Communication failure', 'Bird strike', 'Ramp or pushback', 'Dangerous goods', 'Security or laser']],
];
// the occurrence ticked for you when the app asks for a report
export const OCCURRENCE_FOR_TYPE = { crash: [], unstable: ['Go-around'], hardlanding: ['Hard landing'], tdz: ['Long or deep landing'], diversion: ['Diversion'], fuel: ['Fuel below minimum'], birdstrike: ['Bird strike'], tcas: ['TCAS resolution advisory'], technical: [] };

// ICAO risk matrix: likelihood 5 (frequent) to 1 (extremely improbable), severity A (catastrophic) to E (negligible)
const LIKELIHOOD = [[5, 'Frequent'], [4, 'Occasional'], [3, 'Remote'], [2, 'Improbable'], [1, 'Extremely improbable']];
const SEVERITY = [['E', 'Negligible'], ['D', 'Minor'], ['C', 'Major'], ['B', 'Hazardous'], ['A', 'Catastrophic']];
const RED = ['5A', '5B', '5C', '4A', '4B', '3A'], AMBER = ['5D', '5E', '4C', '4D', '4E', '3B', '3C', '3D', '2A', '2B', '2C', '1A'];
export const riskLevel = c => (RED.includes(c) ? 'High' : AMBER.includes(c) ? 'Medium' : c ? 'Low' : '');

export const LABELS = {
  reportType: 'Report type', occClass: 'Occurrence class', phase: 'Phase of flight', atc: 'Reported to ATC', occurrences: 'Occurrence',
  when: 'Date and time', callsign: 'Flight and callsign', aircraft: 'Aircraft', route: 'Route', position: 'Position', altSpeed: 'Altitude and speed',
  landing: 'Landing rate and G', fob: 'Fuel on board', pic: 'Pilot in command', pm: 'Pilot monitoring', pob: 'Persons on board', injuries: 'Injuries',
  wind: 'Wind', visCloud: 'Visibility and cloud', light: 'Light', surface: 'Runway surface', autopilot: 'Autopilot', autothrust: 'Autothrust', config: 'Flaps and gear',
  approach: 'Approach type', gate1000: 'At 1,000 ft', gate500: 'At 500 ft', stable: 'Stable approach', touchdown: 'Touchdown point',
  factors: 'Contributing factors', action: 'Action taken', prevention: 'What could stop it happening again', risk: 'Risk (likelihood and severity)',
};

const phaseNow = (f, s) => {
  const t = f.times || {};
  if (t.in) return 'Parked'; if (t.on) return f.landing ? 'Landing, touchdown' : 'Taxi in';
  if (t.off) return s?.vsFpm < -300 ? 'Descent' : s?.vsFpm > 300 ? 'Climb' : 'Cruise';
  if (t.out) return 'Taxi out'; return 'Parked';
};

// The answers filled in from the flight when the report is opened.
export function asrFields(f, s, occurrences = [], type = '') {
  const live = s?.connected && s.hasPosition;
  const l = f.landing;
  const pax = f.load?.final?.pax ?? f.load?.booked ?? f.plan?.pax;
  const crew = (f.crew || []).length || 2;
  const iso = l && f.times?.on ? f.times.on : new Date().toISOString();
  const fields = {
    form: FORM, reportType: REPORT_TYPES[0], occClass: 'Incident', phase: phaseNow(f, s), atc: 'No', occurrences: occurrences.join(', '),
    when: `${fmtDate(iso)}, ${fmtT(iso)}Z`, callsign: [f.flightNo, f.callsign].filter(Boolean).join(', ') || '',
    aircraft: [f.type, f.reg].filter(Boolean).join(', '), route: f.dep ? `${f.dep} to ${f.diversion?.to || f.arr}` : '',
    position: l?.runway ? `${l.airport || f.arr} runway ${l.runway}` : live ? `${s.lat.toFixed(2)}, ${s.lon.toFixed(2)}` : '',
    altSpeed: live ? `${num(Math.round(s.altFt / 10) * 10)} ft, ${num(s.gsKt)} kt` : l?.gsKt ? `0 ft, ${num(l.gsKt)} kt` : '',
    landing: l?.rate != null ? `−${num(l.rate)} fpm${l.peakG ? `, ${(+l.peakG).toFixed(2)} G` : ''}` : '',
    fob: f.fuel?.on != null ? num(f.fuel.on) + ' kg' : live ? num(s.fobKg) + ' kg' : '',
    pic: f.crew?.find(c => c.role === 'PIC')?.name || '', pm: f.crew?.find(c => c.role === 'FO')?.name || '',
    pob: pax != null ? `${crew} crew, ${num(pax)} passengers` : '', injuries: 'None',
    wind: live && s.windKt != null ? `${String(Math.round(s.windDir || 0)).padStart(3, '0')}° at ${num(s.windKt)} kt` : '',
    visCloud: '', light: '', surface: '', autopilot: '', autothrust: '', config: '', approach: '', factors: '', action: '', prevention: '', risk: '',
    ...approachFields(f),
  };
  // a crash: an accident with the aircraft written off; a crash on touchdown is also a hard landing
  if (type === 'crash' || (f.crash && !occurrences.length)) {
    fields.occClass = OCC_CLASSES[OCC_CLASSES.length - 1];
    if (/touchdown/i.test(f.crash?.reason || '')) fields.occurrences = 'Hard landing';
    fields.injuries = '';
  }
  return { fields, labels: { ...LABELS } };
}

// What NAVDECK measured on the approach and at touchdown, for the report.
function approachFields(f) {
  const a = f.approach, l = f.landing, gate = g => (g ? `${num(g.ias)} kt, ${g.vs < 0 ? '−' : ''}${num(Math.abs(g.vs))} fpm, ${g.stable ? 'stable' : 'not stable' + (g.reasons?.length ? ' (' + g.reasons.join(', ') + ')' : '')}` : '');
  const g = a?.gates || [];
  const ft = v => num(Math.round(Math.abs(v))) + ' ft';
  return {
    gate1000: gate(g.find(x => x?.ft === 1000)), gate500: gate(g.find(x => x?.ft === 500)),
    stable: a ? (a.stable ? 'Yes' : 'No') + (a.score != null ? `, approach score ${a.score}` : '') : '',
    touchdown: l?.distFt != null ? `${ft(l.distFt)} ${l.distFt < 0 ? 'short of' : 'past'} the threshold${l.runway ? ' of runway ' + l.runway : ''}${l.offsetFt != null ? `, ${Math.abs(l.offsetFt) < 3 ? 'on the centreline' : ft(l.offsetFt) + ' ' + (l.offsetFt > 0 ? 'right' : 'left') + ' of the centreline'}` : ''}` : '',
  };
}

// A photo picked by the pilot, shrunk to at most 1600 px and saved as a JPEG (about 200 to 400 KB).
export function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      let q = 0.82, data = c.toDataURL('image/jpeg', q);
      while (data.length > 800000 && q > 0.4) { q -= 0.12; data = c.toDataURL('image/jpeg', q); }
      resolve({ name: file.name.slice(0, 80), data, at: new Date().toISOString() });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a picture NAVDECK can read.')); };
    img.src = url;
  });
}

const listOf = v => String(v || '').split(',').map(x => x.trim()).filter(Boolean);

export function asrEditor({ report: r, flight: f, sim, tabs, preset = [], why = '', type = '', savePhotos, saveReview, start, save, saveNarrative, saveSeverity, missing, submit, remove }) {
  const locked = r?.status === 'closed';
  const draft = r ? r.fields : asrFields(f, sim, preset, type).fields;
  // the first change on a new report opens it (and gives it its number), then saves the change
  let creating = null;
  const ensure = async () => r || (creating ??= start());
  const put = async (k, v) => { const rr = await ensure(); if (rr) save(rr, k, v, LABELS[k]); };
  const val = k => draft?.[k] ?? '';

  const select = (k, options) => {
    if (locked) return h('div', { class: 'asr-v' }, val(k) || '--');
    const el = h('select', { class: 'input' }, !options.includes(val(k)) && h('option', { value: '' }, 'Choose…'), options.map(o => h('option', { selected: o === val(k) }, o)));
    el.onchange = () => put(k, el.value);
    return el;
  };
  const text = (k, placeholder = '', auto = false) => {
    if (locked) return h('div', { class: 'asr-v' }, val(k) || '--');
    const el = h('input', { class: 'input' + (auto && val(k) ? ' auto' : ''), type: 'text', value: val(k), placeholder });
    el.onchange = () => put(k, el.value.trim());
    return el;
  };
  const area = (k, placeholder, rows = 3) => {
    if (locked) return h('div', { class: 'asr-v asr-text' }, val(k) || '--');
    const el = h('textarea', { class: 'input', rows, placeholder }); el.value = val(k);
    el.onchange = () => put(k, el.value.trim());
    return el;
  };
  const field = (label, control) => h('label', { class: 'field' }, h('span', null, label), control);
  const sec = (n, title, note, ...body) => h('section', { class: 'asr-sec' }, h('div', { class: 'asr-sh' }, h('i', null, String(n)), h('b', null, title), note && h('span', null, note)), ...body);

  const picked = listOf(val('occurrences'));
  const toggle = async (k, item) => {
    const cur = listOf(val(k)); const next = cur.includes(item) ? cur.filter(x => x !== item) : [...cur, item];
    draft[k] = next.join(', '); await put(k, draft[k]);
  };
  const cats = h('div', { class: 'asr-cats' }, OCCURRENCES.map(([g, items]) => h('div', { class: 'asr-cat' }, h('h4', null, g),
    items.map(i => h('button', { type: 'button', class: 'asr-chk' + (picked.includes(i) ? ' on' : ''), disabled: locked, onclick: () => toggle('occurrences', i) }, i)))));
  const facs = listOf(val('factors'));
  const chips = h('div', { class: 'asr-chips' }, FACTORS.map(x => h('button', { type: 'button', class: facs.includes(x) ? 'on' : '', disabled: locked, onclick: () => toggle('factors', x) }, x)));

  const cell = val('risk');
  const matrix = h('div', { class: 'asr-risk' }, h('b'), SEVERITY.map(([, n]) => h('b', { class: 'c' }, n)),
    LIKELIHOOD.map(([lv, ln]) => [h('b', null, ln), SEVERITY.map(([sv]) => {
      const c = lv + sv, lvl = riskLevel(c);
      return h('button', { type: 'button', class: 'rk ' + lvl.toLowerCase() + (c === cell ? ' on' : ''), disabled: locked, title: `${ln}, ${SEVERITY.find(x => x[0] === sv)[1].toLowerCase()}: ${lvl.toLowerCase()} risk`,
        onclick: async () => { draft.risk = c; await put('risk', c); const rr = await ensure(); if (rr) saveSeverity(rr, lvl); } }, c === cell ? c : '');
    })]));

  const gaps = r && !locked ? missing(r) : [];
  const narrative = locked ? h('div', { class: 'asr-v asr-text' }, r.narrative || '--') : h('textarea', { class: 'input', rows: 6, placeholder: 'In time order: what you saw, what you did and why.' });
  if (!locked) { narrative.value = r?.narrative || ''; narrative.onchange = async () => { const rr = await ensure(); if (rr) saveNarrative(rr, narrative.value); }; }
  const auto = (k, label) => field(label, text(k, '', true));

  return h('div', { class: 'asr' },
    h('div', { class: 'asr-head' },
      h('div', null, h('small', { class: 'asr-org' }, 'NAVDECK Flight Operations, Safety Department'), h('h2', null, 'Air Safety Report'),
        h('p', { class: 'sub' }, locked ? 'Submitted and locked.' : why ? `Needed before this flight can be signed and closed: ${why}. Filled in from the flight; check it and give your account.` : r ? 'Check each section, then give your account and sign.' : 'Filled in from your flight. Your report number is given when you start filling it in.')),
      h('dl', { class: 'asr-ref' },
        h('div', null, h('dt', null, 'Report'), h('dd', null, r?.number || 'New')),
        h('div', null, h('dt', null, 'Status'), h('dd', { class: locked ? 'good' : 'warn' }, locked ? 'Submitted' : r ? 'Draft' : 'Not started')),
        h('div', null, h('dt', null, 'Flight'), h('dd', null, r?.flight?.flightNo || f.flightNo || f.callsign || '--')),
        h('div', null, h('dt', null, 'Due'), h('dd', null, locked ? fmtDate(r.closed?.time) : 'Before closing the flight')))),
    tabs,
    h('div', { class: 'asr-conf' }, 'This report is confidential and handled under a just culture. It is used to learn from what happened, never to blame.'),
    sec(1, 'Classification', 'Choose one or more',
      h('div', { class: 'asr-g4' }, field('Report type', select('reportType', REPORT_TYPES)), field('Occurrence class', select('occClass', OCC_CLASSES)), field('Phase of flight', select('phase', PHASES)), field('Reported to ATC', select('atc', ['No', 'Yes']))),
      cats),
    sec(2, 'Flight details', h('em', null, 'Filled in automatically'),
      h('div', { class: 'asr-g4' }, auto('when', 'Date and time'), auto('callsign', 'Flight and callsign'), auto('aircraft', 'Aircraft'), auto('route', 'Route'),
        auto('position', 'Position'), auto('altSpeed', 'Altitude and speed'), auto('landing', 'Landing rate and G'), auto('fob', 'Fuel on board'),
        auto('pic', 'Pilot in command'), auto('pm', 'Pilot monitoring'), auto('pob', 'Persons on board'), auto('injuries', 'Injuries'))),
    sec(3, 'Conditions', null,
      h('div', { class: 'asr-g4' }, auto('wind', 'Wind'), field('Visibility and cloud', text('visCloud', 'For example 10 km, broken 2,200 ft')), field('Light', select('light', LIGHT)), field('Runway surface', select('surface', SURFACE)),
        field('Autopilot', text('autopilot', 'For example off from 1,200 ft')), field('Autothrust', text('autothrust', 'On or off')), field('Flaps and gear', text('config', 'For example FULL, down')), field('Approach type', select('approach', APPROACH))),
      (val('gate1000') || val('gate500') || val('touchdown')) && h('div', { class: 'asr-g4', style: { marginTop: '12px' } }, auto('gate1000', 'At 1,000 ft'), auto('gate500', 'At 500 ft'), auto('stable', 'Stable approach'), auto('touchdown', 'Touchdown point')),
      h('span', { class: 'asr-lbl' }, 'Anything else that played a part'), chips),
    sec(4, 'Your account', null,
      h('div', { class: 'asr-acc' }, field('What happened, in your own words', narrative),
        h('div', { class: 'stack' }, field('Action taken', area('action', 'For example entered in the tech log for an inspection', 2)), field('What could stop it happening again', area('prevention', 'Your suggestion', 2))))),
    sec('4b', 'Photos', 'Screenshots from the simulator, up to four',
      h('div', { class: 'asr-photos' },
        (r?.photos || []).map((p, i) => h('figure', null, h('img', { src: p.data, alt: p.name || 'Photo ' + (i + 1) }),
          !locked && h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Remove this photo', title: 'Remove', onclick: () => savePhotos(r, (r.photos || []).filter((_, j) => j !== i)),
            html: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>' }))),
        !locked && (r?.photos || []).length < 4 && h('label', { class: 'asr-add' }, h('input', { type: 'file', accept: 'image/png,image/jpeg', multiple: true, hidden: true,
          onchange: async e => {
            const files = [...e.target.files].slice(0, 4 - (r?.photos || []).length);
            const rr = await ensure(); if (!rr) return;
            const add = []; for (const file of files) { try { add.push(await shrinkPhoto(file)); } catch { /* not a picture */ } }
            if (add.length) savePhotos(rr, [...(rr.photos || []), ...add]);
          } }), h('b', null, '+'), h('span', null, 'Add photos')),
        locked && !(r?.photos || []).length && h('p', { class: 'muted' }, 'No photos.'))),
    h('div', { class: 'asr-two' },
      sec(5, 'Risk assessment', 'Your view, the safety team can change it', matrix,
        cell && h('p', { class: 'asr-risknote ' + riskLevel(cell).toLowerCase() }, `${cell}: ${riskLevel(cell).toLowerCase()} risk.`)),
      sec(6, 'Declaration', null,
        h('p', { class: 'asr-decl' }, 'I confirm this report is true and complete to the best of my knowledge.'),
        locked ? h('div', { class: 'asr-sig' }, r.closed?.signature && h('img', { src: r.closed.signature, alt: 'Signature' }), h('div', null, h('b', null, r.closed?.name || '--'), h('small', null, 'Signed, pilot in command, ' + fmtDate(r.closed?.time) + ' ' + fmtT(r.closed?.time) + 'Z')))
          : h('p', { class: 'muted' }, 'You sign when you submit the report.'))),
    !locked && h('div', { class: 'asr-foot' },
      h('span', { class: gaps.length ? 'warn' : 'muted' }, !r ? (preset.length ? 'Give your account in section 4 to start the report.' : 'Start by choosing what happened in section 1.') : gaps.length ? 'Still needed: ' + gaps.join(', ') + '.' : 'Ready to submit. Submitting posts it to the safety channel on Discord and saves the PDF.'),
      h('span', { class: 'spacer' }),
      r && h('button', { class: 'btn', onclick: () => remove(r) }, 'Delete'),
      h('button', { class: 'btn primary', disabled: !r || gaps.length > 0, onclick: () => submit(r) }, 'Sign and submit')),
    locked && r.closed && h('div', { class: 'asr-foot' }, h('span', { class: 'muted' }, `Outcome: ${r.closed.outcome || '--'}${r.closed.actions ? '. ' + r.closed.actions : ''}`)),
    locked && reviewBox(r, saveReview));
}

// After submitting: the safety team's reply and their final risk rating. Anyone in the safety team can write it on
// any NAVDECK; it is kept with the report and shown under My reports.
function reviewBox(r, saveReview) {
  const rv = r.review;
  const cells = LIKELIHOOD.flatMap(([lv]) => SEVERITY.map(([sv]) => lv + sv));
  if (rv?.time && !reviewBox.editing) {
    return h('section', { class: 'asr-sec asr-review' }, h('div', { class: 'asr-sh' }, h('i', null, '7'), h('b', null, 'Safety team review'), h('span', null, `${rv.by || 'Safety team'}, ${fmtDate(rv.time)}`)),
      h('div', { class: 'asr-rv' }, h('div', null, h('span', { class: 'asr-lbl' }, 'Reply'), h('p', null, rv.text || '--')),
        h('div', null, h('span', { class: 'asr-lbl' }, 'Final risk'), h('b', { class: 'asr-risknote ' + riskLevel(rv.risk).toLowerCase() }, rv.risk ? `${rv.risk}: ${riskLevel(rv.risk).toLowerCase()} risk` : '--'),
          h('span', { class: 'asr-lbl' }, 'Status'), h('b', null, rv.status || 'Reviewed'))),
      h('button', { class: 'btn small', onclick: e => { reviewBox.editing = true; e.currentTarget.closest('.asr-review').replaceWith(reviewBox(r, saveReview)); } }, 'Change the review'));
  }
  const by = h('input', { class: 'input', type: 'text', value: rv?.by || '', placeholder: 'Your name' });
  const text = h('textarea', { class: 'input', rows: 3, placeholder: 'What the safety team found, and what happens next' }); text.value = rv?.text || '';
  const risk = h('select', { class: 'input' }, h('option', { value: '' }, 'Same as the pilot' + (r.fields?.risk ? ` (${r.fields.risk})` : '')), cells.map(c => h('option', { selected: c === rv?.risk, value: c }, `${c}: ${riskLevel(c).toLowerCase()} risk`)));
  const status = h('select', { class: 'input' }, ['Reviewed', 'Under investigation', 'Closed with action', 'Closed, no action'].map(x => h('option', { selected: x === rv?.status }, x)));
  return h('section', { class: 'asr-sec asr-review' }, h('div', { class: 'asr-sh' }, h('i', null, '7'), h('b', null, 'Safety team review'), h('span', null, 'For the safety team, after the pilot has submitted')),
    h('div', { class: 'asr-g4' }, h('label', { class: 'field' }, h('span', null, 'Reviewed by'), by), h('label', { class: 'field' }, h('span', null, 'Final risk'), risk), h('label', { class: 'field' }, h('span', null, 'Status'), status)),
    h('label', { class: 'field', style: { marginTop: '12px' } }, h('span', null, 'Reply to the pilot'), text),
    h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'btn primary', onclick: () => {
      if (!text.value.trim()) { text.focus(); return; }
      reviewBox.editing = false;
      saveReview(r, { by: by.value.trim(), text: text.value.trim(), risk: risk.value || r.fields?.risk || '', status: status.value, time: new Date().toISOString() });
    } }, 'Save the review')));
}
