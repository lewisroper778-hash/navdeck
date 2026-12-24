// AI debrief: when a flight is closed, a language model on the pilot's own server (Ollama) looks at the numbers
// of the flight and writes a captain's debrief: a score out of 10, a verdict, what went well and what to work on.
// Set up in Settings > AI debrief. The server can be on the home network (http://truenas.local:11434) or reached
// from anywhere through a tunnel (Tailscale Funnel, Cloudflare Tunnel) with an access key, so friends can use it too.
// Nothing is sent unless it is switched on. The result is saved with the flight, so it is only asked for once.
import { S, h, num, setF, nowIso } from './core.js';
import { passengerScore, onTime, economics, money } from './scores.js';
import { flapsText } from './flaps.js';

export const aiReady = st => !!(st?.aiOn && String(st.aiUrl || '').trim());

// The facts of the flight, in words the model can work with. Only numbers the EFB recorded; nothing made up.
export function flightFacts(f, st = S.settings) {
  const l = f.landing || {}, ap = f.approach || {}, t = f.times || {}, fu = f.fuel || {};
  const ot = onTime(f), pax = passengerScore(f), econ = economics(f, st);
  const fuelVs = fu.on != null && fu.planLanding != null ? fu.on - fu.planLanding : null;
  const lines = [
    `Flight ${f.flightNo || f.callsign || ''} from ${f.dep} to ${f.diversion?.to || f.arr}${f.diversion ? ` (diverted from ${f.arr}: ${f.diversion.reason || 'no reason given'})` : ''}, aircraft ${f.type || 'unknown'} ${f.reg || ''}.`,
    l.rate != null && `Touchdown rate ${num(l.rate)} fpm on runway ${l.runway || 'unknown'}${l.airport ? ' at ' + l.airport : ''}.`,
    l.peakG != null && `Peak G at touchdown ${num(l.peakG, 2)}.`,
    l.distFt != null && `Touchdown ${num(l.distFt)} ft past the threshold${l.lengthFt ? ` on a ${num(l.lengthFt)} ft runway` : ''}.`,
    l.offsetFt != null && `${num(Math.abs(l.offsetFt), 1)} ft ${l.offsetFt >= 0 ? 'right' : 'left'} of the centreline.`,
    l.flareFt != null && `Flare started at ${num(l.flareFt)} ft.`,
    l.gsKt != null && `Ground speed at touchdown ${num(l.gsKt)} kt.`,
    ap.score != null && `Approach score ${ap.score}/100, ${ap.stable ? 'stable' : 'unstable'} at the 1,000 and 500 ft gates${ap.maxSinkFpm ? `, highest sink rate below 1,000 ft ${num(ap.maxSinkFpm)} fpm` : ''}${ap.vapp ? `, approach speed ${ap.vapp} kt` : ''}.`,
    (f.goArounds || []).length ? `${f.goArounds.length} go-around or touch-and-go: ${f.goArounds.map(g => g.reason || 'no reason').join(', ')}.` : 'No go-arounds.',
    fuelVs != null && `Landing fuel ${num(fu.on)} kg against ${num(fu.planLanding)} kg planned (${fuelVs >= 0 ? '+' : ''}${num(fuelVs)} kg).`,
    ot.depDelayMin != null && `Departure ${ot.depDelayMin > 1 ? ot.depDelayMin + ' min late' : ot.depDelayMin < -1 ? -ot.depDelayMin + ' min early' : 'on time'}.`,
    ot.arrDelayMin != null && `Arrival ${ot.arrDelayMin > 1 ? ot.arrDelayMin + ' min late' : ot.arrDelayMin < -1 ? -ot.arrDelayMin + ' min early' : 'on time'}.`,
    `Passengers rated the flight ${pax.stars} of 5 stars${pax.factors.length ? ': ' + pax.factors.map(x => x.text).join('; ') : ''}.`,
    econ.profit != null && `The flight ${econ.profit >= 0 ? 'made' : 'lost'} ${money(Math.abs(econ.profit), econ.currency)}.`,
    f.flaps?.takeoff && `Flaps ${flapsText(f)}.`,
    (f.faults || []).length ? `Aircraft faults: ${f.faults.map(x => x.message || x.label).join(', ')}.` : 'No aircraft faults.',
  ];
  return lines.filter(Boolean).join('\n');
}

