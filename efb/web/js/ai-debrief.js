// AI debrief: when a flight is closed, a language model looks at the numbers of the flight and writes a captain's
// debrief: a score out of 10, a verdict, what went well and what to work on. Set up in Settings > AI debrief, with
// the NAVDECK AI that comes built in (no key needed), a free online service with the pilot's own key (Groq, Google
// Gemini or OpenRouter), or your own Ollama server (on the home network, or through a tunnel with an access key).
// Only the numbers of the flight are sent, and it can be switched off. The result is saved with the flight, so it is only asked for once.

// The online services all speak the OpenAI chat format. A free key comes from each service's website.
export const AI_SERVICES = {
  groq: { name: 'Groq (free)', base: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', keyUrl: 'https://console.groq.com/keys' },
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
  const res = await fetch('/api/ai/debrief', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ facts, prompt: DEBRIEF_PROMPT, pilot: pilotCode(), check }) });
  let out = {};
  try { out = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !out.ok) throw new Error(out.error === 'not allowed' ? 'The NAVDECK AI is not switched on yet.' : out.error || `The NAVDECK AI answered ${res.status}.`);
  return out;
}

// Everything the EFB recorded about the flight, phase by phase, in words the model can work with: plan against
// actual, every gate of the approach, the touchdown with the wind on the runway, the ride, fuel at each waypoint,
// and the pilot's recent landings for comparison. Only numbers the EFB recorded; nothing made up.
const n0 = v => (v == null || !isFinite(v) ? null : num(v));
const mins = (a, b) => (a && b ? Math.round((new Date(b) - new Date(a)) / 60000) : null);
const hhmm = iso => (iso ? new Date(iso).toISOString().slice(11, 16) + 'z' : '--');
const late = m => (m == null ? 'unknown' : m > 1 ? `${m} min late` : m < -1 ? `${-m} min early` : 'on time');
const signed = v => (v == null ? '' : (v >= 0 ? '+' : '') + num(v));
// wind on a runway: headwind (+) or tailwind (-), and crosswind from the left or right
function windOn(rwy, dir, kt) {
  const hdg = parseInt(String(rwy || '').replace(/\D/g, ''), 10) * 10;
  if (!hdg || dir == null || kt == null) return null;
  const a = (dir - hdg) * Math.PI / 180;
  const head = Math.round(kt * Math.cos(a)), cross = Math.round(kt * Math.sin(a));
  return `${head >= 0 ? head + ' kt headwind' : -head + ' kt tailwind'}, ${Math.abs(cross)} kt crosswind from the ${cross >= 0 ? 'right' : 'left'} (approximate, runway heading ${hdg}°)`;
}

