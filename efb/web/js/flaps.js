// Flap settings per aircraft type, so the pilot picks from the settings their aircraft actually has.
// Takeoff and landing settings follow the NAVDECK FCOM / QRH fleet data (typical values).
// xw: a typical maximum demonstrated crosswind in knots, for the weather briefing (approximate, for the simulator only).
import { S, h, setF } from './core.js';
import { modal } from './widgets.js';

const FAMILIES = [
  { name: 'Airbus A220', typ: ['2', '4'], xw: 35, re: /^(BCS1|BCS3|A22\d)/, to: ['1', '2', '3'], ldg: ['4', '5'] },
  { name: 'Airbus A320 family', typ: ['1+F', '3'], xw: 38, re: /^(A318|A319|A320|A321|A19N|A20N|A21N)/, to: ['1+F', '2', '3'], ldg: ['3', 'FULL'] },
  { name: 'Airbus A300 / A310', typ: ['15/15', '30/40'], xw: 35, re: /^(A30B|A306|A310|A3ST)/, to: ['15/0', '15/15', '15/20'], ldg: ['15/20', '30/40'] },
  { name: 'Airbus A330 / A340 / A350 / A380', typ: ['1+F', '3'], xw: 40, re: /^(A33|A34|A35|A38)/, to: ['1+F', '2', '3'], ldg: ['3', 'FULL'] },
  { name: 'Boeing 737', typ: ['5', '30'], xw: 33, re: /^(B73|B37M|B38M|B39M|B3XM)/, to: ['1', '5', '10', '15', '25'], ldg: ['15', '30', '40'] },
  { name: 'Boeing 747', typ: ['20', '25'], xw: 30, re: /^B74/, to: ['10', '20'], ldg: ['25', '30'] },
  { name: 'Boeing 757 / 767', typ: ['15', '25'], xw: 35, re: /^(B75|B76)/, to: ['5', '15', '20'], ldg: ['25', '30'] },
  { name: 'Boeing 777', typ: ['15', '30'], xw: 38, re: /^B77/, to: ['5', '15', '20'], ldg: ['25', '30'] },
  { name: 'Boeing 787', typ: ['15', '25'], xw: 38, re: /^B78/, to: ['5', '15', '17', '18', '20'], ldg: ['25', '30'] },
  { name: 'McDonnell Douglas MD-11', typ: ['22', '35'], xw: 35, re: /^MD11/, to: ['15', '22', '25', '28'], ldg: ['35', '50'] },
  { name: 'McDonnell Douglas MD-80', typ: ['11', '40'], xw: 30, re: /^MD8/, to: ['0', '5', '11', '15', '24'], ldg: ['28', '40'] },
  { name: 'Embraer E-Jets', typ: ['2', 'FULL'], xw: 30, re: /^(E17|E75|E19|E29|E2)/, to: ['1', '2', '3', '4'], ldg: ['5', 'FULL'] },
  { name: 'Bombardier CRJ', typ: ['8', '45'], xw: 27, re: /^CRJ/, to: ['1', '8', '20'], ldg: ['30', '45'] },
  { name: 'ATR 42 / 72', typ: ['15', '30'], xw: 35, re: /^AT[4-7]/, to: ['0', '15'], ldg: ['15', '30'] },
  { name: 'De Havilland Dash 8', typ: ['10', '35'], xw: 32, re: /^DH8/, to: ['5', '10', '15'], ldg: ['10', '15', '35'] },
  { name: 'BAe 146 / Avro RJ', typ: ['24', '33'], xw: 30, re: /^(B46|RJ)/, to: ['18', '24', '30'], ldg: ['30', '33'] },
];
// Anything else (general aviation, other airliners): common settings.
const GENERIC = { name: 'Other aircraft', typ: ['5', '30'], xw: 15, to: ['UP / 0', '1', '5', '10', '15', '20'], ldg: ['15', '20', '25', '30', '40', 'FULL'] };

export function flapFamily(type) {
  const t = String(type || '').toUpperCase().trim();
  return FAMILIES.find(x => x.re.test(t)) || GENERIC;
}

export const flapOptions = (type, phase) => flapFamily(type)[phase === 'takeoff' ? 'to' : 'ldg'];
// The usual setting for the type, used by default when the flight reaches off-blocks (takeoff) or take-off (landing).
// Typical values only: the pilot can change any of them.
export const defaultFlap = (type, phase) => flapFamily(type).typ[phase === 'takeoff' ? 0 : 1];
export const flapsText = f => [f.flaps?.takeoff && `T/O ${f.flaps.takeoff}`, f.flaps?.landing && `LDG ${f.flaps.landing}`].filter(Boolean).join('  ·  ');

// Ask for the takeoff or landing flap setting. Resolves true when one was saved.
export async function chooseFlaps(phase) {
  const f = S.flight;
  const fam = flapFamily(f.type);
  const options = flapOptions(f.type, phase);
  const current = f.flaps?.[phase] || '';
  let picked = current;
  const other = h('input', { class: 'input mono', type: 'text', maxlength: 12, placeholder: 'Other setting', value: options.includes(current) ? '' : current });
  const buttons = h('div', { class: 'flap-pick' }, options.map(o => {
    const b = h('button', { class: 'flap-opt' + (o === current ? ' on' : ''), type: 'button' }, o);
    b.addEventListener('click', () => {
      picked = o; other.value = '';
      buttons.querySelectorAll('.flap-opt').forEach(x => x.classList.toggle('on', x === b));
    });
    return b;
  }));
  other.addEventListener('input', () => { picked = other.value.trim().toUpperCase(); buttons.querySelectorAll('.flap-opt').forEach(x => x.classList.remove('on')); });
  const warn = h('div', { class: 'warn-text' });
  const ok = await modal({
    title: phase === 'takeoff' ? 'Takeoff flaps' : 'Landing flaps',
    body: h('div', { class: 'stack' },
      h('p', { class: 'muted' }, `${f.type ? f.type + ', ' : ''}${fam.name}. Choose the flap setting ${phase === 'takeoff' ? 'for takeoff' : 'for landing'}.`),
      buttons, other, warn),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Save', primary: true, validate: () => (picked ? true : (warn.textContent = 'Choose a flap setting.', false)) }],
  });
  if (!ok) return false;
  await setF(['flaps'], { ...(S.flight.flaps || {}), [phase]: picked, [phase + 'Auto']: false });
  return true;
}
