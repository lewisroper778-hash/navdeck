// Per-flight scores worked out from the flight document: on-time performance, passenger satisfaction
// (out of 5 stars) and the airline economics (revenue, costs, profit). They are shown live on the Flight page
// and saved with the flight when it is signed and closed, so the logbook, Pilot page and leaderboard use them.

const minutes = (a, b) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 60000) : null);
const ON_TIME_MIN = 15;
export const CRASH_COST = 100000000;   // crashing an aircraft costs the company 100 million     // the industry standard: within 15 minutes of schedule counts as on time

// ---------------------------------------------------------------- on-time performance
export function onTime(f) {
  const t = f.times || {};
  const dep = minutes(t.std, t.out), arr = minutes(t.sta, t.in);
  const codes = (f.occ?.delays || []).map(d => ({ code: d.code, minutes: d.minutes || 0, text: d.text || d.reason || '' }));
  return {
    depDelayMin: dep,
    arrDelayMin: arr,
    depOnTime: dep == null ? null : dep <= ON_TIME_MIN,
    arrOnTime: arr == null ? null : arr <= ON_TIME_MIN,
    codes,
  };
}

export const delayText = m => (m == null ? '--' : m > 1 ? `+${m} min` : m < -1 ? `${-m} min early` : 'On time');

// ---------------------------------------------------------------- passenger satisfaction
const hasReceipt = (f, type) => (f.gsx?.receipts || []).some(r => String(r.type || '').toLowerCase() === type);

export function passengerScore(f) {
  const factors = [];
  let s = 5;
  const add = (pts, label, text) => { if (pts) { s += pts; factors.push({ pts, label, text }); } };
  if (f.crash) return { stars: 1, factors: [{ pts: -4, label: 'Crash', text: f.crash.reason || 'The aircraft crashed' }] };
  // what the passengers felt in the air and on the ground (recorded by the Windows app from version 2.0.5)
  const r = f.ride;
  if (r) {
    if (r.taxiKt != null) add(r.taxiKt > 40 ? -0.5 : -0.25, 'Taxi', `Fast taxiing, ${Math.round(r.taxiKt)} kt`);
    if (r.takeoffPitch != null || r.takeoffBank != null) {
      const tp = r.takeoffPitch ?? 0, tb = r.takeoffBank ?? 0;
      if (tp > 20) add(-0.5, 'Take-off', `Very steep climb-out, ${Math.round(tp)}° nose up`);
      else if (tb > 30) add(-0.25, 'Take-off', `Sharp turn straight after take-off, ${Math.round(tb)}° bank`);
      else factors.push({ pts: 0, label: 'Take-off', text: 'Smooth take-off', good: true });
    }
    if (r.gMax != null || r.gMin != null) {
      const up = r.gMax ?? 1, down = r.gMin ?? 1;
      const worst = Math.max(up - 1, 1 - down);
      if (worst > 0.6) add(-0.5, 'Ride', `Bumpy ride, ${(worst > up - 1 ? down : up).toFixed(1)} G felt in the cabin`);
      else if (worst > 0.4) add(-0.25, 'Ride', `A few bumps, ${(worst > up - 1 ? down : up).toFixed(1)} G`);
      else factors.push({ pts: 0, label: 'Ride', text: 'Comfortable ride', good: true });
    }
    if (r.bank != null) {
      if (r.bank > 35) add(-0.5, 'Turns', `Steep turns, ${Math.round(r.bank)}° bank`);
      else if (r.bank > 30) add(-0.25, 'Turns', `Some steep turns, ${Math.round(r.bank)}° bank`);
      else factors.push({ pts: 0, label: 'Turns', text: 'Gentle turns', good: true });
    }
    if (r.descentFpm != null) {
      if (r.descentFpm > 5000) add(-0.5, 'Descent', `Rapid descent, ${Math.round(r.descentFpm)} fpm: ears popping`);
      else if (r.descentFpm > 4000) add(-0.25, 'Descent', `Fast descent, ${Math.round(r.descentFpm)} fpm`);
    }
  }
  const rate = f.landing?.rate;
  if (rate != null) {
    if (rate >= 600) add(-1.5, 'Landing', `Hard landing, ${Math.round(rate)} fpm`);
    else if (rate >= 400) add(-0.75, 'Landing', `Firm landing, ${Math.round(rate)} fpm`);
    else if (rate >= 250) add(-0.25, 'Landing', `Noticeable landing, ${Math.round(rate)} fpm`);
    else if (rate < 150) factors.push({ pts: 0, label: 'Landing', text: `Smooth landing, ${Math.round(rate)} fpm`, good: true });
  }
  const ap = f.approach;
  if (ap) {
    if (ap.stable === false) add(-0.5, 'Approach', 'Unstable approach felt in the cabin');
    else if (ap.score >= 85) factors.push({ pts: 0, label: 'Approach', text: 'Calm, stable approach', good: true });
  }
  const ga = (f.goArounds || []).length;
  if (ga) add(-Math.min(1, 0.5 * ga), 'Go-around', ga === 1 ? 'One go-around' : `${ga} go-arounds`);
  if (f.diversion) add(-1, 'Diversion', `Diverted to ${f.diversion.to || 'another airport'}`);
  const { arrDelayMin } = onTime(f);
  if (arrDelayMin != null) {
    if (arrDelayMin > 180) add(-1.5, 'Punctuality', `Arrived ${arrDelayMin} min late`);
    else if (arrDelayMin > 60) add(-0.75, 'Punctuality', `Arrived ${arrDelayMin} min late`);
    else if (arrDelayMin > ON_TIME_MIN) add(-0.25, 'Punctuality', `Arrived ${arrDelayMin} min late`);
    else factors.push({ pts: 0, label: 'Punctuality', text: 'Arrived on time', good: true });
  }
  const t = f.times || {};
  const block = minutes(t.out, t.in);
  if (hasReceipt(f, 'catering')) factors.push({ pts: 0, label: 'Catering', text: 'Catering served', good: true });
  else if (block != null && block > 90) add(-0.5, 'Catering', 'No catering on a flight over 1 h 30');
  const taxi = minutes(t.out, t.off);
  if (taxi != null && taxi > 30) add(-0.25, 'Taxi', `Long taxi out, ${taxi} min`);
  const stars = Math.max(1, Math.min(5, Math.round(s * 2) / 2));
  return { stars, factors };
}

