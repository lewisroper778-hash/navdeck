// Normal checklists for each kind of aircraft, ticked on the Flight page. Original NAVDECK content for flight
// simulation only (not real-world procedures). The checklist for the current phase of flight opens by itself.
import { S, h, setF } from './core.js';

const AIRBUS = {
  name: 'Airbus fly-by-wire',
  lists: {
    start: ['Before start', [['Cockpit preparation', 'Complete'], ['Gear pins and covers', 'Removed'], ['Fuel quantity', '____ kg, checked'], ['Load sheet', 'Checked'], ['Takeoff data (MCDU)', 'Set, cross-checked'], ['Baro reference', 'Set, both'], ['Seat belt signs', 'On'], ['Windows and doors', 'Closed'], ['Beacon', 'On'], ['Parking brake', 'Set']]],
    taxi: ['After start', [['Engine anti-ice', 'As required'], ['Wing anti-ice', 'As required'], ['APU bleed', 'Off'], ['ECAM status', 'Checked'], ['Pitch trim', 'Set for takeoff'], ['Rudder trim', 'Zero'], ['Flaps', 'Set for takeoff'], ['Flight controls', 'Checked']]],
    takeoff: ['Before takeoff', [['Takeoff briefing', 'Confirmed'], ['Flight instruments', 'Checked'], ['Transponder / TCAS', 'TA/RA'], ['ECAM memo', 'Takeoff no blue'], ['Cabin', 'Ready'], ['Packs', 'As required'], ['Strobe and landing lights', 'On'], ['Runway', 'Confirmed, clear']]],
    climb: ['After takeoff', [['Landing gear', 'Up'], ['Flaps', 'Retracted'], ['Packs', 'On'], ['Baro reference (transition)', 'Standard, cross-checked'], ['Seat belt signs', 'As required']]],
    approach: ['Approach', [['Approach briefing', 'Complete'], ['Landing performance', 'Checked'], ['Baro reference', 'QNH ____ set, both'], ['Minimums', '____ set'], ['Seat belt signs', 'On'], ['Auto brake', 'As required'], ['ECAM status', 'Checked']]],
    landing: ['Landing', [['Cabin', 'Secure'], ['Auto thrust', 'Speed or off'], ['ECAM memo', 'Landing no blue'], ['Landing gear', 'Down, three green'], ['Flaps', 'Set for landing'], ['Spoilers', 'Armed']]],
    after: ['After landing', [['Flaps', 'Retracted'], ['Spoilers', 'Disarmed'], ['APU', 'Start'], ['Radar and predictive windshear', 'Off'], ['Strobe and landing lights', 'Off'], ['Transponder', 'As required']]],
    parking: ['Parking', [['Parking brake', 'Set'], ['APU bleed', 'On'], ['Engines', 'Off'], ['Seat belt signs', 'Off'], ['Beacon', 'Off'], ['Fuel pumps', 'Off'], ['Journey log', 'Ready to sign']]],
  },
};