export function flightFacts(f, st = S.settings, extra = {}) {
  const l = f.landing || {}, ap = f.approach || {}, t = f.times || {}, fu = f.fuel || {}, pl = f.plan || {}, r = f.ride || {};
  const ot = onTime(f), pax = passengerScore(f), econ = economics(f, st);
  const out = [];
  const sec = (title, lines) => { const x = [].concat(lines || []).flat().filter(Boolean); if (x.length) out.push(`## ${title}`, ...x.map(v => '- ' + v), ''); };

  sec('Flight', [
    `${f.flightNo || f.callsign || 'Flight'}${f.airline ? ' (' + f.airline + ')' : ''}: ${f.depName || ''} ${f.dep} to ${f.arrName || ''} ${f.arr}${f.altn ? ', alternate ' + f.altn : ''}.`,
    `Aircraft ${f.type || 'unknown'} ${f.reg || ''}. Route ${f.route || 'not recorded'}. Cruise ${f.cruiseFl || 'unknown'}, ${n0(f.distanceNm) ?? '?'} nm, cost index ${f.costIndex ?? '?'}.`,
    pl.pax != null && `Load: ${pl.pax} of ${pl.seats ?? '?'} seats, ${pl.bags ?? '?'} bags, ${n0(pl.cargo) ?? 0} kg cargo.`,
    pl.estTow != null && `Weights (planned): ZFW ${n0(pl.estZfw)} kg (max ${n0(pl.maxZfw)}), take-off ${n0(pl.estTow)} kg (max ${n0(pl.maxTow)}), landing ${n0(pl.estLdw)} kg (max ${n0(pl.maxLdw)}).`,
    f.diversion && `DIVERTED to ${f.diversion.to} instead of ${f.arr}: ${f.diversion.reason || 'no reason given'}.`,
    f.crash && `THE AIRCRAFT CRASHED: ${f.crash.reason || 'no reason recorded'}.`,
  ]);
  sec('Schedule', [
    `Planned: off blocks ${hhmm(t.std)}, on blocks ${hhmm(t.sta)}, block ${t.planBlockMin ?? '?'} min, air ${t.planAirMin ?? '?'} min.`,
    `Actual: off blocks ${hhmm(t.out)}, take-off ${hhmm(t.off)}, landing ${hhmm(t.on)}, on blocks ${hhmm(t.in)}.`,
    `Taxi out ${mins(t.out, t.off) ?? '?'} min, air time ${mins(t.off, t.on) ?? '?'} min, taxi in ${mins(t.on, t.in) ?? '?'} min, block ${mins(t.out, t.in) ?? '?'} min.`,
    `Departure ${late(ot.depDelayMin)}, arrival ${late(ot.arrDelayMin)}.`,
    ot.codes.length && `Delay codes: ${ot.codes.map(c => `${c.code} ${c.minutes} min ${c.text}`).join('; ')}.`,
    (t.tsat || t.ctot) && `Slots: TSAT ${hhmm(t.tsat)}, CTOT ${hhmm(t.ctot)}.`,
  ]);
  const burnTaxi = fu.out != null && fu.off != null ? fu.out - fu.off : null, burnTrip = fu.off != null && fu.on != null ? fu.off - fu.on : null;
  sec('Fuel (kg)', [
    `Plan: ramp ${n0(fu.planRamp)}, taxi ${n0(fu.planTaxi)}, trip ${n0(fu.planTrip)}, landing ${n0(fu.planLanding)}, alternate ${n0(fu.planAltn)}, reserve ${n0(fu.planReserve)}.`,
    `Actual: at off blocks ${n0(fu.out)}${fu.planRamp != null && fu.out != null ? ` (${signed(fu.out - fu.planRamp)} against plan)` : ''}, at take-off ${n0(fu.off)}, at landing ${n0(fu.on)}, on blocks ${n0(fu.in)}.`,
    burnTaxi != null && `Taxi-out burn ${n0(burnTaxi)} (plan ${n0(fu.planTaxi)}). Trip burn ${n0(burnTrip)} (plan ${n0(fu.planTrip)}, ${signed(burnTrip - (fu.planTrip || 0))}).`,
    fu.on != null && fu.planLanding != null && `Landing fuel ${signed(fu.on - fu.planLanding)} against plan. Final reserve plus alternate would be ${n0((fu.planReserve || 0) + (fu.planAltn || 0))}.`,
    fu.uplift != null && `Fuel uplift ${n0(fu.uplift)}.`,
    (f.fuelChecks || []).length && `Fuel checks by the pilot: ${f.fuelChecks.map(c => `${hhmm(c.time)} ${n0(c.fob)} (plan ${n0(c.plan)})`).join('; ')}.`,
  ]);
  const nav = (f.navlog || []).filter(w => w.ata || w.fob != null);
  sec('Navlog (planned against actual at each fix)', nav.slice(0, 30).map(w =>
    `${w.ident}: ${w.ata ? 'passed ' + hhmm(w.ata) + (t.off ? ` (${mins(t.off, w.ata)} min after take-off, plan ${Math.round((w.planT || 0) / 60)})` : '') : 'not passed'}, altitude ${n0(w.alt) ?? '?'} ft (plan ${n0(w.planAlt) ?? '?'}), fuel ${n0(w.fob) ?? '?'} (plan ${n0(w.planFob) ?? '?'}, ${w.fob != null && w.planFob != null ? signed(w.fob - w.planFob) : '?'}).`));
  sec('Take-off, climb, cruise and descent (what the passengers felt)', [
    f.depRwy && `Departure runway ${f.depRwy}.`,
    f.flaps?.takeoff && `Take-off flaps ${f.flaps.takeoff}${f.flaps.takeoffAuto ? ' (read from the simulator)' : ''}.`,
    r.takeoffPitch != null && `Highest pitch in the first two minutes after take-off ${num(r.takeoffPitch, 1)}°; highest bank then ${num(r.takeoffBank ?? 0, 1)}°.`,
    r.bank != null && `Steepest bank in flight ${num(r.bank, 1)}° (passengers only mind more than 37°).`,
    (r.gMax != null || r.gMin != null) && `G force in flight from ${num(r.gMin ?? 1, 2)} to ${num(r.gMax ?? 1, 2)} G.`,
    r.descentFpm != null && `Fastest descent above 1,000 ft ${n0(r.descentFpm)} fpm.`,
    r.stallWarnings && `Stall warning ${r.stallWarnings} time${r.stallWarnings > 1 ? 's' : ''} in flight.`,
    r.overspeeds && `Overspeed warning ${r.overspeeds} time${r.overspeeds > 1 ? 's' : ''} in flight.`,
  ]);
  const gate = g => g && `At ${num(g.ft)} ft (${num(g.distNm, 1)} nm out): ${g.stable ? 'STABLE' : 'UNSTABLE'}, ${n0(g.ias) ?? '?'} kt, ${n0(g.vs) ?? '?'} fpm, ${g.devFt >= 0 ? num(g.devFt) + ' ft above' : num(-g.devFt) + ' ft below'} a 3° glidepath${(g.reasons || []).length ? ': ' + g.reasons.join(', ') : ''}.`;
  sec('Approach', [
    ap.score != null && `Approach score ${ap.score}/100 (${ap.stable ? 'stable' : 'unstable'} overall). Approach speed (Vapp) ${ap.vapp ?? 'not known'} kt.`,
    (ap.gates || []).map(gate),
    ap.maxSinkFpm != null && `Highest sink rate below 1,000 ft ${n0(ap.maxSinkFpm)} fpm.`,
    ap.avgDevFt != null && `Average distance from a 3° glidepath between 1,500 and 100 ft: ${n0(ap.avgDevFt)} ft.`,
    ap.speedRangeKt != null && `Speed varied by ${n0(ap.speedRangeKt)} kt below 1,000 ft.`,
    f.arrRwy && l.runway && f.arrRwy !== l.runway && `Planned runway ${f.arrRwy}, landed on ${l.runway}.`,
  ]);
  sec('Touchdown and landing roll', [
    l.rate != null && `Touchdown rate ${n0(l.rate)} fpm (60 to 240 is good, over 600 is a hard landing, ${num(st.hardLandingFpm || 600)} is this pilot's hard-landing limit).`,
    l.peakG != null && `Peak G at touchdown ${num(l.peakG, 2)}.`,
    l.iasKt != null && `Indicated speed at touchdown ${n0(l.iasKt)} kt${ap.vapp ? ` (Vapp ${ap.vapp} kt, ${signed(l.iasKt - ap.vapp)})` : ''}, ground speed ${n0(l.gsKt) ?? '?'} kt.`,
    l.pitch != null && `Pitch at touchdown ${num(l.pitch, 1)}°, bank ${num(l.bank ?? 0, 1)}°.`,
    l.flareFt != null && `Flare started at ${n0(l.flareFt)} ft.`,
    l.windKt != null && `Wind at touchdown ${n0(l.windDir)}° ${n0(l.windKt)} kt${windOn(l.runway || f.arrRwy, l.windDir, l.windKt) ? ': ' + windOn(l.runway || f.arrRwy, l.windDir, l.windKt) : ''}.`,
    l.distFt != null && `Touched down ${n0(l.distFt)} ft past the threshold of runway ${l.runway || '?'}${l.airport ? ' at ' + l.airport : ''}${l.lengthFt ? `, ${n0(l.lengthFt)} ft long and ${n0(l.widthFt)} ft wide (the touchdown zone is about 1,000 to 3,000 ft)` : ''}.`,
    l.offsetFt != null && `${num(Math.abs(l.offsetFt), 1)} ft ${l.offsetFt >= 0 ? 'right' : 'left'} of the centreline.`,
    l.rolloutFt != null && `Landing roll ${n0(l.rolloutFt)} ft.`,
    f.flaps?.landing && `Landing flaps ${f.flaps.landing}${f.flaps.landingAuto ? ' (read from the simulator)' : ''}.`,
  ]);
  sec('Weather at the arrival airport (latest report)', [extra.metar && `METAR ${extra.metar}`, extra.taf && `TAF ${extra.taf}`]);
  sec('Go-arounds, faults and reports', [
    (f.goArounds || []).length ? f.goArounds.map(g => `${g.kind === 'touchgo' ? 'Touch-and-go' : 'Go-around'}${g.time ? ' at ' + hhmm(g.time) : ''}: ${g.reason || 'no reason given'}.`) : 'No go-arounds.',
    (f.faults || []).length ? `Aircraft faults: ${f.faults.map(x => `${x.message || x.label}${x.time ? ' at ' + hhmm(x.time) : ''}`).join('; ')}.` : 'No aircraft faults.',
    (f.safety || []).length && `Safety reports filed: ${f.safety.length}.`,
  ]);
  sec('Passengers and the airline', [
    `Passengers rated the flight ${pax.stars} of 5 stars${pax.factors.length ? ': ' + pax.factors.map(x => x.text).join('; ') : ''}.`,
    econ.profit != null && `The flight ${econ.profit >= 0 ? 'made' : 'lost'} ${money(Math.abs(econ.profit), econ.currency)}.`,
  ]);
  const past = (S.history || []).filter(x => x.id !== f.id && x.rate != null).slice(0, 10);
  sec('This pilot\'s recent flights', past.length > 1 && [
    `Last ${past.length} landings: ${past.map(x => Math.round(x.rate)).join(', ')} fpm (average ${Math.round(past.reduce((a, x) => a + x.rate, 0) / past.length)}).`,
    past.some(x => x.arrFuelDiffKg != null) && `Arrival fuel against plan on recent flights: ${past.filter(x => x.arrFuelDiffKg != null).map(x => signed(x.arrFuelDiffKg)).join(', ')} kg.`,
    past.some(x => x.goArounds) && `${past.filter(x => x.goArounds).length} of them had a go-around.`,
  ]);
  return out.join('\n').trim();
}

