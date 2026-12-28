// Airline lookup: works out the airline of a flight from its SimBrief airline code, flight number or callsign.
// The list of codes and names is in data/airlines.json (also read by the Windows host for Discord posts).
import { S } from './core.js';
let list = [];
const byIcao = new Map(), byIata = new Map();

export const airlinesReady = fetch('data/airlines.json').then(r => r.json()).then(rows => {
  list = rows.map(([icao, iata, name]) => ({ icao, iata, name }));
  for (const a of list) {
    byIcao.set(a.icao, a);
    if (a.iata && !byIata.has(a.iata)) byIata.set(a.iata, a);
  }
}).catch(() => { /* no list: only SimBrief codes are used */ });

export const allAirlines = () => list;
export const airlineByIcao = code => byIcao.get(String(code || '').toUpperCase().trim()) || null;

// Returns { icao, iata, name } or null.
export function airlineOf(f) {
  if (!f) return null;
  const own = String(f.airline || '').toUpperCase().trim();
  if (/^[A-Z]{3}$/.test(own)) return byIcao.get(own) || { icao: own, iata: '', name: f.airlineName || '' };
  for (const raw of [f.flightNo, f.callsign]) {
    const s = String(raw || '').toUpperCase().replace(/[\s-]/g, '');
    let m = /^([A-Z]{3})\d/.exec(s);
    if (m && byIcao.has(m[1])) return byIcao.get(m[1]);
    m = /^([A-Z0-9]{2})\d/.exec(s);
    if (m && /[A-Z]/.test(m[1]) && byIata.has(m[1])) return byIata.get(m[1]);
  }
  return null;
}

export const airlineCode = f => airlineOf(f)?.icao || '';

// Airline logos. A logo the pilot added in Settings > Airline profiles always wins. Otherwise the logo is loaded
// from a public airline logo image service by IATA code (not bundled with the app), unless switched off in Settings.
const AUTO_LOGO_SOURCES = [
  iata => `https://pics.avs.io/240/96/${iata}@2x.png`,
  iata => `https://img.wway.io/pics/root/${iata}@png?exar=1&rs=fit:240:96`,
];
export function logoSources(f, profile, settings) {
  const list = [];
  if (profile?.logo) list.push(profile.logo);
  const iata = airlineOf(f)?.iata;
  if (iata && settings?.autoLogos !== false) AUTO_LOGO_SOURCES.forEach(src => list.push(src(iata)));
  return list;
}

// An <img> that tries each logo source in turn and falls back to the NAVDECK logo.
export function airlineLogoImg(f, profile, settings, h, fallback = 'img/logo-256.png') {
  const sources = logoSources(f, profile, settings);
  if (!sources.length) return h('img', { src: fallback, alt: 'NAVDECK' });
  let i = 0;
  const img = h('img', { class: 'airline', src: sources[0], alt: airlineOf(f)?.name || '', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => {
    i++;
    if (i < sources.length) img.src = sources[i];
    else { img.classList.remove('airline'); img.src = fallback; }
  });
  return img;
}

// The airline profile (Settings) that goes with the flight: chosen for it, matching its airline, or the default one.
export function activeProfile() {
  const list = S.settings.profiles || [];
  return list.find(p => p.id === S.flight.profile)
    || list.find(p => p.icao && airlineCode(S.flight) && p.icao.toUpperCase() === airlineCode(S.flight))
    || list.find(p => p.id === S.settings.activeProfile) || null;
}