const BOEING = {
  name: 'Jet airliner (conventional)',
  lists: {
    start: ['Before start', [['Flight deck preparation', 'Complete'], ['Fuel', '____ kg, pumps on'], ['Load sheet', 'Checked'], ['FMC (CDU)', 'Set, verified'], ['Takeoff speeds', 'Set'], ['Altimeters', 'Set, cross-checked'], ['Doors', 'Closed'], ['Hydraulics', 'Normal'], ['Anti-collision light', 'On'], ['Parking brake', 'Set']]],
    taxi: ['Before taxi', [['Generators', 'On'], ['Probe heat', 'On'], ['Anti-ice', 'As required'], ['Isolation valve', 'Auto'], ['APU', 'Off'], ['Flaps', '__, green light'], ['Stabiliser trim', '__ units'], ['Flight controls', 'Checked'], ['Ground equipment', 'Clear']]],
    takeoff: ['Before takeoff', [['Takeoff briefing', 'Reviewed'], ['Transponder', 'TA/RA'], ['Cabin', 'Secure'], ['Landing lights', 'On'], ['Strobes', 'On'], ['Runway', 'Confirmed, clear']]],
    climb: ['After takeoff', [['Engine bleeds', 'On'], ['Packs', 'Auto'], ['Landing gear', 'Up and off'], ['Flaps', 'Up, no lights'], ['Altimeters (transition)', 'Standard']]],
    approach: ['Descent and approach', [['Approach briefing', 'Complete'], ['Recall', 'Checked'], ['Autobrake', '__ set'], ['Landing data', 'Vref __, minimums __'], ['Altimeters', 'QNH __ set'], ['Seat belt signs', 'On']]],
    landing: ['Landing', [['Engine start switches', 'Continuous'], ['Speed brake', 'Armed'], ['Landing gear', 'Down'], ['Flaps', '__, green light'], ['Cabin', 'Secure']]],
    after: ['After landing', [['Speed brake', 'Down'], ['Flaps', 'Up'], ['APU', 'Start'], ['Weather radar', 'Off'], ['Landing lights', 'Off'], ['Transponder', 'As required']]],
    parking: ['Shutdown', [['Parking brake', 'Set'], ['Engines', 'Cut off'], ['Fuel pumps', 'Off'], ['Seat belt signs', 'Off'], ['Anti-collision light', 'Off'], ['Probe heat', 'Off'], ['Journey log', 'Ready to sign']]],
  },
};

const REGIONAL = {
  name: 'Regional jet',
  lists: {
    start: ['Before start', [['Cockpit preparation', 'Complete'], ['Fuel', '____ kg, checked'], ['Load sheet', 'Checked'], ['FMS and speeds', 'Set'], ['Altimeters', 'Set'], ['Doors', 'Closed'], ['Beacon', 'On'], ['Parking brake', 'Set']]],
    taxi: ['Before taxi', [['Electrics', 'Normal'], ['Bleeds and packs', 'As required'], ['Anti-ice', 'As required'], ['Trims', 'Set for takeoff'], ['Flaps', 'Set for takeoff'], ['Flight controls', 'Checked']]],
    takeoff: ['Before takeoff', [['Takeoff briefing', 'Reviewed'], ['Transponder', 'TA/RA'], ['Cabin', 'Ready'], ['Exterior lights', 'On'], ['Runway', 'Confirmed, clear']]],
    climb: ['After takeoff', [['Landing gear', 'Up'], ['Flaps', 'Up'], ['Packs', 'On'], ['Altimeters (transition)', 'Standard']]],
    approach: ['Approach', [['Approach briefing', 'Complete'], ['Landing speeds', 'Set'], ['Altimeters', 'QNH __ set'], ['Minimums', 'Set'], ['Seat belt signs', 'On']]],
    landing: ['Landing', [['Landing gear', 'Down, three green'], ['Flaps', 'Set for landing'], ['Spoilers', 'Armed'], ['Cabin', 'Secure']]],
    after: ['After landing', [['Flaps', 'Up'], ['Spoilers', 'Retracted'], ['APU', 'As required'], ['Exterior lights', 'As required'], ['Transponder', 'As required']]],
    parking: ['Parking', [['Parking brake', 'Set'], ['Engines', 'Off'], ['Beacon', 'Off'], ['Seat belt signs', 'Off'], ['Journey log', 'Ready to sign']]],
  },
};