const PROMPT = facts => `You are an experienced airline training captain debriefing a pilot after a flight in a flight simulator.
Here are the recorded facts of the flight:
${facts}

Judge the flight like a training captain: the landing (a touchdown of 60 to 240 fpm is good, over 600 fpm is a hard landing),
the approach, fuel management, punctuality and passenger comfort. Be honest but encouraging, and only use the facts above.
Answer with JSON only, in this shape:
{"score": <whole number 1 to 10>, "verdict": "<three to six words>", "summary": "<two or three sentences>",
 "good": ["<short point>", "..."], "improve": ["<short point>", "..."]}`;

// Ask the server. Ollama's /api/generate with stream off and JSON output.
export async function askAi(f = S.flight, st = S.settings) {
  const base = String(st.aiUrl || '').trim().replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json' };
  if (st.aiKey) headers.Authorization = 'Bearer ' + st.aiKey;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 120000);
  try {
    const res = await fetch(base + '/api/generate', {
      method: 'POST', headers, signal: ctl.signal,
      body: JSON.stringify({ model: st.aiModel || 'llama3.1:8b', prompt: PROMPT(flightFacts(f, st)), stream: false, format: 'json', options: { temperature: 0.4 } }),
    });
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'The access key was not accepted.' : `The AI server answered ${res.status}.`);
    const out = await res.json();
    const j = JSON.parse(out.response || '{}');
    const list = v => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, 5) : []);
    return {
      score: Math.max(1, Math.min(10, Math.round(+j.score || 0))) || null,
      verdict: String(j.verdict || '').slice(0, 80), summary: String(j.summary || '').slice(0, 800),
      good: list(j.good), improve: list(j.improve), model: out.model || st.aiModel || '', time: nowIso(),
    };
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'The AI server took too long to answer.' : /Failed to fetch|NetworkError|Load failed/.test(e.message) ? 'The AI server could not be reached.' : e.message);
  } finally { clearTimeout(timer); }
}

// The card on the landing debrief. Asks once per flight; the answer is kept with the flight.
let asking = '';
export function aiCard(f = S.flight) {
  const st = S.settings;
  const box = h('div', { class: 'card c12 ai-card', id: 'ai-card' });
  const draw = (state, err) => {
    const d = f.aiDebrief;
    const head = h('h3', null, 'AI captain\'s debrief', h('span', { class: 'spacer' }), d?.model && h('small', null, d.model));
    if (state === 'busy') {
      box.replaceChildren(head, h('div', { class: 'ai-busy' }, h('span', { class: 'track-dot' }), 'The training captain is looking at your flight…'));
    } else if (d) {
      box.replaceChildren(head, h('div', { class: 'ai-body' },
        h('div', { class: 'ai-score ' + (d.score >= 8 ? 'good' : d.score >= 5 ? 'warn' : 'bad') }, h('b', null, d.score ?? '--'), h('small', null, 'OUT OF 10')),
        h('div', { class: 'ai-text' }, h('b', null, d.verdict), h('p', null, d.summary),
          h('div', { class: 'ai-lists' },
            d.good.length ? h('div', null, h('span', null, 'Went well'), h('ul', null, d.good.map(x => h('li', null, x)))) : null,
            d.improve.length ? h('div', null, h('span', null, 'To work on'), h('ul', null, d.improve.map(x => h('li', { class: 'warn' }, x)))) : null))),
        h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'btn small', onclick: () => run() }, 'Ask again')));
    } else {
      box.replaceChildren(head, h('p', { class: 'muted' }, err || 'Ask the AI on your server to rate this flight.'),
        h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'btn small primary', onclick: () => run() }, err ? 'Try again' : 'Rate this flight')));
    }
  };
  const run = async () => {
    if (asking === f.id) return;
    asking = f.id;
    draw('busy');
    try {
      const d = await askAi(f, st);
      f.aiDebrief = d;
      await setF(['aiDebrief'], d);
    } catch (e) { draw('error', e.message); }
    finally { asking = ''; }
    if (f.aiDebrief) draw();
  };
  if (!aiReady(st)) return null;
  if (f.aiDebrief) draw();
  else if (asking === f.id) draw('busy');
  else { draw('busy'); setTimeout(() => run(), 0); }
  return box;
}

// Settings: check the server answers and has the model.
export async function testAi(st = S.settings) {
  const base = String(st.aiUrl || '').trim().replace(/\/+$/, '');
  const headers = st.aiKey ? { Authorization: 'Bearer ' + st.aiKey } : {};
  const res = await fetch(base + '/api/tags', { headers });
  if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'The access key was not accepted.' : `The server answered ${res.status}.`);
  const models = ((await res.json()).models || []).map(m => m.name);
  return models;
}
