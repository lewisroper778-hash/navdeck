// Career: totals, records, ranks and badges worked out from the logbook (closed flights).
// Also used for the community leaderboard, so every pilot is measured the same way.

export const RANKS = [
  { name: 'Cadet', hours: 0, stripes: 0 },
  { name: 'Second Officer', hours: 10, stripes: 1 },
  { name: 'First Officer', hours: 50, stripes: 2 },
  { name: 'Senior First Officer', hours: 150, stripes: 3 },
  { name: 'Captain', hours: 300, stripes: 4 },
  { name: 'Senior Captain', hours: 600, stripes: 4 },
  { name: 'Training Captain', hours: 1000, stripes: 4 },
  { name: 'Chief Pilot', hours: 2000, stripes: 4 },
];

const WIDE = /^(A30|A31|A33|A34|A35|A38|B74|B76|B77|B78|MD11|DC10|IL96|A124)/;
const PROPS = /^(AT4|AT7|DH8|DHC|C208|PC12|B350|BE20|SF34|D328|J41)/;
const hours = ms => (ms || 0) / 3600000;

export function rankFor(h) {
  let i = 0;
  while (i + 1 < RANKS.length && h >= RANKS[i + 1].hours) i++;
  const next = RANKS[i + 1] || null;
  const progress = next ? (h - RANKS[i].hours) / (next.hours - RANKS[i].hours) : 1;
  return { ...RANKS[i], index: i, next, progress: Math.max(0, Math.min(1, progress)) };
}

// Each badge: how to earn it, and a test on the flights in date order (returns the flight that earned it, or null).
// helpers for the badge tests: each returns the flight on which the badge was earned, or null
const sumUntil = (l, v, target) => { let t = 0; for (const f of l) { t += v(f) || 0; if (t >= target) return f; } return null; };
const runOf = (l, counts, good, n) => { let run = 0; for (const f of l) { if (!counts(f)) continue; run = good(f) ? run + 1 : 0; if (run >= n) return f; } return null; };
const distinctUntil = (l, key, n) => { const seen = new Set(); for (const f of l) { for (const k of [].concat(key(f))) if (k) seen.add(k); if (seen.size >= n) return f; } return null; };