const TURBOPROP = {
  name: 'Turboprop',
  lists: {
    start: ['Before start', [['Cockpit preparation', 'Complete'], ['Fuel', '____ kg, checked'], ['Load sheet', 'Checked'], ['Takeoff data', 'Set'], ['Altimeters', 'Set'], ['Doors', 'Closed'], ['Propeller area', 'Clear'], ['Beacon', 'On'], ['Parking brake', 'Set']]],
    taxi: ['Before taxi', [['Condition levers', 'Auto'], ['Propeller brake', 'Released'], ['Bleeds', 'On'], ['Trims', 'Set for takeoff'], ['Flaps', 'Set for takeoff'], ['Flight controls', 'Checked']]],
    takeoff: ['Before takeoff', [['Takeoff briefing', 'Reviewed'], ['Power management', 'Takeoff'], ['Transponder', 'TA/RA'], ['Cabin', 'Ready'], ['Exterior lights', 'On'], ['Runway', 'Confirmed, clear']]],
    climb: ['After takeoff', [['Landing gear', 'Up'], ['Flaps', 'Up'], ['Power management', 'Climb'], ['Altimeters (transition)', 'Standard']]],
    approach: ['Approach', [['Approach briefing', 'Complete'], ['Landing speeds', 'Set'], ['Altimeters', 'QNH __ set'], ['De-icing', 'As required'], ['Seat belt signs', 'On']]],
    landing: ['Landing', [['Landing gear', 'Down, three green'], ['Flaps', 'Set for landing'], ['Condition levers', 'Max RPM'], ['Cabin', 'Secure']]],
    after: ['After landing', [['Flaps', 'Up'], ['Trims', 'Reset'], ['Exterior lights', 'As required'], ['Transponder', 'As required']]],
    parking: ['Parking', [['Parking brake', 'Set'], ['Condition levers', 'Fuel shut off'], ['Beacon', 'Off'], ['Seat belt signs', 'Off'], ['Journey log', 'Ready to sign']]],
  },
};

const LIGHT = {
  name: 'Light aircraft',
  lists: {
    start: ['Before start', [['Pre-flight inspection', 'Complete'], ['Fuel quantity and selector', 'Checked, both'], ['Seats and belts', 'Secure'], ['Doors', 'Closed'], ['Avionics', 'Off'], ['Mixture', 'Rich'], ['Propeller area', 'Clear'], ['Brakes', 'Set']]],
    taxi: ['After start', [['Oil pressure', 'Green'], ['Avionics', 'On'], ['Altimeter', 'Set'], ['Flight instruments', 'Checked'], ['Brakes', 'Checked']]],
    takeoff: ['Run-up and before takeoff', [['Engine run-up', 'Complete'], ['Magnetos', 'Checked, both'], ['Carb heat', 'Checked, cold'], ['Flight controls', 'Free and correct'], ['Trim', 'Takeoff'], ['Flaps', 'Set'], ['Lights and transponder', 'On, ALT'], ['Runway', 'Clear']]],
    climb: ['Climb', [['Flaps', 'Up'], ['Engine instruments', 'Green'], ['Mixture', 'As required']]],
    approach: ['Approach', [['ATIS / airfield information', 'Received'], ['Altimeter', 'QNH __ set'], ['Fuel selector', 'Both'], ['Mixture', 'Rich'], ['Seat belts', 'Secure']]],
    landing: ['Landing', [['Carb heat', 'As required'], ['Flaps', 'Set for landing'], ['Brakes', 'Checked']]],
    after: ['After landing', [['Flaps', 'Up'], ['Carb heat', 'Cold'], ['Transponder', 'Standby'], ['Landing light', 'Off']]],
    parking: ['Shutdown', [['Avionics', 'Off'], ['Mixture', 'Idle cut-off'], ['Magnetos', 'Off'], ['Master switch', 'Off'], ['Brakes', 'Set'], ['Journey log', 'Ready to sign']]],
  },
};

const ORDER = ['start', 'taxi', 'takeoff', 'climb', 'approach', 'landing', 'after', 'parking'];