// What the training captain is asked to do. The same instructions go to every AI service, the built-in one too.
export const DEBRIEF_PROMPT = `You are a senior airline training captain giving a pilot a thorough debrief after a flight in a flight simulator.
The user message holds everything the EFB recorded, phase by phase. Read all of it before you judge.

How to debrief:
- Go through the whole flight: punctuality, taxi, take-off, climb, cruise, fuel management, descent, the approach gates, the touchdown and the roll-out, and the passengers' comfort.
- Link causes and effects, like a real training captain. For example: fast or high at the gates often leads to a long flare, a float and a long or hard touchdown; a late flare causes a firm landing; a crosswind explains a centreline offset or bank at touchdown; a tailwind or high weight explains a long landing roll; a steep descent or a late descent explains a rushed approach; extra fuel at landing can mean fuel was carried that cost money; a late arrival can come from a late pushback, a long taxi or a slow cruise.
- Say what probably caused each problem, using the numbers. If something is unclear from the data, say what it could be rather than inventing facts.
- Give concrete tips a simulator pilot can use next flight (speeds, heights, technique, planning), not generic advice.
- Compare with the pilot's recent flights when they are given (getting better, or a pattern that keeps coming back).
- Be honest but encouraging. Use British English. Do not mention data that was not recorded as if it were bad.
Typical good values for an airliner: touchdown 60 to 240 fpm, peak G under 1.4, touchdown 1,000 to 2,000 ft past the threshold, within 10 ft of the centreline, stable at 1,000 and 500 ft, bank under 37°, landing fuel close to plan.

Answer with JSON only, in exactly this shape:
{"score": <whole number 1 to 10 for the whole flight>,
 "verdict": "<three to six words>",
 "summary": "<three to five sentences: the story of the flight and the main lesson>",
 "phases": [{"phase": "<Departure, Cruise, Fuel, Approach, Landing, Punctuality or Passengers>", "rating": "<good, ok or poor>", "note": "<one or two sentences with the numbers>"}],
 "good": [{"point": "<what went well>", "why": "<the numbers that show it, and why it matters>"}],
 "improve": [{"point": "<what to work on>", "cause": "<what most likely caused it, from the data>", "tip": "<how to do it better next time>"}]}
Give two to five items in good and improve, and only include phases the data covers.`;