export const BADGES = [
  { id: 'first', name: 'First flight', icon: '✈', how: 'Close your first flight.', test: l => l[0] },
  { id: 'ten', name: 'Ten sectors', icon: '10', how: 'Close 10 flights.', test: l => l[9] },
  { id: 'fifty', name: 'Fifty sectors', icon: '50', how: 'Close 50 flights.', test: l => l[49] },
  { id: 'hundred', name: 'Centurion', icon: '100', how: 'Close 100 flights.', test: l => l[99] },
  { id: 'butter', name: 'Butter', icon: '🧈', how: 'Land at under 60 fpm.', test: l => l.find(f => f.rate != null && f.rate < 60) },
  { id: 'butter10', name: 'Butter collector', icon: '★', how: '10 landings under 120 fpm.', test: l => l.filter(f => f.rate != null && f.rate < 120)[9] },
  { id: 'streak', name: 'Consistent', icon: '≡', how: '5 landings in a row under 250 fpm.', test: l => { let run = 0; for (const f of l) { run = f.rate != null && f.rate < 250 ? run + 1 : 0; if (run >= 5) return f; } return null; } },
  { id: 'longhaul', name: 'Long haul', icon: '⌛', how: 'A flight of 6 hours or more.', test: l => l.find(f => hours(f.blockMs) >= 6) },
  { id: 'ultra', name: 'Ultra long haul', icon: '∞', how: 'A flight of 12 hours or more.', test: l => l.find(f => hours(f.blockMs) >= 12) },
  { id: 'redeye', name: 'Red-eye', icon: '☾', how: 'Push back between 00:00 and 05:00 UTC.', test: l => l.find(f => f.date && new Date(f.date).getUTCHours() < 5) },
  { id: 'goaround', name: 'Go around!', icon: '↺', how: 'Fly a go-around and log the reason.', test: l => l.find(f => f.goArounds > 0) },
  { id: 'diversion', name: 'Diversion handled', icon: '⤳', how: 'Divert and land safely at another airport.', test: l => l.find(f => f.diverted) },
  { id: 'fuel', name: 'Fuel planner', icon: '⛽', how: 'Arrive within 100 kg of planned fuel on 10 flights.', test: l => l.filter(f => f.arrFuelDiffKg != null && Math.abs(f.arrFuelDiffKg) <= 100)[9] },
  { id: 'heavy', name: 'Heavy metal', icon: 'H', how: 'Fly a wide-body.', test: l => l.find(f => WIDE.test(String(f.type).toUpperCase())) },
  { id: 'props', name: 'Prop power', icon: '✣', how: 'Fly a turboprop.', test: l => l.find(f => PROPS.test(String(f.type).toUpperCase())) },
  { id: 'types', name: 'Type rated', icon: '5', how: 'Fly 5 different aircraft types.', test: l => { const seen = new Set(); for (const f of l) { if (f.type) seen.add(f.type); if (seen.size >= 5) return f; } return null; } },
  { id: 'globe', name: 'Globetrotter', icon: '◍', how: 'Visit 25 different airports.', test: l => { const seen = new Set(); for (const f of l) { [f.dep, f.arr].filter(Boolean).forEach(a => seen.add(a)); if (seen.size >= 25) return f; } return null; } },
  { id: 'fivestar', name: 'Five-star service', icon: '✦', how: '10 flights rated 5 stars by passengers.', test: l => l.filter(f => f.paxStars === 5)[9] },
  { id: 'clockwork', name: 'Like clockwork', icon: '◷', how: '10 arrivals in a row within 15 minutes of schedule.', test: l => { let run = 0; for (const f of l) { if (f.arrDelayMin == null) continue; run = f.arrDelayMin <= 15 ? run + 1 : 0; if (run >= 10) return f; } return null; } },
  { id: 'stable', name: 'Stabilised', icon: '⌖', how: '10 stable approaches in a row.', test: l => { let run = 0; for (const f of l) { if (f.stable == null) continue; run = f.stable ? run + 1 : 0; if (run >= 10) return f; } return null; } },
  { id: 'profit', name: 'In the black', icon: '€', how: 'Earn the company 100,000 in profit.', test: l => { let p = 0; for (const f of l) { p += f.profit || 0; if (p >= 100000) return f; } return null; } },
  // ---- more badges (V2.0.4)
  { id: 'twofifty', name: 'Quarter thousand', icon: '250', how: 'Close 250 flights.', test: l => l[249] },
  { id: 'fivehundred', name: 'Five hundred club', icon: '500', how: 'Close 500 flights.', test: l => l[499] },
  { id: 'hours100', name: 'Hundred hours', icon: 'C', how: 'Log 100 block hours.', test: l => sumUntil(l, f => hours(f.blockMs), 100) },
  { id: 'hours500', name: 'Five hundred hours', icon: 'D', how: 'Log 500 block hours.', test: l => sumUntil(l, f => hours(f.blockMs), 500) },
  { id: 'nm10k', name: 'Ten thousand miles', icon: '⟿', how: 'Fly 10,000 nm in total.', test: l => sumUntil(l, f => f.distanceNm || 0, 10000) },
  { id: 'world', name: 'Round the world', icon: '🌍', how: 'Fly 21,600 nm in total, once round the Earth.', test: l => sumUntil(l, f => f.distanceNm || 0, 21600) },
  { id: 'moon', name: 'To the Moon', icon: '☽', how: 'Fly 208,000 nm in total, the distance to the Moon.', test: l => sumUntil(l, f => f.distanceNm || 0, 208000) },
  { id: 'hop', name: 'Puddle jumper', icon: '↷', how: 'A flight under 100 nm.', test: l => l.find(f => f.distanceNm != null && f.distanceNm > 0 && f.distanceNm < 100) },
  { id: 'atlantic', name: 'Ocean crossing', icon: '≈', how: 'A single flight of 3,000 nm or more.', test: l => l.find(f => (f.distanceNm || 0) >= 3000) },
  { id: 'butter25', name: 'Butter factory', icon: '🧈', how: '25 landings under 120 fpm.', test: l => l.filter(f => f.rate != null && f.rate < 120)[24] },
  { id: 'feather', name: 'Feather', icon: '🪶', how: 'Land at under 30 fpm.', test: l => l.find(f => f.rate != null && f.rate > 0 && f.rate < 30) },
  { id: 'streak10', name: 'Silk', icon: '∿', how: '10 landings in a row under 200 fpm.', test: l => runOf(l, f => f.rate != null, f => f.rate < 200, 10) },
  { id: 'firm', name: 'Positive landing', icon: '⇊', how: 'Land at 400 fpm or more (on purpose, of course).', test: l => l.find(f => f.rate != null && f.rate >= 400) },
  { id: 'writeoff', name: 'Write-off', icon: '✖', how: 'Crash an aircraft: a touchdown at 700 fpm or more. The company is not amused.', test: l => l.find(f => f.crashed || (f.rate != null && f.rate >= 700)) },
  { id: 'perfectapp', name: 'On rails', icon: '⌁', how: 'An approach score of 98 or more.', test: l => l.find(f => (f.approachScore ?? 0) >= 98) },
  { id: 'stable25', name: 'Stable hands', icon: '⌖', how: '25 stable approaches in a row.', test: l => runOf(l, f => f.stable != null, f => f.stable, 25) },
  { id: 'fivestar25', name: 'Passenger favourite', icon: '✪', how: '25 flights rated 5 stars by passengers.', test: l => l.filter(f => f.paxStars === 5)[24] },
  { id: 'early', name: 'Ahead of schedule', icon: '⏪', how: 'Arrive 15 minutes or more before schedule.', test: l => l.find(f => f.arrDelayMin != null && f.arrDelayMin <= -15) },
  { id: 'otp25', name: 'Punctuality pro', icon: '⏱', how: '25 arrivals in a row within 15 minutes of schedule.', test: l => runOf(l, f => f.arrDelayMin != null, f => f.arrDelayMin <= 15, 25) },
  { id: 'million', name: 'Millionaire', icon: '💰', how: 'Earn the company 1,000,000 in profit.', test: l => sumUntil(l, f => f.profit || 0, 1000000) },
  { id: 'bigprofit', name: 'Money maker', icon: '↗', how: 'One flight with 50,000 profit or more.', test: l => l.find(f => (f.profit ?? 0) >= 50000) },
  { id: 'loss', name: 'Bean counters called', icon: '↘', how: 'One flight that lost money.', test: l => l.find(f => f.profit != null && f.profit < 0) },
  { id: 'types10', name: 'Fleet commander', icon: '10', how: 'Fly 10 different aircraft types.', test: l => distinctUntil(l, f => String(f.type || '').toUpperCase(), 10) },
  { id: 'airports50', name: 'Frequent visitor', icon: '◎', how: 'Visit 50 different airports.', test: l => distinctUntil(l, f => [f.dep, f.arr], 50) },
  { id: 'routes', name: 'Network builder', icon: '⋈', how: 'Fly 25 different routes.', test: l => distinctUntil(l, f => `${f.dep}-${f.arr}`, 25) },
  { id: 'regular', name: 'Shuttle service', icon: '⇄', how: 'Fly the same route 10 times.', test: l => { const n = new Map(); for (const f of l) { const k = `${f.dep}-${f.arr}`; n.set(k, (n.get(k) || 0) + 1); if (n.get(k) >= 10) return f; } return null; } },
  { id: 'busy', name: 'Busy day', icon: '☀', how: 'Close 4 flights on the same day.', test: l => { const n = new Map(); for (const f of l) { const d = (f.date || '').slice(0, 10); if (!d) continue; n.set(d, (n.get(d) || 0) + 1); if (n.get(d) >= 4) return f; } return null; } },
  { id: 'weekend', name: 'Weekend warrior', icon: 'W', how: 'Close 10 flights on Saturdays or Sundays.', test: l => l.filter(f => f.date && [0, 6].includes(new Date(f.date).getUTCDay()))[9] },
  { id: 'dawn', name: 'Dawn patrol', icon: '☼', how: 'Push back between 05:00 and 07:00 UTC.', test: l => l.find(f => f.date && new Date(f.date).getUTCHours() >= 5 && new Date(f.date).getUTCHours() < 7) },
  { id: 'xmas', name: 'Christmas flight', icon: '❄', how: 'Fly on 24, 25 or 26 December.', test: l => l.find(f => /-12-2[456]/.test(f.date || '')) },
  { id: 'newyear', name: 'Happy new year', icon: '✷', how: 'Fly on 31 December or 1 January.', test: l => l.find(f => /-12-31|-01-01/.test(f.date || '')) },
  { id: 'twoga', name: 'Persistent', icon: '↻', how: 'Two go-arounds on one flight, then land.', test: l => l.find(f => (f.goArounds || 0) >= 2) },
  { id: 'safety', name: 'Safety first', icon: '⚑', how: 'File a safety report.', test: l => l.find(f => (f.safety || 0) > 0) },
  { id: 'fuel25', name: 'Fuel master', icon: '⛽', how: 'Arrive within 100 kg of planned fuel on 25 flights.', test: l => l.filter(f => f.arrFuelDiffKg != null && Math.abs(f.arrFuelDiffKg) <= 100)[24] },
  { id: 'thousand', name: '1,000 hours', icon: 'M', how: 'Log 1,000 block hours.', test: l => { let ms = 0; for (const f of l) { ms += f.blockMs || 0; if (hours(ms) >= 1000) return f; } return null; } },
];