export function checklistSet(type) {
  const t = String(type || '').toUpperCase();
  if (/^(A3[1-9]|A2[0-9]N|A19N|A20N|A21N|A318|A319|A320|A321|A33|A34|A35|A38)/.test(t)) return AIRBUS;
  if (/^(B7|B3[789X]M|MD1|MD8|DC|B74|B75|B76|B77|B78)/.test(t)) return BOEING;
  if (/^(CRJ|E1|E2|E7|E17|E19|BCS|A22|B46|RJ)/.test(t)) return REGIONAL;
  if (/^(AT[4-7]|DH8|DHC|SF34|D328|J41|PC12|C208|B350|BE20)/.test(t)) return TURBOPROP;
  if (t && !/^(A|B7)/.test(t)) return LIGHT;
  return t ? BOEING : AIRBUS;
}

// The list for the current phase: from the recorded times and the tracking phase.
export function currentList(f, stage) {
  const t = f.times || {};
  if (t.in || stage === 4) return 'parking';
  if (t.on || stage === 3) return 'after';
  if (t.off || stage === 2) {
    const mins = t.off ? (Date.now() - Date.parse(t.off)) / 60000 : 99;
    return mins < 12 ? 'climb' : 'approach';
  }
  if (t.out || stage === 1) return 'takeoff';
  return 'start';
}

let shown = null;   // list picked by the pilot (until the phase changes)
let shownFor = '';

export function checklistCard() {
  const f = S.flight;
  const set = checklistSet(f.type);
  const auto = currentList(f, S.sim.stage);
  if (shownFor !== f.id + auto) { shown = auto; shownFor = f.id + auto; }
  const id = shown;
  const [title, items] = set.lists[id];
  const done = new Set((f.checklists?.[id]) || []);
  const complete = done.size >= items.length;
  const save = next => setF(['checklists'], { ...(f.checklists || {}), [id]: [...next].sort((a, b) => a - b) });
  const toggleItem = i => { const next = new Set(done); next.has(i) ? next.delete(i) : next.add(i); save(next); };
  return h('div', { class: 'card c12 cl-card', id: 'cl-card' },
    h('h3', null, 'Checklist', h('span', { class: 'spacer' }), h('small', { class: 'muted', style: { textTransform: 'none', letterSpacing: 0 } }, set.name + (f.type ? ' (' + f.type + ')' : ''))),
    h('div', { class: 'cl-tabs' }, ORDER.map(k => {
      const n = (f.checklists?.[k] || []).length, total = set.lists[k][1].length;
      return h('button', { class: 'cl-tab' + (k === id ? ' on' : '') + (n >= total ? ' done' : '') + (k === auto ? ' now' : ''), type: 'button', onclick: () => { shown = k; document.getElementById('cl-card')?.replaceWith(checklistCard()); } },
        set.lists[k][0], n >= total ? h('span', null, '✓') : k === auto ? h('span', { class: 'cl-now' }, 'now') : null);
    })),
    h('ol', { class: 'cl-items' + (complete ? ' complete' : '') }, items.map(([challenge, response], i) => h('li', { class: done.has(i) ? 'ticked' : '', onclick: () => !f.closed && toggleItem(i) },
      h('span', { class: 'cl-box' }, done.has(i) ? '✓' : ''), h('span', { class: 'cl-c' }, challenge), h('span', { class: 'cl-dots' }), h('span', { class: 'cl-r' }, response)))),
    h('div', { class: 'cl-foot' },
      complete ? h('span', { class: 'cl-stamp' }, `${title} checklist complete`) : h('small', { class: 'muted' }, `${done.size} of ${items.length} items`),
      h('span', { class: 'spacer' }),
      !complete && !f.closed ? h('button', { class: 'btn small', onclick: () => save(new Set(items.map((_, i) => i))) }, 'Tick all') : null,
      done.size && !f.closed ? h('button', { class: 'btn small', onclick: () => save(new Set()) }, 'Reset') : null),
    h('small', { class: 'muted cl-note' }, 'NAVDECK checklists for flight simulation only. Use the procedures of the aircraft you fly in the simulator.'));
}