const PROMPT = facts => DEBRIEF_PROMPT + '\n\nThe recorded facts of the flight:\n' + facts;

// the latest weather at the arrival airport, if the EFB can get it quickly
async function arrivalWeather(f) {
  const id = f.diversion?.to || f.arr;
  if (!id) return {};
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 5000);
    const res = await fetch('/api/weather?ids=' + encodeURIComponent(id), { signal: ctl.signal }); clearTimeout(tm);
    const a = (await res.json())?.airports?.[id] || {};
    return { metar: a.metar?.rawOb || '', taf: a.taf?.rawTAF || '' };
  } catch { return {}; }
}

// The JSON in a model's answer (some wrap it in text or a code block).
const jsonIn = text => { const m = String(text || '').match(/\{[\s\S]*\}/); return JSON.parse(m ? m[0] : '{}'); };

// The model's answer, tidied: a whole score 1 to 10, at most six points a list, and each point with its reasons.
// (Older debriefs and simpler models give plain strings; those still work.)
function shape(j, model) {
  const txt = (v, n) => String(v ?? '').trim().slice(0, n);
  const item = (x, keys) => (typeof x === 'string' ? { point: txt(x, 300) } : x && typeof x === 'object'
    ? Object.fromEntries(['point', ...keys].map(k => [k, txt(x[k], 400)]).filter(([, v]) => v)) : null);
  const list = (v, keys) => (Array.isArray(v) ? v.map(x => item(x, keys)).filter(x => x?.point).slice(0, 6) : []);
  const phases = (Array.isArray(j.phases) ? j.phases : []).filter(p => p && p.phase && p.note).slice(0, 8)
    .map(p => ({ phase: txt(p.phase, 30), rating: /good|ok|poor/i.test(p.rating) ? String(p.rating).toLowerCase().match(/good|ok|poor/)[0] : '', note: txt(p.note, 400) }));
  return {
    score: Math.max(1, Math.min(10, Math.round(+j.score || 0))) || null,
    verdict: txt(j.verdict, 80), summary: txt(j.summary, 1200), phases,
    good: list(j.good, ['why']), improve: list(j.improve, ['cause', 'tip']), model, time: nowIso(),
  };
}