export function starsText(n) {
  if (n == null) return '';
  return '★'.repeat(Math.floor(n)) + (n % 1 ? '½' : '') + '☆'.repeat(5 - Math.ceil(n));
}

// ---------------------------------------------------------------- airline economics
// Simple, believable figures in the settings currency: ticket and cargo revenue from the distance, the
// recorded receipts and airport charges, fuel burned at the fuel price, crew and maintenance by block time,
// and delay compensation (EU261-style) for arrivals over 3 hours late.
export function economics(f, st = {}) {
  const nm = f.distanceNm || 0;
  const load = f.load || {};
  const pax = load.final?.pax ?? load.booked ?? f.plan?.pax ?? 0;
  const cargoKg = load.cargo ?? f.plan?.cargo ?? 0;
  const seats = load.seats || f.plan?.seats || 180;
  const size = seats <= 80 ? 0.6 : seats <= 220 ? 1 : seats <= 350 ? 1.8 : 2.6;
  const t = f.times || {};
  const blockH = (minutes(t.out, t.in) ?? (t.planBlockMin || 0)) / 60;
  const fu = f.fuel || {};
  const burn = fu.out != null && fu.in != null ? Math.max(0, fu.out - fu.in) : fu.planTrip || 0;
  const price = Number(st.fuelPrice) > 0 ? Number(st.fuelPrice) : 0.95;
  const receipts = (f.gsx?.receipts || []).filter(r => String(r.type || '').toLowerCase() !== 'fuel');   // fuel is costed by burn

  const fare = 75 + 0.16 * nm;     // average fare with ancillaries: about 110 for 200 nm, 555 for 3,000 nm
  const ticket = pax * fare;
  const cargo = cargoKg * (0.4 + 0.0006 * nm);
  const { arrDelayMin } = onTime(f);
  const perPax = nm < 810 ? 250 : nm <= 1890 ? 400 : 600;
  const compensation = !f.crash && arrDelayMin != null && arrDelayMin >= 180 ? pax * perPax : 0;
  const costs = [
    ['Fuel', burn * price],
    ['Ground services and charges', receipts.reduce((a, r) => a + (r.amount || 0), 0)],
    ['Crew', blockH * 620 * size],
    ['Maintenance', blockH * 380 * size + 250 * size],
    ['Delay compensation', compensation],
    ['Aircraft written off (crash)', f.crash ? CRASH_COST : 0],
  ].filter(([, v]) => v > 0).map(([label, amount]) => ({ label, amount: Math.round(amount) }));
  const revenue = [['Tickets', ticket], ['Cargo', cargo]].filter(([, v]) => v > 0).map(([label, amount]) => ({ label, amount: Math.round(amount) }));
  const rev = revenue.reduce((a, r) => a + r.amount, 0), cost = costs.reduce((a, r) => a + r.amount, 0);
  return { currency: st.currency || 'EUR', pax, revenue, costs, totalRevenue: rev, totalCost: cost, profit: rev - cost, margin: rev ? (rev - cost) / rev : null };
}

export const money = (n, cur = 'EUR') => {
  if (n == null) return '--';
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n); }
  catch { return `${Math.round(n).toLocaleString('en-GB')} ${cur}`; }
};

// Everything at once, saved with the flight when it is closed.
export function flightScores(f, st) {
  const pax = passengerScore(f), econ = economics(f, st), otp = onTime(f);
  return {
    paxStars: pax.stars, paxFactors: pax.factors,
    revenue: econ.totalRevenue, cost: econ.totalCost, profit: econ.profit, currency: econ.currency, revenueLines: econ.revenue, costLines: econ.costs,
    depDelayMin: otp.depDelayMin, arrDelayMin: otp.arrDelayMin, arrOnTime: otp.arrOnTime, delayCodes: otp.codes.map(c => c.code).filter(Boolean),
  };
}