// Everything for the Pilot page from the logbook (closed flights).
export function career(history = []) {
  const list = history.filter(f => f && f.date).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const rated = list.filter(f => f.rate != null);
  const blockMs = list.reduce((a, f) => a + (f.blockMs || 0), 0);
  const fuelDiffs = list.filter(f => f.arrFuelDiffKg != null);
  const count = key => { const m = new Map(); for (const f of list) if (f[key]) m.set(f[key], (m.get(f[key]) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  const routes = new Map();
  for (const f of list) if (f.dep && f.arr) { const k = `${f.dep}-${f.arr}`; routes.set(k, (routes.get(k) || 0) + 1); }
  const airports = new Set(list.flatMap(f => [f.dep, f.arr]).filter(Boolean));
  const h = hours(blockMs);
  return {
    flights: list,
    sectors: list.length,
    hours: h,
    airHours: hours(list.reduce((a, f) => a + (f.airMs || 0), 0)),
    distanceNm: list.reduce((a, f) => a + (f.distanceNm || 0), 0),
    avgRate: rated.length ? rated.reduce((a, f) => a + f.rate, 0) / rated.length : null,
    butter: rated.filter(f => f.rate < 120).length,
    hard: rated.filter(f => f.rate >= 600).length,
    bestLanding: rated.slice().sort((a, b) => a.rate - b.rate)[0] || null,
    longest: list.slice().sort((a, b) => (b.blockMs || 0) - (a.blockMs || 0))[0] || null,
    fuelAccuracy: fuelDiffs.length ? fuelDiffs.reduce((a, f) => a + Math.abs(f.arrFuelDiffKg), 0) / fuelDiffs.length : null,
    favouriteType: count('type')[0] || null,
    favouriteRoute: [...routes.entries()].sort((a, b) => b[1] - a[1])[0] || null,
    airports: airports.size,
    types: new Set(list.map(f => f.type).filter(Boolean)).size,
    rank: rankFor(h),
    badges: BADGES.map(b => { const f = b.test(list); return { ...b, earned: !!f, on: f?.date || null, flight: f || null }; }),
    recentRates: rated.slice(-20).map(f => ({ rate: f.rate, label: `${f.flightNo || ''} ${f.arr || ''}`.trim() })),
    // V2.0: airline economics, passengers, punctuality and approaches (flights closed in V2.0 or later)
    economics: (() => {
      const e = list.filter(f => f.profit != null);
      const profit = e.reduce((a, f) => a + f.profit, 0);
      return { flights: e.length, balance: profit, revenue: e.reduce((a, f) => a + (f.revenue || 0), 0), perFlight: e.length ? profit / e.length : null,
        currency: e.find(f => f.currency)?.currency || 'EUR', profitable: e.filter(f => f.profit >= 0).length,
        best: e.slice().sort((a, b) => b.profit - a.profit)[0] || null, worst: e.slice().sort((a, b) => a.profit - b.profit)[0] || null,
        recent: e.slice(-20).map(f => ({ profit: f.profit, label: `${f.flightNo || ''} ${f.dep || ''}-${f.arr || ''}`.trim() })) };
    })(),
    pax: (() => { const p = list.filter(f => f.paxStars != null); return { flights: p.length, avg: p.length ? p.reduce((a, f) => a + f.paxStars, 0) / p.length : null, five: p.filter(f => f.paxStars === 5).length }; })(),
    otp: (() => {
      const arr = list.filter(f => f.arrDelayMin != null), dep = list.filter(f => f.depDelayMin != null);
      const codes = new Map();
      for (const f of list) for (const c of f.delayCodes || []) codes.set(c, (codes.get(c) || 0) + 1);
      const late = arr.filter(f => f.arrDelayMin > 15);
      return { arrFlights: arr.length, arrPct: arr.length ? arr.filter(f => f.arrDelayMin <= 15).length / arr.length * 100 : null,
        depFlights: dep.length, depPct: dep.length ? dep.filter(f => f.depDelayMin <= 15).length / dep.length * 100 : null,
        avgLate: late.length ? late.reduce((a, f) => a + f.arrDelayMin, 0) / late.length : null, codes: [...codes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5) };
    })(),
    approach: (() => { const a = list.filter(f => f.approachScore != null); return { flights: a.length, avg: a.length ? a.reduce((x, f) => x + f.approachScore, 0) / a.length : null, stablePct: a.length ? a.filter(f => f.stable !== false).length / a.length * 100 : null }; })(),
    imported: list.filter(f => f.imported).length,
    byMonth: (() => { const m = new Map(); for (const f of list) { const k = String(f.date).slice(0, 7); m.set(k, (m.get(k) || 0) + hours(f.blockMs)); } return [...m.entries()].slice(-12); })(),
  };
}