// Ask the model: Ollama's /api/generate, or /chat/completions on an OpenAI-compatible service.
export async function askAi(f = S.flight, st = S.settings) {
  const t = aiTarget(st);
  const headers = { 'Content-Type': 'application/json' };
  if (t.key) headers.Authorization = 'Bearer ' + t.key;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 150000);
  try {
    const facts = flightFacts(f, st, await arrivalWeather(f));
    if (t.kind === 'navdeck') {
      const out = await askNavdeck(facts);
      return shape(jsonIn(out.text), out.model || 'NAVDECK AI');
    }
    const prompt = PROMPT(facts);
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
      const pt = x => (typeof x === 'string' ? { point: x } : x);
      box.replaceChildren(head, h('div', { class: 'ai-body' },
        h('div', { class: 'ai-score ' + (d.score >= 8 ? 'good' : d.score >= 5 ? 'warn' : 'bad') }, h('b', null, d.score ?? '--'), h('small', null, 'OUT OF 10')),
        h('div', { class: 'ai-text' }, h('b', null, d.verdict), h('p', null, d.summary))),
        (d.phases || []).length ? h('div', { class: 'ai-phases' }, d.phases.map(p => h('div', { class: 'ai-phase ' + (p.rating || '') }, h('span', null, p.phase), h('p', null, p.note)))) : null,
        h('div', { class: 'ai-lists' },
          d.good.length ? h('div', null, h('span', null, 'Went well'), h('ul', null, d.good.map(pt).map(x => h('li', null, h('b', null, x.point), x.why && h('small', null, x.why))))) : null,
          d.improve.length ? h('div', null, h('span', null, 'To work on'), h('ul', null, d.improve.map(pt).map(x => h('li', { class: 'warn' }, h('b', null, x.point),
            x.cause && h('small', null, h('em', null, 'Likely cause: '), x.cause), x.tip && h('small', { class: 'tip' }, h('em', null, 'Next time: '), x.tip))))) : null),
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
