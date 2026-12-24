// The flight checklist: every step needed to fill out a flight properly, in order, with the button that does it.
// Shown on the Flight page and as "Next step" in the top bar on every page.
import { S, h } from './core.js';
import { newFromSimbrief, signAndClose, askGoAroundReasons } from './actions.js';
import { chooseFlaps, flapFamily } from './flaps.js';
import { requiredReports, safetyType } from './safety-types.js';
import { openReport, continueReport } from './tabs/safety.js';

const go = hash => () => { location.hash = hash; };

// state: done | todo (needs the pilot now) | auto (recorded by itself, waiting) | later (not yet possible)
export function flightSteps(f = S.flight) {
  if (!f || !f.dep) {
    return [{ id: 'plan', title: 'Load your flight plan', detail: 'Import your latest SimBrief plan, or start a flight without one.', state: 'todo', action: { label: 'Load SimBrief plan', run: newFromSimbrief } }];
  }
  const t = f.times || {};
  const steps = [];
  const pic = (f.crew || []).find(c => c.role === 'PIC');
  steps.push({ id: 'plan', title: 'Flight plan', detail: `${f.dep}-${f.arr || '?'}${f.type ? ', ' + f.type : ''}`, state: 'done' });
  steps.push({ id: 'crew', title: 'Crew', detail: pic ? `PIC ${pic.name}` : 'Add the pilot in command.', state: pic ? 'done' : 'todo', action: !pic && { label: 'Open crew', run: go('preflight/crew') } });
  if (f.load) {
    const signed = f.load.sheetSig;
    steps.push({ id: 'loads', title: 'Load sheet', detail: signed ? `Edition ${f.load.edition}, ${f.load.final?.pax ?? '?'} passengers, signed${signed.auto ? ' automatically at pushback' : ''}.`
      : 'Issued and signed automatically at pushback. You can also do it yourself in Loads.',
      state: signed ? 'done' : 'auto', action: !signed && { label: 'Open Loads', run: go('loads') } });
  }
  steps.push({ id: 'toflaps', title: 'Takeoff flaps', detail: f.flaps?.takeoff ? (f.flaps.takeoffAuto ? `Flaps ${f.flaps.takeoff}, the usual setting. Change it if it differs.` : `Flaps ${f.flaps.takeoff}`) : `Choose the takeoff flap setting (${flapFamily(f.type).name}).`,
    state: f.flaps?.takeoff ? 'done' : 'todo', action: { label: f.flaps?.takeoff ? 'Change' : 'Choose flaps', run: () => chooseFlaps('takeoff') } });
  steps.push({ id: 'board', title: 'Boarding', detail: t.boardClose ? 'Doors closed. Recorded automatically at the first movement.' : t.boardOpen ? 'Boarding open. It closes by itself at the first movement.' : 'Recorded automatically when the aircraft is at the gate.', state: t.boardClose ? 'done' : 'auto' });
  steps.push({ id: 'out', title: 'Off blocks and takeoff', detail: t.off ? 'Recorded automatically.' : 'Recorded automatically from the simulator.', state: t.off ? 'done' : 'auto' });
  steps.push({ id: 'ldgflaps', title: 'Landing flaps', detail: f.flaps?.landing ? (f.flaps.landingAuto ? `Flaps ${f.flaps.landing}, the usual setting. Change it if it differs.` : `Flaps ${f.flaps.landing}`) : 'Choose the landing flap setting before or after landing.',
    state: f.flaps?.landing ? 'done' : t.off ? 'todo' : 'later', action: { label: f.flaps?.landing ? 'Change' : 'Choose flaps', run: () => chooseFlaps('landing') } });
  steps.push({ id: 'landing', title: 'Landing and on blocks', detail: t.in ? 'Recorded automatically.' : t.on ? 'Landed. On blocks is recorded at the gate.' : 'Recorded automatically from the simulator.', state: t.in ? 'done' : 'auto' });
  const ga = f.goArounds || [];
  if (ga.length) {
    const open = ga.filter(g => !g.reason).length;
    steps.push({ id: 'ga', title: 'Go-around reasons', detail: open ? `${open} go-around${open > 1 ? 's' : ''} without a reason.` : 'Reasons entered.',
      state: open ? 'todo' : 'done', action: open && { label: 'Enter reasons', run: askGoAroundReasons } });
  }
  for (const r of requiredReports(f, S.safety?.reports, S.settings)) {
    steps.push({ id: 'sr-' + r.type, title: `${safetyType(r.type).name} report`, detail: r.done ? 'Completed and closed.' : `Required: ${r.why}.${r.report ? ' ' + r.report.number + ' is open.' : ''}`,
      state: r.done ? 'done' : 'todo', action: !r.done && { label: r.report ? 'Continue report' : 'Open report', run: () => (r.report ? continueReport(r.report.id) : openReport(r.type)) } });
  }
  const before = steps.filter(s => s.state !== 'done');
  steps.push({ id: 'sign', title: 'Sign and close', detail: f.closed ? `Signed by ${f.closed.name}.` : before.length ? 'Available when everything above is done.' : 'Everything is filled out. Sign the journey log.',
    state: f.closed ? 'done' : before.length ? 'later' : 'todo', action: !f.closed && !before.length && { label: 'Sign and close', run: signAndClose } });
  return steps;
}

// The first step that needs the pilot (or null when there is nothing to do right now).
export const nextStep = (f = S.flight) => flightSteps(f).find(s => s.state === 'todo') || null;

const ICON = { done: '✓', todo: '!', auto: '◷', later: '' };

export function stepsCard() {
  const steps = flightSteps();
  const done = steps.filter(s => s.state === 'done').length;
  const next = steps.find(s => s.state === 'todo');
  return h('div', { class: 'card c12 steps-card' },
    h('h3', null, 'Flight checklist', h('span', { class: 'spacer' }), h('span', { class: 'tag ' + (done === steps.length ? 'good' : 'accent') }, `${done} of ${steps.length} done`)),
    h('div', { class: 'steps-bar' }, h('div', { style: { width: `${Math.round(done / steps.length * 100)}%` } })),
    h('ol', { class: 'steps' }, steps.map((s, i) => h('li', { class: `step ${s.state}${s === next ? ' next' : ''}` },
      h('span', { class: 'step-dot' }, s.state === 'done' ? ICON.done : String(i + 1)),
      h('div', { class: 'step-text' }, h('b', null, s.title), h('small', null, s.detail)),
      s.state === 'auto' && h('span', { class: 'tag' }, 'Automatic'),
      s.state === 'auto' && s.action && h('button', { class: 'btn small', onclick: s.action.run }, s.action.label),
      s.action && s.state !== 'later' && s.state !== 'auto' && h('button', { class: 'btn small' + (s === next ? ' primary' : ''), onclick: s.action.run }, s.action.label),
      s.action && s.state === 'later' && s.id === 'ldgflaps' && h('button', { class: 'btn small', onclick: s.action.run }, s.action.label)))));
}
