// AI debrief: when a flight is closed, a language model looks at the numbers of the flight and writes a captain's
// debrief: a score out of 10, a verdict, what went well and what to work on. Set up in Settings > AI debrief, with
// the NAVDECK AI that comes built in (no key needed), a free online service with the pilot's own key (Groq, Google
// Gemini or OpenRouter), or your own Ollama server (on the home network, or through a tunnel with an access key).
// Only the numbers of the flight are sent, and it can be switched off. The result is saved with the flight, so it is only asked for once.

// The online services all speak the OpenAI chat format. A free key comes from each service's website.
export const AI_SERVICES = {
  groq: { name: 'Groq (free)', base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', keyUrl: 'https://console.groq.com/keys' },
  gemini: { name: 'Google Gemini (free)', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', keyUrl: 'https://aistudio.google.com/apikey' },
  openrouter: { name: 'OpenRouter (free models)', base: 'https://openrouter.ai/api/v1', model: 'openrouter/free', keyUrl: 'https://openrouter.ai/keys' },
};
// Built in: this version of the EFB comes with the NAVDECK AI (the NAVDECK Google script holds the key), so nobody
// needs a key of their own. Then it is the standard choice; otherwise Groq with the pilot's own free key.
export const builtInAi = () => !!S.info?.aiBuiltIn;
export const aiProvider = (st = S.settings) => st?.aiProvider || (builtInAi() ? 'navdeck' : 'groq');
// where to send it: NAVDECK's own, an online service, an OpenAI-compatible address, or an Ollama server
export function aiTarget(st = S.settings) {
  const provider = aiProvider(st);
  if (provider === 'navdeck') return { kind: 'navdeck', model: '' };
  const svc = AI_SERVICES[provider];
  if (svc) return { kind: 'openai', base: svc.base, model: st.aiModel || svc.model, key: st.aiKey };
  const base = String(st.aiUrl || '').trim().replace(/\/+$/, '');
  return { kind: provider === 'openai' ? 'openai' : 'ollama', base, model: st.aiModel || (provider === 'openai' ? '' : 'llama3.1:8b'), key: st.aiKey };
}
import { S, h, num, setF, nowIso } from './core.js';
import { passengerScore, onTime, economics, money } from './scores.js';
import { flapsText } from './flaps.js';

// On by default when the AI is built in (it can be switched off in Settings); with your own key, once set up.
export const aiOn = (st = S.settings) => st?.aiOn ?? builtInAi();
export const aiReady = st => {
  if (!aiOn(st)) return false;
  const p = aiProvider(st);
  return p === 'navdeck' ? builtInAi() : AI_SERVICES[p] ? !!st.aiKey : !!String(st.aiUrl || '').trim();
};
// A short code for the pilot, so the daily limit is per pilot without sending their name.
const pilotCode = () => { let x = 2166136261; for (const c of String(S.settings.picName || 'pilot').toLowerCase()) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return (x >>> 0).toString(36); };
async function askNavdeck(facts, check = false) {
  const res = await fetch('/api/ai/debrief', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ facts, pilot: pilotCode(), check }) });
  let out = {};
  try { out = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !out.ok) throw new Error(out.error === 'not allowed' ? 'The NAVDECK AI is not switched on yet.' : out.error || `The NAVDECK AI answered ${res.status}.`);
  return out;
}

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

// The JSON in a model's answer (some wrap it in text or a code block).
const jsonIn = text => { const m = String(text || '').match(/\{[\s\S]*\}/); return JSON.parse(m ? m[0] : '{}'); };

// The model's answer, tidied: a whole score 1 to 10 and at most five points a list.
function shape(j, model) {
  const list = v => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, 5) : []);
  return {
    score: Math.max(1, Math.min(10, Math.round(+j.score || 0))) || null,
    verdict: String(j.verdict || '').slice(0, 80), summary: String(j.summary || '').slice(0, 800),
    good: list(j.good), improve: list(j.improve), model, time: nowIso(),
  };
}

// Ask the model: Ollama's /api/generate, or /chat/completions on an OpenAI-compatible service.
export async function askAi(f = S.flight, st = S.settings) {
  const t = aiTarget(st);
  const headers = { 'Content-Type': 'application/json' };
  if (t.key) headers.Authorization = 'Bearer ' + t.key;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 120000);
  try {
    if (t.kind === 'navdeck') {
      const out = await askNavdeck(flightFacts(f, st));
      return shape(jsonIn(out.text), out.model || 'NAVDECK AI');
    }
    const prompt = PROMPT(flightFacts(f, st));
    const res = t.kind === 'openai'
      ? await fetch(t.base + '/chat/completions', { method: 'POST', headers, signal: ctl.signal,
        body: JSON.stringify({ model: t.model, messages: [{ role: 'user', content: prompt }], temperature: 0.4 }) })
      : await fetch(t.base + '/api/generate', { method: 'POST', headers, signal: ctl.signal,
        body: JSON.stringify({ model: t.model, prompt, stream: false, format: 'json', options: { temperature: 0.4 } }) });
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'The key was not accepted.' : res.status === 429 ? 'The free limit for now has been reached. Try again later.' : `The AI service answered ${res.status}.`);
    const out = await res.json();
    return shape(jsonIn(t.kind === 'openai' ? out.choices?.[0]?.message?.content : out.response), out.model || t.model || '');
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
      box.replaceChildren(head, h('p', { class: 'muted' }, err || 'Ask the AI to rate this flight.'),
        h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'btn small primary', onclick: () => run() }, err ? 'Try again' : 'Rate this flight')));
    }
  };
  const run = async () => {
    if (asking === f.id) return;
    asking = f.id;
    draw('busy');
    try {
      const d = await askAi(f, S.settings);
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

// Settings: check the service answers, and list its models.
export async function testAi(st = S.settings) {
  const t = aiTarget(st);
  if (t.kind === 'navdeck') return [(await askNavdeck('', true)).model || 'NAVDECK AI'];
  const headers = t.key ? { Authorization: 'Bearer ' + t.key } : {};
  const res = await fetch(t.base + (t.kind === 'openai' ? '/models' : '/api/tags'), { headers });
  if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'The key was not accepted.' : `The service answered ${res.status}.`);
  const out = await res.json();
  return t.kind === 'openai' ? (out.data || []).map(m => m.id) : (out.models || []).map(m => m.name);
}
