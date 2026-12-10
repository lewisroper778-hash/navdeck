// Cabin: the passenger IFE screen (ife.html) and announcements from the flight deck that appear on it.
import { S, h, setF } from './core.js';
import { toast } from './widgets.js';

const PRESETS = [
  ['Welcome aboard', f => `Good day ladies and gentlemen, this is your captain speaking. Welcome aboard flight ${f.flightNo || ''} to ${f.arr || 'our destination'}. Please sit back and enjoy the flight.`],
  ['Turbulence', () => 'We are expecting some turbulence. Please return to your seats and fasten your seatbelts.'],
  ['Top of descent', f => `We have started our descent into ${f.diversion?.to || f.arr || 'our destination'}. Please make sure your seatbelt is fastened and your seat is upright.`],
  ['Cabin crew, seats for landing', () => 'Cabin crew, please take your seats for landing.'],
  ['Delay', () => 'We are sorry for the delay. We are waiting for clearance and expect to be on our way shortly. Thank you for your patience.'],
  ['Go-around', () => 'You may have noticed we climbed away instead of landing. This is a normal procedure. We will be back on the ground in a few minutes.'],
];

export function cabinCard() {
  const urls = (S.info.urls || []).map(u => u.replace(/\/?$/, '/ife.html'));
  const custom = h('textarea', { class: 'input', rows: 2, placeholder: 'Write your own announcement…', maxlength: 300 });
  const send = async text => {
    if (!text.trim()) return;
    await setF(['ife'], { ...(S.flight.ife || {}), pa: { text: text.trim().slice(0, 300), at: new Date().toISOString() } });
    toast('Announcement sent to the passenger screens.', 'good');
  };
  const last = S.flight.ife?.pa;
  return h('div', { class: 'grid' },
    h('div', { class: 'card c6' },
      h('h3', null, 'Passenger screen (IFE)'),
      h('p', { class: 'muted' }, 'A seat-back style screen for your passengers: welcome, live flight information, safety card, the menu and arrival weather. Open it on another tablet, a phone, a second monitor or as a browser source in OBS.'),
      h('div', { class: 'stack' }, urls.length ? urls.map(u => h('div', { class: 'row' }, h('b', { class: 'mono', style: { flex: 1, wordBreak: 'break-all' } }, u),
        h('button', { class: 'btn small', onclick: () => navigator.clipboard?.writeText(u).then(() => toast('Address copied.', 'good')) }, 'Copy'))) : null,
        h('a', { class: 'btn primary', href: 'ife.html', target: '_blank', rel: 'noopener' }, 'Open the passenger screen'))),
    h('div', { class: 'card c6' },
      h('h3', null, 'Announcements'),
      h('p', { class: 'muted' }, 'Shows on every passenger screen for a few seconds.'),
      h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '8px' } }, PRESETS.map(([label, text]) => h('button', { class: 'btn small', onclick: () => send(text(S.flight)) }, label))),
      custom,
      h('div', { class: 'row' }, h('button', { class: 'btn small primary', onclick: async () => { await send(custom.value); custom.value = ''; } }, 'Send announcement'),
        last && h('small', { class: 'muted' }, `Last: “${last.text.slice(0, 60)}${last.text.length > 60 ? '…' : ''}”`))));
}
