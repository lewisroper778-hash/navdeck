// Other NAVDECK pilots flying now. The Windows app sends this pilot's position to the NAVDECK server every 15
// seconds while flying and keeps the latest list of everyone else; the pages read it from here. Between updates each
// aircraft is moved along its heading at its ground speed, so it glides instead of jumping.
import { api } from './core.js';

const POLL_MS = 15000;
let list = [], fetched = 0, timer = null, available = false;

export const trafficCount = () => list.length;
export const trafficAvailable = () => available;

// Where each pilot is now, estimated from their last report.
export function trafficNow() {
  const t = Date.now();
  return list.map(p => {
    const age = Math.max(0, Math.min(120, (t - Date.parse(p.time || fetched)) / 1000));
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon) || !(p.gsKt > 40) || !Number.isFinite(p.hdg)) return p;
    const nm = p.gsKt * age / 3600, rad = p.hdg * Math.PI / 180;
    const lat = p.lat + (nm * Math.cos(rad)) / 60;
    const lon = p.lon + (nm * Math.sin(rad)) / (60 * Math.max(0.2, Math.cos(p.lat * Math.PI / 180)));
    return { ...p, lat, lon };
  });
}

async function poll(onChange) {
  try {
    const r = await api('/api/traffic');
    available = r?.available !== false;
    const next = Array.isArray(r?.pilots) ? r.pilots.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon)) : [];
    const changed = next.length !== list.length || next.some((p, i) => p.id !== list[i]?.id || p.time !== list[i]?.time);
    list = next; fetched = Date.now();
    if (changed) onChange?.();
  } catch { available = false; }
}

export function startTraffic(onChange) {
  if (timer) return;
  poll(onChange);
  timer = setInterval(() => { if (!document.hidden) poll(onChange); }, POLL_MS);
}
