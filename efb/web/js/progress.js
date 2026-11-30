// How far along the flight is, from 0 (at the gate) to 1 (landed), for the route lines in the top bar and on the boarding pass.
import { now } from './core.js';

export function flightProgress(f) {
  const t = f?.times || {};
  if (t.on) return 1;
  if (!t.off) return 0;
  const nav = f.navlog || [];
  const byFix = nav.length ? nav.filter(x => x.ata).length / nav.length : null;
  const byTime = t.planAirMin ? (now() - Date.parse(t.off)) / (t.planAirMin * 60000) : null;
  const p = byTime != null && byFix != null ? Math.max(byFix, Math.min(byTime, byFix + 0.25)) : byTime ?? byFix ?? 0.5;
  return Math.max(0.03, Math.min(0.97, p));
}
