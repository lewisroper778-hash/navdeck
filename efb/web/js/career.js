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
    byMonth: (() => { const m = new Map(); for (const f of list) { const k = String(f.date).slice(0, 7); m.set(k, (m.get(k) || 0) + hours(f.blockMs)); } return [...m.entries()].slice(-12); })(),
  };
}
