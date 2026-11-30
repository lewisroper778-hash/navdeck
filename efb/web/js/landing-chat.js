// A little chat message about the landing, from the cabin, depending on the landing rate.
// The same flight always gets the same message (picked from the flight and the landing), so it does not change on refresh.
import { h } from './core.js';
import { rateRating } from './widgets.js';

const LINES = {
  butter: [
    ['Cabin crew', 'Did we land yet? Not a single cup moved in the galley. Absolute butter, Captain!'],
    ['Passenger 14C', 'I genuinely did not feel that. Are we on the ground?'],
    ['Purser', 'Passengers are applauding. I think someone just asked for your autograph.'],
    ['First officer', "That's going straight in the training video. Greaser of the year."],
    ['Passenger 3A', 'My coffee did not even ripple. Who is flying this, a magician?'],
  ],
  smooth: [
    ['Cabin crew', 'Lovely and smooth, Captain. The cabin barely noticed.'],
    ['Passenger 22F', 'Very nice landing! Five stars from row 22.'],
    ['Purser', 'Gentle touchdown, well done. The trolleys stayed exactly where we left them.'],
    ['First officer', 'Nice one. Right on the money.'],
  ],
  normal: [
    ['Cabin crew', 'Normal arrival, all good back here. Welcome to the destination!'],
    ['Passenger 9D', "Solid landing. That's how it should be done."],
    ['First officer', 'Positive touchdown, nicely done. Standard stuff.'],
    ['Purser', 'Thank you Captain, cabin is secure and everyone is happy.'],
  ],
  firm: [
    ['Cabin crew', 'Bit of a firm one there! A few overhead bins had something to say.'],
    ['Passenger 17B', 'Well, I am definitely awake now.'],
    ['First officer', 'Firm, but safe on a short runway. We can call it a "positive" landing.'],
    ['Purser', "One or two coffees ended up on laps. We'll sort it."],
  ],
  hard: [
    ['Cabin crew', "Captain... I think the oxygen masks thought about it for a second. Everyone's OK though!"],
    ['Passenger 31A', 'Was that the runway or did we hit a speed bump?'],
    ['Purser', 'That rattled the galley. I will need a minute to put the carts back together.'],
    ['First officer', "Might want to have a word with engineering about that one. Hard landing logged."],
  ],
  veryhard: [
    ['Cabin crew', 'CAPTAIN! Everyone is fine, but the galley is not. That needs a hard landing report.'],
    ['Passenger 12E', 'Is it always like this? I think my fillings came loose.'],
    ['Engineering', 'We have seen the landing. Please leave the aircraft where it is. We are on our way.'],
    ['First officer', 'Well... we are definitely down. I will start the hard landing paperwork.'],
  ],
};

const bucket = fpm => (fpm < 120 ? 'butter' : fpm < 250 ? 'smooth' : fpm < 400 ? 'normal' : fpm < 600 ? 'firm' : fpm < 800 ? 'hard' : 'veryhard');
const TONE = { butter: 'good', smooth: 'good', normal: 'accent', firm: 'warn', hard: 'bad', veryhard: 'bad' };

// { from, text, rating, tone } for the flight's landing, or null before touchdown.
export function landingChat(f) {
  const rate = f?.landing?.rate;
  if (rate == null) return null;
  const b = bucket(rate);
  const seed = [...String(f.id || '') + String(Math.round(rate)) + String(f.times?.on || '')].reduce((a, c) => (a * 33 + c.charCodeAt(0)) >>> 0, 5381);
  const [from, text] = LINES[b][seed % LINES[b].length];
  return { from, text, rating: rateRating(rate), rate: Math.round(rate), tone: TONE[b] };
}

const initials = name => name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

// The chat bubble: avatar, who is talking, the message and the landing rate.
export function chatBubble(f, opts = {}) {
  const c = landingChat(f);
  if (!c) return null;
  return h('div', { class: `chat tone-${c.tone}${opts.pop ? ' pop' : ''}`, role: 'status' },
    h('span', { class: 'chat-avatar' }, initials(c.from)),
    h('div', { class: 'chat-body' },
      h('div', { class: 'chat-meta' }, h('b', null, c.from), h('span', null, `${c.rate} fpm · ${c.rating}`)),
      h('div', { class: 'chat-text' }, c.text)),
    opts.onClose ? h('button', { class: 'chat-x', 'aria-label': 'Close', onclick: opts.onClose }, '✕') : null);
}
