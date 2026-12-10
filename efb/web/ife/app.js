// NAVDECK IFE: an airline seat-back entertainment system that follows your flight in the simulator, in the colours
// of the airline you are flying. Home, Flight (map, close-up, 3D, flight data, journey, below you, route, safety),
// Entertainment (your movies, Twitch and YouTube, music and radio, relax, quiz), Dining, Duty free and Destination,
// with welcome and arrival screens, a safety video at taxi, and announcements from the flight deck.
import { airlineOf, airlinesReady } from '../js/airlines.js';
import { themeFor } from './themes.js';
import { createMap2d } from './map2d.js';
import { createMap3d, CAMERAS } from './map3d.js';
import { sunElevation } from './sun.js';
import { nearestCity, localOffset, cityFor, distNm, compass } from './cities.js';
import { QUESTIONS, quizRound } from './quiz.js';
import { menuFor, DRINKS, DUTY_FREE, currencyFor } from './dining.js';
import { library, RADIOS, CALM, playCalm, stopCalm, setCalmVolume } from './media.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = v => Math.round(v).toLocaleString('en-GB').replace(/,/g, ' ');
const dur = m => (m == null || !isFinite(m) ? '--' : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`);
const hhmm = (ms, offH = 0) => (ms == null ? '--:--' : new Date(ms + offH * 3600000).toISOString().slice(11, 16));
const title = s => String(s || '').toLowerCase().replace(/(^|[\s\-/(])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(Intl|Int'l)\b/g, 'International');
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('ife.' + k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('ife.' + k, JSON.stringify(v)); } catch { /* fine */ } } };
const params = new URLSearchParams(location.search);
if (params.get('from') === 'efb') sessionStorage.setItem('ife.fromEfb', '1');
const fromEfb = sessionStorage.getItem('ife.fromEfb') === '1';

// ------------------------------------------------------------------ icons
const P = {
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  pin: '<path d="M12 21s-6-5.5-6-11a6 6 0 1 1 12 0c0 5.5-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
  dining: '<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 21V3c-2 0-3.5 2.5-3.5 6s1.5 4 3.5 4"/>',
  bag: '<path d="M5 8h14l-1 13H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  tv: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M8 21h8M9 2l3 4 3-4"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  quiz: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><circle cx="12" cy="17.2" r=".6" fill="currentColor"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1.2" fill="currentColor"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  play: '<path d="M7 4l13 8-13 8z" fill="currentColor"/>',
  pause: '<path d="M7 4h3v16H7zM14 4h3v16h-3z" fill="currentColor"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  leaf: '<path d="M5 19c0-8 6-14 15-14 0 9-6 15-14 15"/><path d="M5 19l7-7"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  power: '<path d="M12 2v10"/><path d="M5.6 6.6a9 9 0 1 0 12.8 0"/>',
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>',
  radio: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M7 8l10-5"/><circle cx="15" cy="14" r="3"/><path d="M6 12h4M6 16h4"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
};
const ico = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || ''}</svg>`;
const PLANE = '<svg viewBox="0 0 24 24" class="plane"><path fill="currentColor" d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z"/></svg>';

// ------------------------------------------------------------------ sections
const SECTIONS = {
  home: { label: 'Home' },
  flight: { label: 'Flight', pages: [['map', 'Map'], ['closeup', 'Close-up'], ['view3d', '3D view'], ['data', 'Flight data'], ['journey', 'Journey'], ['below', 'Below you'], ['route', 'Route'], ['safety', 'Safety']] },
  ent: { label: 'Entertainment', pages: [['movies', 'Movies'], ['live', 'Live TV'], ['music', 'Music'], ['relax', 'Relax'], ['quiz', 'Quiz']] },
  dining: { label: 'Dining', pages: [['menu', 'Menu'], ['drinks', 'Drinks']] },
  duty: { label: 'Duty free', pages: [['shop', 'Shop'], ['basket', 'Your order']] },
  dest: { label: 'Destination', pages: [['city', 'Overview'], ['arrival', 'Arrival']] },
};
const LIVE_PAGES = new Set(['home', 'data', 'journey', 'route', 'below', 'city', 'arrival', 'menu']);
const MAP_PAGES = new Set(['map', 'closeup', 'view3d', 'below', 'city']);
const PHASES = ['Boarding', 'Taxiing', 'Take-off', 'Climbing', 'Cruising', 'Descending', 'Landing', 'Arrived'];

let S = { flight: null, sim: null, settings: {} }, theme = themeFor('', '', 'NAVDECK Air');
let route = store.get('route', { s: 'home', p: '' });
let seat = store.get('seat', null);
if (!seat) { seat = (6 + Math.floor(Math.random() * 30)) + 'ACDFHK'[Math.floor(Math.random() * 6)]; store.set('seat', seat); }
let bright = store.get('bright', 1), cam = store.get('cam', 'chase');
let wx = null, wxKey = '', lastPa = null, lastStage = null, paTimer = null, mapInst = null, mapKey = '', geo = null, geoAt = 0;
let quiz = null, nowAudio = null;

// ------------------------------------------------------------------ the flight, worked out
function model() {
  const f = S.flight || {}, sim = S.sim || {}, t = f.times || {};
  const pts = (f.navlog || []).filter(x => x.lat != null && x.lon != null);
  const a = pts[0], b = pts[pts.length - 1];
  const live = !!(sim.connected && sim.hasPosition);
  const total = a && b ? Math.max(f.distanceNm || 0, distNm(a.lat, a.lon, b.lat, b.lon)) : f.distanceNm || null;
  let toGo = live && b ? distNm(sim.lat, sim.lon, b.lat, b.lon) : total;
  if (t.in || t.on || f.closed) toGo = 0;
  const p = total ? Math.max(0, Math.min(1, 1 - (toGo ?? total) / total)) : 0;
  const planBlock = t.planBlockMin ?? (t.std && t.sta ? (Date.parse(t.sta) - Date.parse(t.std)) / 60000 : null);
  const remainMin = toGo === 0 ? 0 : live && sim.gsKt > 80 ? toGo / sim.gsKt * 60 + 8 : planBlock != null ? planBlock * (1 - p) : null;
  const etaMs = remainMin != null ? Date.now() + remainMin * 60000 : t.sta ? Date.parse(t.sta) : null;
  const stage = f.closed ? 4 : live ? sim.stage ?? 0 : t.in ? 4 : t.on ? 3 : t.off ? 2 : t.out ? 1 : 0;
  const offAgo = t.off ? (Date.now() - Date.parse(t.off)) / 1000 : null;
  const phase = stage === 0 ? 0 : stage === 1 ? 1 : stage === 3 ? 6 : stage === 4 ? 7
    : offAgo != null && offAgo < 90 ? 2 : (sim.vsFpm || 0) > 400 ? 3 : (sim.vsFpm || 0) < -400 ? (sim.altFt < 6000 ? 6 : 5) : 4;
  const depTz = localOffset(a?.lat, a?.lon, f.depTz), arrTz = localOffset(b?.lat, b?.lon, f.arrTz);
  const arr = f.diversion?.to || f.arr || '----';
  const depCity = cityFor(a?.lat, a?.lon, title(f.depName) || f.dep || 'Departure'), arrCity = f.diversion ? arr : cityFor(b?.lat, b?.lon, title(f.arrName) || arr);
  const belt = live && (sim.onGround ? stage === 1 || stage === 3 : sim.altFt < 10000 || Math.abs(sim.vsFpm || 0) > 1500);
  return { f, sim, t, live, total, toGo, p, remainMin, etaMs, stage, phase, belt, pts, a, b, depTz, arrTz, arr, depCity, arrCity, planBlock, flightNo: f.flightNo || f.callsign || '' };
}
const fkey = () => { const f = S.flight || {}; return (f.ofpId || '') + (f.flightNo || '') + (f.dep || '') + (f.arr || ''); };
// Passengers know airports by their three-letter (IATA) code: LHR, not EGLL. From the flight plan, else a list of
// the big airports, else the four-letter code.
const IATA = { EGLL: 'LHR', EGKK: 'LGW', EGSS: 'STN', EGGW: 'LTN', EGLC: 'LCY', EGCC: 'MAN', EGBB: 'BHX', EGPH: 'EDI', EGPF: 'GLA', EGGD: 'BRS', EGNT: 'NCL', EGAA: 'BFS', EGNX: 'EMA', EGGP: 'LPL', EGPD: 'ABZ', EIDW: 'DUB',
  EHAM: 'AMS', EBBR: 'BRU', LFPG: 'CDG', LFPO: 'ORY', LFMN: 'NCE', LFLL: 'LYS', EDDF: 'FRA', EDDM: 'MUC', EDDB: 'BER', EDDH: 'HAM', EDDL: 'DUS', LSZH: 'ZRH', LSGG: 'GVA', LOWW: 'VIE', EKCH: 'CPH', ENGM: 'OSL', ESSA: 'ARN', EFHK: 'HEL',
  LEMD: 'MAD', LEBL: 'BCN', LEPA: 'PMI', LEMG: 'AGP', LPPT: 'LIS', LPPR: 'OPO', LPFR: 'FAO', GCLP: 'LPA', GCTS: 'TFS', LIRF: 'FCO', LIMC: 'MXP', LIPZ: 'VCE', LGAV: 'ATH', LTFM: 'IST', LTAI: 'AYT', LCLK: 'LCA', LMML: 'MLA', EPWA: 'WAW', LKPR: 'PRG', LHBP: 'BUD',
  OMDB: 'DXB', OMAA: 'AUH', OTHH: 'DOH', OERK: 'RUH', OEJN: 'JED', HECA: 'CAI', LLBG: 'TLV', VIDP: 'DEL', VABB: 'BOM', WSSS: 'SIN', VHHH: 'HKG', RJTT: 'HND', RJAA: 'NRT', RKSI: 'ICN', ZBAA: 'PEK', ZSPD: 'PVG', VTBS: 'BKK', WMKK: 'KUL',
  YSSY: 'SYD', YMML: 'MEL', NZAA: 'AKL', KJFK: 'JFK', KEWR: 'EWR', KBOS: 'BOS', KIAD: 'IAD', KORD: 'ORD', KATL: 'ATL', KMIA: 'MIA', KMCO: 'MCO', KDFW: 'DFW', KDEN: 'DEN', KLAX: 'LAX', KSFO: 'SFO', KSEA: 'SEA', KLAS: 'LAS', CYYZ: 'YYZ', CYVR: 'YVR', CYUL: 'YUL',
  MMMX: 'MEX', MMUN: 'CUN', SBGR: 'GRU', SAEZ: 'EZE', FAOR: 'JNB', FACT: 'CPT', HKJK: 'NBO', GMMN: 'CMN', GMMX: 'RAK' };
const iata = icao => {
  const c = String(icao || '').toUpperCase(), f = S.flight || {};
  if (c && c === String(f.dep || '').toUpperCase() && f.depIata) return f.depIata;
  if (c && c === String(f.arr || '').toUpperCase() && f.arrIata && !f.diversion) return f.arrIata;
  return IATA[c] || c;
};

function applyTheme() {
  const f = S.flight || {};
  const al = airlineOf(f);
  theme = themeFor(al?.icao || f.airline, al?.name, S.settings.company);
  const r = document.documentElement.style;
  r.setProperty('--primary', theme.primary); r.setProperty('--accent', theme.accent); r.setProperty('--bg', theme.bg);
  r.setProperty('--tail', theme.livery.tail); r.setProperty('--stripe', theme.livery.stripe);
  document.title = theme.name + ' · Inflight entertainment';
  if (mapInst?.setAircraft) mapInst.setAircraft(f.type || '', theme.livery);
}

// ------------------------------------------------------------------ chrome: header, nav, footer
const mark = () => `<span class="mark"><i style="background:${theme.livery.tail}"></i><i style="background:${theme.livery.stripe}"></i></span>`;
function header(m) {
  const now = Date.now();
  const dots = PHASES.map((_, i) => `<i class="${i < m.phase ? 'done' : i === m.phase ? 'on' : ''}"></i>`).join('');
  return `<div class="hdr">
    ${fromEfb ? `<button class="efb-back" data-efb title="Back to the pilot EFB">${ico('back')}<span>Pilot EFB</span></button>` : ''}
    <div class="brand">${mark()}<span>${esc(theme.name)}</span></div>
    <b class="fno">${esc(m.flightNo)}</b><span class="sep"></span>
    <span class="phase">${PHASES[m.phase]}<span class="dots">${dots}</span></span>
    <button class="round ok" data-go="ent/live" title="Wi-Fi: Twitch and YouTube">${ico('wifi')}</button>
    <button class="round ${store.get('call', false) ? 'lit' : ''}" data-call title="Call the cabin crew">${ico('bell')}</button>
    <span class="spacer"></span>
    <span class="clk"><small>${esc(m.depCity)}</small><b>${hhmm(now, m.depTz)}</b></span>
    <span class="clk"><small>${esc(m.arrCity)}</small><b>${hhmm(now, m.arrTz)}</b></span>
  </div>`;
}
function nav(m) {
  const sec = SECTIONS[route.s];
  return `<div class="nav">
    ${fromEfb ? `<button class="efb-back small" data-efb title="Back to the pilot EFB">${ico('back')}</button>` : ''}
    <button class="homebtn" data-go="home">${ico('home')}<span>Home</span></button>
    <b class="sec">${esc(sec.label)}</b><span class="sep"></span>
    <div class="subs">${sec.pages.map(([id, l]) => `<button data-go="${route.s}/${id}" class="${route.p === id ? 'on' : ''}">${l}</button>`).join('')}</div>
    <span class="spacer"></span>
    <span class="clk one"><small>${esc(iata(m.arr))}</small><b>${hhmm(Date.now(), m.arrTz)}</b></span>
  </div>`;
}
function strip(m) {
  return `<div class="strip">
    <div class="sprog"><b>${esc(iata(m.f.dep))}</b><div class="bar"><i style="width:${(m.p * 100).toFixed(1)}%"></i><span style="left:${(m.p * 100).toFixed(1)}%">${PLANE}</span></div><b>${esc(iata(m.arr))}</b></div>
    <div class="sstats">
      <div><small>Time to destination</small><b>${m.toGo === 0 ? 'Arrived' : dur(m.remainMin)}</b></div>
      <div><small>Distance to destination</small><b>${m.toGo != null ? n0(m.toGo * 1.852) + ' km' : '--'} <em>${m.toGo != null ? '(' + n0(m.toGo * 1.15078) + ' mi)' : ''}</em></b></div>
      <div><small>Arrival, local time</small><b>${hhmm(m.etaMs, m.arrTz)}</b></div>
    </div></div>`;
}

// ------------------------------------------------------------------ home
function tileArt(kind) {
  const big = { flight: 'globe', dest: 'pin', dining: 'dining', duty: 'bag', movies: 'film', live: 'tv', music: 'music', quiz: 'quiz' }[kind];
  return `<svg class="art" viewBox="0 0 24 24">${P[big]}</svg>`;
}
function home(m) {
  const f = m.f, latest = homeExtras.movie;
  const meal = homeExtras.meal;
  const destTemp = wx?.airports?.[m.arr]?.metar?.temp;
  const tile = (go, kind, t, sub, sub2, bg = '') => `<button class="tile t-${kind}" data-go="${go}" ${bg ? `style="--img:url('${bg}')"` : ''}>${tileArt(kind)}<span class="tt">${t}</span><span class="ts">${sub}</span>${sub2 ? `<span class="ts2">${sub2}</span>` : ''}<span class="ti">${ico({ flight: 'pin', dest: 'globe', dining: 'dining', duty: 'bag', movies: 'film', live: 'tv', music: 'music', quiz: 'quiz' }[kind])}</span></button>`;
  const destImg = m.b ? satTile(m.b.lat, m.b.lon, 11) : '';
  return `<div class="home">
    <div class="welcome">
      <div class="hello"><h1>Welcome aboard</h1><p>${S.settings.picName ? `Your captain today is ${esc(S.settings.picName)}` : 'Sit back, relax and enjoy the flight'}</p></div>
      <button class="chip" data-go="ent/live">${ico('wifi')}<span>Wi-Fi · YouTube · Twitch</span></button>
      <div class="rt">
        <div class="rt1"><b>${esc(m.flightNo)}</b> ${esc(m.depCity)} – ${esc(m.arrCity)}</div>
        <div class="sprog lg"><b>${esc(iata(f.dep))}</b><div class="bar"><i style="width:${(m.p * 100).toFixed(1)}%"></i><span style="left:${(m.p * 100).toFixed(1)}%">${PLANE}</span></div><b>${esc(iata(m.arr))}</b></div>
        <div class="rt2">Flight time <b>${dur(m.planBlock)}</b> · arriving <b>${hhmm(m.etaMs, m.arrTz)}</b> local time</div>
      </div>
    </div>
    <div class="tiles">
      ${tile('flight/map', 'flight', 'Flight', `<em>${m.toGo === 0 ? 'Arrived' : dur(m.remainMin)}</em> ${m.stage >= 2 ? 'to go' : 'flight'}`, m.live ? `${n0(m.sim.altFt)} ft · ${n0(m.sim.gsKt * 1.852)} km/h` : f.type ? 'on a ' + esc(f.type) : '')}
      ${tile('dest/city', 'dest', 'Destination', `${esc(m.arrCity)} <em>${hhmm(Date.now(), m.arrTz)}</em>${destTemp != null ? ' · ' + Math.round(destTemp) + '°C' : ''}`, 'Local time and weather', destImg)}
      ${tile('dining/menu', 'dining', 'Dining', meal ? `${esc(meal.title)} · ${esc(meal.dish)}` : 'Today\'s menu', 'Order to your seat')}
      ${tile('duty/shop', 'duty', 'Duty free', 'Order from the crew', 'Fragrance, watches, gifts')}
      ${tile('ent/movies', 'movies', 'Movies', latest ? esc(latest.name) : 'Your own films', latest ? 'Continue watching' : 'Drag and drop to add', latest?.poster || '')}
      ${tile('ent/live', 'live', 'Live TV', 'Twitch and YouTube', 'Your favourite channels')}
      ${tile('ent/music', 'music', 'Music', nowAudio ? esc(nowAudio.name) : 'Radio and your music', nowAudio ? 'Now playing' : 'Calm sounds to sleep')}
      ${tile('ent/quiz', 'quiz', 'Quiz', 'Test yourself', `${QUESTIONS.length} questions${store.get('quizBest', null) != null ? ' · best ' + store.get('quizBest', 0) + '/10' : ''}`)}
    </div></div>`;
}
const homeExtras = { movie: null, meal: null };
const satTile = (lat, lon, z) => { const n = 2 ** z, x = Math.floor((lon + 180) / 360 * n), r = lat * Math.PI / 180, y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n); return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`; };

// ------------------------------------------------------------------ flight pages
const stat = (label, value, sub = '') => `<div class="st"><small>${label}</small><b>${value}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
function flightValues(m) {
  const s = m.sim, on = m.live;
  const oat = on ? (s.oatC != null ? s.oatC : 15 - 1.98 * Math.min(s.altFt, 36089) / 1000) : null;
  const head = on && s.windKt != null ? Math.round(s.windKt * Math.cos(((s.windDir || 0) - (s.hdg || 0)) * Math.PI / 180)) : null;
  const elapsed = m.t.off ? ((m.t.on ? Date.parse(m.t.on) : Date.now()) - Date.parse(m.t.off)) / 60000 : 0;
  return {
    alt: on ? `${n0(s.altFt)} ft <em>(${n0(s.altFt * 0.3048)} m)</em>` : '--',
    gs: on ? `${n0(s.gsKt * 1.852)} <em>km/h</em>` : '--', gsSub: on ? `${n0(s.gsKt * 1.15078)} mph · ${n0(s.gsKt)} kt` : '',
    mach: on && s.mach != null && s.mach > 0.2 ? 'M ' + s.mach.toFixed(2) : '--',
    oat: oat != null ? Math.round(oat) + '°C' : '--', oatSub: oat != null ? Math.round(oat * 9 / 5 + 32) + ' °F' : '',
    wind: on && s.windKt != null && s.windKt >= 1 ? `${n0(s.windKt * 1.852)} <em>km/h</em>` : '--', windSub: head != null && Math.abs(head) >= 2 ? (head > 0 ? `${head} kt headwind` : `${-head} kt tailwind`) : '',
    elapsed: dur(elapsed), hdg: on ? Math.round(s.hdg || 0) % 360 : null,
  };
}
function dataPage(m) {
  const v = flightValues(m), hdg = v.hdg ?? 0, s = m.sim;
  const ticks = Array.from({ length: 72 }, (_, i) => { const a = i * 5, big = a % 30 === 0, r1 = big ? 86 : 90; return `<line x1="0" y1="-${r1}" x2="0" y2="-96" transform="rotate(${a})" stroke-width="${big ? 2 : 1}"/>`; }).join('');
  const nums = [['N', 0], ['3', 30], ['6', 60], ['E', 90], ['12', 120], ['15', 150], ['S', 180], ['21', 210], ['24', 240], ['W', 270], ['30', 300], ['33', 330]]
    .map(([t, a]) => `<text transform="rotate(${a}) translate(0 -70) rotate(${-a + hdg})" class="${/[NESW]/.test(t) ? 'card' : ''}">${t}</text>`).join('');
  const windArrow = m.live && s.windKt >= 1 ? `<g transform="rotate(${(s.windDir || 0) + 180})"><path d="M0 -104 L0 -80 M-6 -88 L0 -80 L6 -88" class="wind"/></g>` : '';
  return `<div class="fdata"><div class="compass"><svg viewBox="-110 -110 220 220">
      <circle r="100" class="ring"/><circle r="56" class="inner"/>
      <g transform="rotate(${-hdg})">${ticks}${nums}${windArrow}</g>
      <line x1="0" y1="-100" x2="0" y2="-108" class="lub"/>
      <g transform="scale(2.3) translate(-12 -12)"><path fill="#fff" d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z"/></g>
      <text y="44" class="hd">${v.hdg == null ? '---' : String(v.hdg).padStart(3, '0') + '°'}</text><text y="58" class="hds">${v.hdg == null ? '' : compass(v.hdg).toUpperCase()}</text></svg></div>
    <div class="fgrid"><h3>Flight data</h3>
      ${stat('Altitude', v.alt)}${stat('Ground speed', v.gs, v.gsSub)}${stat('Mach', v.mach)}${stat('Outside temperature', v.oat, v.oatSub)}${stat('Wind', v.wind, v.windSub)}${stat('Time in flight', v.elapsed)}
    </div></div>`;
}
function journey(m) {
  const v = flightValues(m);
  // planned profile from the flight plan, else a typical climb, cruise and descent
  let prof = [];
  if (m.pts.length > 1) { let d = 0; prof.push([0, 0]); m.pts.forEach((p, i) => { d += i ? distNm(m.pts[i - 1].lat, m.pts[i - 1].lon, p.lat, p.lon) : 0; prof.push([d, p.planAlt ?? null]); }); prof[prof.length - 1][1] = 0; }
  const tot = prof.length ? prof[prof.length - 1][0] : m.total || 500;
  const cruise = Number(String(m.f.cruiseFl || '').replace(/\D/g, '')) * 100 || Math.max(...prof.map(p => p[1] || 0), 0) || 35000;
  if (!prof.length || prof.every(p => !p[1])) prof = [[0, 0], [Math.min(tot * 0.2, 130), cruise], [Math.max(tot * 0.8, tot - 130), cruise], [tot, 0]];
  prof = prof.map(p => [p[0], p[1] == null ? cruise : Math.min(p[1], cruise * 1.05)]);
  const W = 1000, H = 220, top = Math.max(cruise, 10000) * 1.15;
  const X = d => d / (tot || 1) * W, Y = a => H - a / top * H;
  const line = prof.map(([d, a], i) => `${i ? 'L' : 'M'}${X(d).toFixed(1)} ${Y(a).toFixed(1)}`).join(' ');
  const flown = m.total && m.toGo != null ? Math.max(0, tot - m.toGo * tot / m.total) : 0;
  const pa = m.live ? m.sim.altFt : 0;
  const grid = [10000, 20000, 30000, 40000].filter(a => a < top).map(a => `<line x1="0" x2="${W}" y1="${Y(a)}" y2="${Y(a)}" class="gl"/><text x="${W - 4}" y="${Y(a) - 4}" class="gt">${n0(a)} ft</text>`).join('');
  return `<div class="journey">
    <div class="jtop"><div><small>Time to destination</small><b class="huge">${m.toGo === 0 ? 'Arrived' : dur(m.remainMin)}</b><p>Arriving at <b>${hhmm(m.etaMs, m.arrTz)}</b> local time in ${esc(m.arrCity)}</p></div>
      <div class="r"><small>Distance to destination</small><b class="big">${m.toGo != null ? n0(m.toGo * 1.852) + ' km' : '--'} <em>${m.toGo != null ? '(' + n0(m.toGo * 1.15078) + ' mi)' : ''}</em></b></div></div>
    <div class="prof"><small>Cruise ${n0(cruise)} ft (${n0(cruise * 0.3048)} m)</small>
      <svg viewBox="0 -10 ${W} ${H + 40}" preserveAspectRatio="none"><defs><linearGradient id="pg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--primary)" stop-opacity=".75"/><stop offset="1" stop-color="var(--primary)" stop-opacity=".08"/></linearGradient></defs>
        ${grid}<path d="${line} L${W} ${H} L0 ${H}Z" fill="url(#pg)"/><path d="${line}" class="pl"/><line x1="0" x2="${W}" y1="${H}" y2="${H}" class="base"/>
        <line x1="${X(flown)}" x2="${X(flown)}" y1="${Y(pa)}" y2="${H}" class="now"/><g transform="translate(${X(flown)} ${Y(pa)}) scale(1.4) translate(-12 -12) rotate(90 12 12)"><path fill="#fff" d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z"/></g>
      </svg><div class="ends"><b>${esc(iata(m.f.dep))} ${esc(m.depCity)}</b><b>${esc(m.arrCity)} ${esc(iata(m.arr))}</b></div></div>
    <div class="row4">${stat('Time in flight', v.elapsed)}${stat('Wind', v.wind, v.windSub)}${stat('Ground speed', v.gs)}${stat('Altitude', v.alt)}</div></div>`;
}
function routePage(m) {
  if (!m.pts.length) return `<div class="empty">${ico('pin')}<b>No route yet</b><span>Load a SimBrief flight plan in the EFB to see the route here.</span></div>`;
  let d = 0;
  const flownNm = m.total && m.toGo != null ? m.total - m.toGo : 0;
  const gs = m.live && m.sim.gsKt > 80 ? m.sim.gsKt : 420;
  const rows = m.pts.map((p, i) => { d += i ? distNm(m.pts[i - 1].lat, m.pts[i - 1].lon, p.lat, p.lon) : 0; return { ...p, cum: d }; });
  const scale = m.total && d ? m.total / d : 1;
  const next = rows.findIndex(r => r.cum * scale > flownNm + 2);
  return `<div class="route"><div class="rlist">${rows.map((r, i) => {
    const passed = next === -1 || i < next;
    const eta = !passed && m.stage >= 1 ? hhmm(Date.now() + (r.cum * scale - flownNm) / gs * 3600000, m.arrTz) : '';
    return `<div class="rr ${passed ? 'passed' : ''} ${i === next ? 'next' : ''}"><i></i><b>${esc(r.ident)}</b><span>${esc(r.type === 'apt' ? title(r.name) : r.via && r.via !== 'DCT' ? 'via ' + r.via : r.type === 'toc' ? 'Top of climb' : r.type === 'tod' ? 'Top of descent' : '')}</span>
      <span class="alt">${r.planAlt ? n0(r.planAlt) + ' ft' : ''}</span><span class="dist">${n0(r.cum * scale)} nm</span><span class="eta">${eta ? eta + ' local' : passed ? 'passed' : ''}</span></div>`;
  }).join('')}</div>
    <div class="rside"><h3>Flight plan</h3><p class="mono">${esc(m.f.route || '')}</p>${stat('Planned distance', m.total ? n0(m.total * 1.852) + ' km' : '--', m.total ? n0(m.total) + ' nm' : '')}${stat('Cruise', esc(m.f.cruiseFl || '--'))}${stat('Aircraft', esc(m.f.type || '--'), esc(m.f.reg || ''))}</div></div>`;
}
function belowPage(m) {
  if (!m.live) return `<div class="empty">${ico('globe')}<b>Waiting for the flight</b><span>When the simulator is connected you will see what is below you.</span></div>`;
  const s = m.sim, c = nearestCity(s.lat, s.lon), off = localOffset(s.lat, s.lon, null), el = sunElevation(s.lat, s.lon);
  const where = geo?.address ? [geo.address.City || geo.address.Subregion, geo.address.Region, geo.address.CntryName || geo.address.CountryCode].filter(Boolean).join(', ') : null;
  const sky = el > 6 ? 'Daylight' : el > -6 ? (el > 0 ? 'Low sun' : 'Twilight') : 'Night';
  const horizon = Math.sqrt(2 * 6371 * s.altFt * 0.0003048);
  return `<div class="below"><div class="bmap" id="map-host"></div>
    <div class="bside"><small>Below you</small><h2>${esc(where || (c && c.nm < 60 ? 'Near ' + c.name : c ? c.country + ' region' : 'Over open water'))}</h2>
      ${c ? `<p>${esc(c.name)}, ${esc(c.country)} is ${n0(c.nm * 1.852)} km to the ${compass(c.brg)}.</p>` : ''}
      ${stat('Local time below', hhmm(Date.now(), off), 'UTC' + (off >= 0 ? '+' : '') + off)}${stat('Sky', sky, `Sun ${Math.round(el)}° above the horizon`)}${stat('You can see about', n0(horizon) + ' km', 'to the horizon')}${stat('Position', `${Math.abs(s.lat).toFixed(2)}° ${s.lat >= 0 ? 'N' : 'S'}, ${Math.abs(s.lon).toFixed(2)}° ${s.lon >= 0 ? 'E' : 'W'}`)}
    </div></div>`;
}

// ------------------------------------------------------------------ safety
const SAFETY = [
  ['seatbelt', 'Fasten your seatbelt', 'Insert the metal tip into the buckle and pull the strap tight. To release, lift the buckle. Keep it fastened whenever you are seated.'],
  ['devices', 'Electronic devices', 'Switch devices to flight mode. Large devices must be stowed for take-off and landing.'],
  ['exit', 'Emergency exits', 'There are exits at the front, over the wings and at the rear. The nearest exit may be behind you.'],
  ['lights', 'Floor lighting', 'If the cabin is dark, lights in the floor will lead you to the exits.'],
  ['oxygen', 'Oxygen masks', 'If cabin pressure drops, masks will fall from above. Pull one down, place it over your nose and mouth, and fit your own before helping others.'],
  ['vest', 'Life vest', 'Your life vest is under your seat. Put it over your head, fasten it round your waist, and only inflate it as you leave the aircraft.'],
  ['brace', 'Brace position', 'Lean forward with your head against the seat in front or down to your knees, feet flat on the floor.'],
  ['smoke', 'No smoking', 'Smoking and e-cigarettes are not allowed anywhere on board, including the toilets.'],
];
const SAFETY_ART = {
  seatbelt: '<rect x="20" y="70" width="160" height="18" rx="9" class="f2"/><rect x="78" y="62" width="44" height="34" rx="6" class="f1"/><rect x="88" y="72" width="24" height="14" rx="3" class="f3"/>',
  devices: '<rect x="70" y="30" width="60" height="100" rx="10" class="f2"/><rect x="78" y="44" width="44" height="70" rx="3" class="f3"/><path d="M92 74l16-8v20z" class="f1"/>',
  exit: '<rect x="40" y="40" width="120" height="70" rx="8" class="f1"/><text x="100" y="86" text-anchor="middle" class="tx">EXIT</text><path d="M20 130h40M160 130h20M60 130l-8-8M60 130l-8 8M180 130l-8-8M180 130l-8 8" class="ln"/>',
  lights: '<path d="M20 140L80 40h40l60 100z" class="f2"/><g class="blink">' + [0, 1, 2, 3, 4].map(i => `<circle cx="${76 - i * 9}" cy="${54 + i * 20}" r="4" class="f1"/><circle cx="${124 + i * 9}" cy="${54 + i * 20}" r="4" class="f1"/>`).join('') + '</g>',
  oxygen: '<path d="M100 10v50" class="ln"/><path d="M75 60h50l-6 36a19 19 0 0 1-38 0z" class="f1 drop"/><circle cx="100" cy="125" r="22" class="f2"/>',
  vest: '<path d="M60 40h28l12 20 12-20h28l10 90H50z" class="f1"/><circle cx="100" cy="100" r="6" class="f3"/><path d="M60 140v10M140 140v10" class="ln"/>',
  brace: '<rect x="120" y="30" width="22" height="110" rx="8" class="f2"/><circle cx="105" cy="70" r="14" class="f1"/><path d="M98 82l-24 32 10 28M84 120l28 0" class="ln"/>',
  smoke: '<rect x="50" y="82" width="90" height="16" rx="3" class="f2"/><rect x="140" y="82" width="12" height="16" class="f1"/><circle cx="100" cy="90" r="60" class="no"/><path d="M58 48l84 84" class="no"/>',
};
const safetyArt = k => `<svg viewBox="0 0 200 160" class="sart">${SAFETY_ART[k]}</svg>`;
function safetyPage() {
  return `<div class="safety"><div class="shead"><div><h2>Safety on board</h2><p>Please watch the safety demonstration, even if you fly often. It is different on every aircraft.</p></div>
    <button class="btn" data-safety>${ico('play')}<span>Play the safety video</span></button></div>
    <div class="sgrid">${SAFETY.map(([k, t, d]) => `<div class="sc">${safetyArt(k)}<b>${t}</b><span>${d}</span></div>`).join('')}</div></div>`;
}

// ------------------------------------------------------------------ entertainment
async function moviesPage() {
  const list = await library.list('video');
  return `<div class="movies"><div class="ph"><div><h2>Movies</h2><p>Your own films and videos, kept on this device. Drag and drop them here, or choose files.</p></div>
    <label class="btn">${ico('plus')}<span>Add videos</span><input type="file" accept="video/*" multiple id="add-video" hidden></label></div>
    <div class="drop" id="drop-video">${list.length ? `<div class="posters">${list.map(v => `<div class="poster"><button data-movie="${v.id}" style="${v.poster ? `background-image:url('${v.poster}')` : ''}">${v.poster ? '' : ico('film')}<span class="pl">${ico('play')}</span>${v.at && v.duration ? `<i style="width:${Math.min(100, v.at / v.duration * 100)}%"></i>` : ''}</button>
      <b>${esc(v.name)}</b><small>${v.duration ? dur(v.duration / 60) : ''}</small><button class="x" data-del="${v.id}" title="Remove">${ico('close')}</button></div>`).join('')}</div>`
      : `<div class="dz">${ico('film')}<b>Drop video files here</b><span>MP4 and WebM play on every device. Large films can take a moment to add.</span></div>`}</div></div>`;
}
const ytId = s => { const x = String(s || '').match(/(?:youtu\.be\/|v=|embed\/|shorts\/|live\/)([\w-]{11})/) || String(s || '').match(/^([\w-]{11})$/); return x ? x[1] : null; };
function livePage() {
  const tw = store.get('twitch', []), yt = store.get('videos', []), watching = store.get('watching', null);
  const host = location.hostname, secure = location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(host);
  const player = watching?.kind === 'yt' ? `<iframe src="https://www.youtube-nocookie.com/embed/${esc(watching.id)}?autoplay=1&rel=0" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen title="YouTube"></iframe>`
    : watching?.kind === 'tw' ? `<iframe src="https://player.twitch.tv/?channel=${encodeURIComponent(watching.id)}&parent=${encodeURIComponent(host)}&autoplay=true" allowfullscreen title="Twitch"></iframe>` : '';
  const chat = watching?.kind === 'tw' && store.get('twChat', true) ? `<iframe class="chat" src="https://www.twitch.tv/embed/${encodeURIComponent(watching.id)}/chat?parent=${encodeURIComponent(host)}&darkpopout" title="Twitch chat"></iframe>` : '';
  return `<div class="live ${watching ? 'watching' : ''}">
    ${watching ? `<div class="player">${player}${chat}<div class="pbar"><b>${esc(watching.kind === 'tw' ? watching.id + ' on Twitch' : 'YouTube')}</b>
      ${watching.kind === 'tw' ? `<button class="ghost" data-twchat>${store.get('twChat', true) ? 'Hide chat' : 'Show chat'}</button><a class="ghost" href="https://www.twitch.tv/${encodeURIComponent(watching.id)}" target="_blank" rel="noopener">Open on Twitch</a>` : ''}
      <button class="ghost" data-stopwatch>${ico('close')}<span>Close</span></button></div>
      ${watching.kind === 'tw' && !secure ? '<p class="note">Twitch only plays inside other pages over a secure (https) address. If the player stays blank, use "Open on Twitch".</p>' : ''}</div>` : ''}
    <section><div class="lh"><span class="logo tw">${ico('tv')}</span><div><b>Twitch</b><small>Your favourite channels · the cross removes a channel</small></div>
      <form class="inline" id="tw-form"><input id="tw-name" placeholder="Channel name" autocomplete="off" spellcheck="false"><button class="btn sm">${ico('plus')}<span>Add channel</span></button></form></div>
      <div class="chans">${tw.length ? tw.map(c => `<div class="chan"><button data-tw="${esc(c)}"><span>${esc(c[0]?.toUpperCase() || '?')}</span></button><b>${esc(c)}</b><button class="x" data-twdel="${esc(c)}">${ico('close')}</button></div>`).join('') : '<p class="muted">Add the channels you like to watch.</p>'}</div></section>
    <section><div class="lh"><span class="logo yt">${ico('play')}</span><div><b>YouTube</b><small>Your videos and live streams · search, or paste a link</small></div>
      <form class="inline" id="yt-form"><input id="yt-url" placeholder="Search YouTube or paste a link" autocomplete="off"><button class="btn sm">${ico('search')}<span>Go</span></button></form></div>
      <div class="cats">${['Aviation', 'Travel', 'Nature', 'Science', 'Music', 'News', 'Kids', 'Cockpit views', 'Lofi live'].map(c => `<button data-ytcat="${c}">${c}</button>`).join('')}</div>
      <div class="thumbs">${yt.map(id => `<div class="th"><button data-yt="${esc(id)}" style="background-image:url('https://i.ytimg.com/vi/${esc(id)}/mqdefault.jpg')"><span class="pl">${ico('play')}</span></button><button class="x" data-ytdel="${esc(id)}">${ico('close')}</button></div>`).join('')}</div></section>
    <section><div class="lh"><span class="logo">${ico('wifi')}</span><div><b>Streaming</b><small>Opens in a new tab, signed in with your own account</small></div></div>
      <div class="svc">${[['Netflix', 'https://www.netflix.com', '#e50914'], ['Disney+', 'https://www.disneyplus.com', '#113ccf'], ['Prime Video', 'https://www.primevideo.com', '#00a8e1'], ['BBC iPlayer', 'https://www.bbc.co.uk/iplayer', '#f54997'], ['Spotify', 'https://open.spotify.com', '#1db954'], ['Apple Music', 'https://music.apple.com', '#fa243c']].map(([n, u, c]) => `<a href="${u}" target="_blank" rel="noopener" style="--c:${c}">${n}</a>`).join('')}</div></section></div>`;
}
async function musicPage() {
  const mine = await library.list('audio');
  return `<div class="music">
    <section><h3>Radio</h3><div class="radios">${RADIOS.map(([n, d, u, c], i) => `<button class="radio ${nowAudio?.src === u ? 'on' : ''}" data-radio="${i}" style="--c:${c}"><span class="eq"><i></i><i></i><i></i><i></i></span><b>${n}</b><small>${d}</small></button>`).join('')}</div></section>
    <section><div class="ph"><h3>Your music</h3><label class="btn sm">${ico('plus')}<span>Add music</span><input type="file" accept="audio/*" multiple id="add-audio" hidden></label></div>
      <div class="drop" id="drop-audio">${mine.length ? `<div class="tracks">${mine.map(a => `<div class="track ${nowAudio?.id === a.id ? 'on' : ''}"><button data-track="${a.id}">${ico(nowAudio?.id === a.id && !$('aud').paused ? 'pause' : 'play')}</button><b>${esc(a.name)}</b><button class="x" data-del="${a.id}">${ico('trash')}</button></div>`).join('')}</div>`
        : `<div class="dz small">${ico('music')}<b>Drop music files here</b><span>MP3, AAC and other audio files, kept on this device.</span></div>`}</div></section></div>`;
}
function relaxPage(m) {
  const arrH = m.etaMs ? new Date(m.etaMs + m.arrTz * 3600000).getUTCHours() : null;
  const advice = arrH == null ? null : arrH >= 6 && arrH < 20 ? ['Stay awake', `You arrive at ${hhmm(m.etaMs, m.arrTz)} local time. Try to stay awake, get some daylight and drink plenty of water.`] : ['Try to sleep', `You arrive at ${hhmm(m.etaMs, m.arrTz)} local time. Rest now so you are ready for the night at your destination.`];
  const vol = store.get('calmVol', 0.6), on = store.get('calmOn', null);
  return `<div class="relax"><div class="rcol">
    <section class="calm"><h3>Calm sounds</h3><div class="sounds">${CALM.map(([k, n, d]) => `<button class="snd ${on === k ? 'on' : ''}" data-calm="${k}">${ico(on === k ? 'pause' : 'play')}<b>${n}</b><small>${d}</small></button>`).join('')}</div>
      <label class="vol">Volume <input type="range" min="0" max="1" step="0.05" value="${vol}" id="calm-vol"></label></section>
    <section class="breath"><h3>Breathe</h3><div class="bcirc"><i></i><span id="breath-txt">Breathe in</span></div><p>Breathe in for 4, hold for 4, and out for 6. A few minutes helps you relax and sleep.</p></section></div>
    <section class="tips"><h3>Feel good on board</h3>
      ${advice ? `<div class="tip strong"><b>${advice[0]}</b><span>${advice[1]}</span></div>` : ''}
      <div class="tip"><b>Ankle circles</b><span>Lift your feet off the floor and circle your ankles, 15 times each way, every hour.</span></div>
      <div class="tip"><b>Shoulder rolls</b><span>Roll your shoulders forward, up, back and down, ten times.</span></div>
      <div class="tip"><b>Drink water</b><span>The cabin air is dry. Have a glass of water every hour and go easy on coffee and alcohol.</span></div>
      <div class="tip"><b>Walk</b><span>When the seatbelt sign is off, take a short walk down the aisle.</span></div></section></div>`;
}
function quizPage() {
  if (!quiz || quiz.done) {
    const best = store.get('quizBest', null);
    return `<div class="quiz"><div class="qstart"><span class="qk">QUIZ</span><h2>${quiz?.done ? `You scored ${quiz.score} out of ${quiz.ids.length}` : 'Test yourself'}</h2><p>${quiz?.done ? (quiz.score >= 8 ? 'Excellent! You could be flying this thing.' : quiz.score >= 5 ? 'Well done, a solid score.' : 'Have another go, the questions change every round.') : 'Ten questions on aviation, airports, geography and science.'}</p>
      ${best != null ? `<p class="muted">Your best: ${best} out of 10</p>` : ''}<button class="btn" data-quizstart>${ico('play')}<span>${quiz?.done ? 'Play again' : 'Start'}</span></button></div></div>`;
  }
  const q = QUESTIONS[quiz.ids[quiz.i]], ans = quiz.answer;
  return `<div class="quiz"><div class="qh"><span class="qk">QUIZ</span><span>${esc(q[0])} · Question ${quiz.i + 1} of ${quiz.ids.length}</span><span class="spacer"></span><span>Score ${quiz.score} / ${quiz.i + (ans != null ? 1 : 0)}</span></div>
    <h2 class="qq">${esc(q[1])}</h2>
    <div class="qa">${q[2].map((t, i) => `<button data-qa="${i}" class="${ans == null ? '' : i === q[3] ? 'right' : i === ans ? 'wrong' : 'dim'}" ${ans != null ? 'disabled' : ''}><i>${'ABCD'[i]}</i><span>${esc(t)}</span></button>`).join('')}</div>
    ${ans != null ? `<div class="qf"><b>${ans === q[3] ? 'Correct!' : 'Not quite.'}</b> ${esc(q[4])}<button class="btn sm" data-qnext>${quiz.i + 1 < quiz.ids.length ? 'Next question' : 'See your score'}</button></div>` : ''}</div>`;
}

// ------------------------------------------------------------------ dining and duty free
const PLATE = '<svg viewBox="0 0 200 200" class="plate"><circle cx="100" cy="100" r="86" class="p1"/><circle cx="100" cy="100" r="62" class="p2"/><path d="M70 110c10-26 50-30 64-6-10 16-50 24-64 6z" class="p3"/><circle cx="84" cy="88" r="9" class="p4"/><circle cx="118" cy="86" r="7" class="p5"/><path d="M28 30v40M20 30v18a8 8 0 0 0 16 0V30M172 30v140M172 30c-9 0-14 12-14 28s5 18 14 18" class="p6"/></svg>';
function serviceStatus(m) {
  const offMin = m.t.off ? (Date.now() - Date.parse(m.t.off)) / 60000 : null;
  if (m.stage >= 3) return 'Service has finished';
  if (offMin == null) return 'Service after take-off';
  if (offMin < 20 || m.phase === 3) return 'Service starts after the climb';
  if (m.phase >= 5) return 'Final service, before landing';
  return 'Being served now';
}
function menuData(m) {
  const depH = (((m.t.std ? Date.parse(m.t.std) : Date.now()) / 3600000 + m.depTz) % 24 + 24) % 24;
  return menuFor({ dep: m.f.dep, arr: m.arr, blockMin: m.planBlock ?? (m.total ? m.total / 7 + 25 : 90), depLocalHour: depH, flightNo: m.flightNo });
}
function menuPage(m) {
  const menu = menuData(m), key = 'order.' + fkey(), order = store.get(key, {});
  return `<div class="dining"><div class="dimg">${PLATE}<span>${esc(menu.meal)} on board</span></div>
    <div class="dlist"><h2>Your meal on board</h2>${menu.services.map((s, si) => `<div class="svc-blk"><div class="svh"><b>${esc(s.title)}</b><small>${esc(s.when)}</small></div>
      ${s.dishes.map((d, di) => `<div class="dish ${s.choose && order[si] === di ? 'chosen' : ''}">${s.choose ? `<button data-dish="${si}:${di}" class="pick">${order[si] === di ? ico('check') : ''}</button>` : '<span class="dot"></span>'}
        <div><b>${esc(d.name)}${d.veg ? ' <em class="veg">V</em>' : ''}</b><span>${esc(d.desc)}</span>${d.allergens.length ? `<small>Allergens: ${esc(d.allergens.join(', '))}</small>` : ''}</div></div>${s.choose && di < s.dishes.length - 1 ? '<div class="or">or</div>' : ''}`).join('')}</div>`).join('')}
      <div class="dact"><button class="btn" data-order ${Object.keys(order).length ? '' : 'disabled'}>${ico('check')}<span>${store.get(key + '.sent', false) ? 'Order sent to the crew' : 'Order to my seat'}</span></button><span class="pill">${ico('bell')}${serviceStatus(m)}</span></div>
      <p class="muted">Please tell the crew about any allergies. Dishes are subject to availability.</p></div></div>`;
}
function drinksPage(m) {
  const key = 'drinks.' + fkey(), have = store.get(key, []);
  return `<div class="drinks">${DRINKS.map(([cat, items]) => `<section><h3>${cat}</h3><div class="dgrid">${items.map(d => `<button class="drink ${have.includes(d) ? 'on' : ''}" data-drink="${esc(d)}">${have.includes(d) ? ico('check') : ico('plus')}<span>${esc(d)}</span></button>`).join('')}</div></section>`).join('')}
    <div class="dact"><button class="btn" data-orderdrinks ${have.length && !store.get(key + '.sent', false) ? '' : 'disabled'}>${ico('check')}<span>${store.get(key + '.sent', false) ? 'The crew will bring ' + esc(have.join(', ')) : have.length ? 'Order ' + have.length + ' drink' + (have.length > 1 ? 's' : '') + ' to my seat' : 'Tap the drinks you would like'}</span></button><span class="pill">${serviceStatus(m)}</span></div></div>`;
}
function shopPage(m) {
  const cur = currencyFor(m.f.dep), basket = store.get('basket.' + fkey(), {});
  const art = c => ({ Fragrance: 'leaf', 'Skin care': 'leaf', Watches: 'globe', Accessories: 'bag', Travel: 'wifi', Kids: 'pin', Food: 'dining' }[c] || 'bag');
  const count = Object.values(basket).reduce((a, q) => a + q, 0);
  return `<div class="shop"><div class="ph"><div><h2>Duty free</h2><p>Order now and the crew will bring it to your seat. Pay on board by card.</p></div>${count ? `<button class="btn" data-go="duty/basket">${ico('bag')}<span>Your order (${count})</span></button>` : ''}</div>
    <div class="items">${DUTY_FREE.map(([c, n, p, d]) => `<div class="item"><div class="iart">${ico(art(c))}</div><small class="cat">${esc(c)}</small>
    <b>${esc(n)}</b><span>${esc(d)}</span><div class="ibuy"><em>${cur}${p}</em><button class="btn sm" data-buy="${esc(n)}">${basket[n] ? ico('check') + '<span>' + basket[n] + ' added</span>' : ico('plus') + '<span>Add</span>'}</button></div></div>`).join('')}</div></div>`;
}
function basketPage(m) {
  const cur = currencyFor(m.f.dep), key = 'basket.' + fkey(), basket = store.get(key, {}), sent = store.get(key + '.sent', false);
  const lines = Object.entries(basket).filter(([, q]) => q > 0).map(([n, q]) => ({ n, q, p: DUTY_FREE.find(x => x[1] === n)?.[2] || 0 }));
  const total = lines.reduce((s, l) => s + l.q * l.p, 0);
  return `<div class="basket"><h2>Your order</h2>${lines.length ? `<div class="blines">${lines.map(l => `<div class="bl"><b>${esc(l.n)}</b><span class="q"><button data-qty="${esc(l.n)}:-1">−</button>${l.q}<button data-qty="${esc(l.n)}:1">+</button></span><em>${cur}${l.q * l.p}</em></div>`).join('')}
    <div class="bl total"><b>Total</b><span></span><em>${cur}${total}</em></div></div>
    <div class="dact"><button class="btn" data-sendbasket ${sent ? 'disabled' : ''}>${ico('bag')}<span>${sent ? 'The crew will bring your order' : 'Order from the crew'}</span></button><span class="pill">Pay on board by card</span></div>`
    : `<div class="empty">${ico('bag')}<b>Your order is empty</b><span>Add something from the shop.</span><button class="btn" data-go="duty/shop">Go to the shop</button></div>`}</div>`;
}

// ------------------------------------------------------------------ destination
function wxText(a) {
  if (!a) return null;
  const w = a.wxString ? ({ '-RA': 'Light rain', RA: 'Rain', '+RA': 'Heavy rain', '-SN': 'Light snow', SN: 'Snow', BR: 'Mist', FG: 'Fog', '-DZ': 'Drizzle', TS: 'Thunderstorms', '-SHRA': 'Showers', SHRA: 'Showers', HZ: 'Haze' }[a.wxString] || a.wxString) : null;
  return w || ((a.clouds || []).some(c => c.cover === 'OVC') ? 'Overcast' : (a.clouds || []).some(c => c.cover === 'BKN') ? 'Mostly cloudy' : (a.clouds || []).length ? 'Partly cloudy' : 'Clear skies');
}
function cityPage(m) {
  const a = wx?.airports?.[m.arr]?.metar, now = Date.now(), diff = m.arrTz - m.depTz;
  const day = new Date(now + m.arrTz * 3600000).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  return `<div class="dest"><div class="dmap" id="map-host"></div><div class="dshade"></div>
    <div class="dinfo"><small>${esc(iata(m.arr))} · ${esc(title(m.f.arrName) || '')}</small><h1>${esc(m.arrCity)}</h1>
      <div class="dtime"><b>${hhmm(now, m.arrTz)}</b><span>${esc(day)}<br>${diff === 0 ? 'Same time as ' + esc(m.depCity) : `${diff > 0 ? '+' : ''}${diff} h from ${esc(m.depCity)}`}</span></div>
      <div class="drow">${stat('Weather', a?.temp != null ? Math.round(a.temp) + '°C' : '--', wxText(a) || 'Not available yet')}${stat('Wind', a?.wspd != null ? n0(a.wspd * 1.852) + ' km/h' : '--', a ? (a.wdir === 'VRB' ? 'Variable' : 'From ' + compass(Number(a.wdir) || 0)) : '')}${stat('Arriving', hhmm(m.etaMs, m.arrTz), 'local time')}${stat('Flight time left', m.toGo === 0 ? 'Arrived' : dur(m.remainMin))}</div></div></div>`;
}
function arrivalPage(m) {
  const a = wx?.airports?.[m.arr]?.metar;
  return `<div class="arrive"><h2>Arriving in ${esc(m.arrCity)}</h2><div class="row4">${stat('Local time on arrival', hhmm(m.etaMs, m.arrTz))}${stat('Weather', a?.temp != null ? Math.round(a.temp) + '°C' : '--', wxText(a) || '')}${stat('Airport', esc(iata(m.arr)), esc(title(m.f.arrName) || ''))}${stat('Runway', esc(m.f.arrRwy || '--'), 'planned')}</div>
    <div class="tips"><div class="tip"><b>Before landing</b><span>When the seatbelt sign comes on, return to your seat, fasten your seatbelt, stow your table and put your seat upright. Open the window blind.</span></div>
    <div class="tip"><b>After landing</b><span>Please stay seated with your seatbelt fastened until the aircraft has stopped at the gate and the seatbelt sign is off.</span></div>
    <div class="tip"><b>Your belongings</b><span>Take care opening the overhead lockers, as items may have moved during the flight. Check the seat pocket before you leave.</span></div></div></div>`;
}

// ------------------------------------------------------------------ rendering
function frame(m, body) {
  const isHome = route.s === 'home';
  const flightStrip = route.s === 'flight' && !['route', 'safety'].includes(route.p);
  return `${isHome ? header(m) : nav(m)}<main class="pg pg-${route.p || 'home'}">${body}</main>${flightStrip ? strip(m) : ''}`;
}
async function body(m) {
  switch (route.s === 'home' ? 'home' : route.p) {
    case 'home': return home(m);
    case 'map': case 'closeup': {
      const v = flightValues(m);
      return `<div class="mapwrap"><div class="maphost" id="map-host"></div>${route.p === 'closeup' ? `<div class="mstats">${stat('Altitude', v.alt)}${stat('Ground speed', v.gs)}${stat('Outside temperature', v.oat)}</div>` : ''}</div>`;
    }
    case 'view3d': return `<div class="mapwrap"><div class="maphost sky" id="map-host"></div><div class="cams">${CAMERAS.map(([id, l]) => `<button data-cam="${id}" class="${cam === id ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
    case 'data': return dataPage(m);
    case 'journey': return journey(m);
    case 'below': return belowPage(m);
    case 'route': return routePage(m);
    case 'safety': return safetyPage();
    case 'movies': return moviesPage();
    case 'live': return livePage();
    case 'music': return musicPage();
    case 'relax': return relaxPage(m);
    case 'quiz': return quizPage();
    case 'menu': return menuPage(m);
    case 'drinks': return drinksPage(m);
    case 'shop': return shopPage(m);
    case 'basket': return basketPage(m);
    case 'city': return cityPage(m);
    case 'arrival': return arrivalPage(m);
    default: return home(m);
  }
}

let drawing = false, again = false;
async function draw(full = false) {
  if (!S.flight) return;
  if (drawing) { again = true; return; }
  drawing = true;
  try {
    const m = model();
    const page = route.s === 'home' ? 'home' : route.p;
    const screen = $('screen');
    const sameMap = MAP_PAGES.has(page) && mapInst && mapKey === page && !full;
    if (sameMap) {
      // keep the map, refresh the chrome and the text around it
      const top = screen.querySelector('.hdr,.nav'); if (top) top.outerHTML = route.s === 'home' ? header(m) : nav(m);
      const st = screen.querySelector('.strip'); if (st) st.outerHTML = strip(m);
      if (page === 'closeup') { const ms = screen.querySelector('.mstats'); if (ms) { const v = flightValues(m); ms.innerHTML = stat('Altitude', v.alt) + stat('Ground speed', v.gs) + stat('Outside temperature', v.oat); } }
      if (page === 'below') { const side = screen.querySelector('.bside'); if (side) { const tmp = document.createElement('div'); tmp.innerHTML = belowPage(m); side.replaceWith(tmp.querySelector('.bside')); } }
      if (page === 'city') { const di = screen.querySelector('.dinfo'); if (di) { const tmp = document.createElement('div'); tmp.innerHTML = cityPage(m); di.replaceWith(tmp.querySelector('.dinfo')); } }
      feedMap(m);
    } else if (full || LIVE_PAGES.has(page) || !screen.querySelector('main')) {
      const keepScroll = screen.querySelector('main')?.scrollTop || 0;
      disposeMap();
      screen.innerHTML = frame(m, await body(m));
      if (!full) { const mn = screen.querySelector('main'); if (mn) mn.scrollTop = keepScroll; }
      mountMap(m, page);
      if (page === 'home') loadHomeExtras(m);
    } else {
      const top = screen.querySelector('.hdr,.nav'); if (top) top.outerHTML = route.s === 'home' ? header(m) : nav(m);
      const st = screen.querySelector('.strip'); if (st) st.outerHTML = strip(m);
    }
    overlays(m);
  } finally {
    drawing = false;
    if (again) { again = false; setTimeout(() => draw(), 50); }
  }
}

function mountMap(m, page) {
  const host = $('map-host');
  if (!host) return;
  if (page === 'view3d') { mapInst = createMap3d(host); if (mapInst) { mapInst.setMode(cam); mapInst.setAircraft(m.f.type || '', theme.livery); } }
  else { mapInst = createMap2d(host, theme, { mode: page === 'map' ? 'world' : page === 'closeup' ? 'close' : page === 'below' ? 'below' : 'dest', dest: m.b ? [m.b.lat, m.b.lon] : null }); }
  mapKey = page;
  feedMap(m);
}
function disposeMap() { mapInst?.dispose(); mapInst = null; mapKey = ''; }
function feedMap(m) {
  if (!mapInst) return;
  const routePts = m.pts.map(x => [x.lat, x.lon]);
  const track = (m.f.track || []).filter(p => p && p[0] != null);
  mapInst.update(m.sim, routePts, track, { dep: iata(m.f.dep), arr: iata(m.arr), depCity: m.depCity, arrCity: m.arrCity });
  if (mapKey === 'below' && m.live && Date.now() - geoAt > 60000) {
    geoAt = Date.now();
    fetch(`https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?f=json&langCode=en&featureTypes=&location=${m.sim.lon},${m.sim.lat}`)
      .then(r => r.json()).then(d => { geo = d?.address ? d : null; }).catch(() => { geo = null; });
  }
}

async function loadHomeExtras(m) {
  const vids = await library.list('video');
  const menu = menuData(m), main = menu.services.find(s => s.choose) || menu.services[0];
  const next = { movie: vids[0] || null, meal: main ? { title: main.title, dish: main.dishes[0]?.name || '' } : null };
  if (JSON.stringify(next.meal) !== JSON.stringify(homeExtras.meal) || next.movie?.id !== homeExtras.movie?.id) { Object.assign(homeExtras, next); if (route.s === 'home') { const t = document.querySelector('.tiles'); if (t) { const tmp = document.createElement('div'); tmp.innerHTML = home(model()); t.replaceWith(tmp.querySelector('.tiles')); } } }
}

// ------------------------------------------------------------------ overlays: welcome, safety video, arrival, PA
function overlays(m) {
  const key = fkey();
  // welcome while boarding, once per flight
  if (m.stage === 0 && store.get('welcomed', '') !== key && !$('ov-welcome')) showWelcome(m);
  // safety video when the aircraft starts to taxi
  if (lastStage === 0 && m.stage === 1 && store.get('safetyShown', '') !== key) { store.set('safetyShown', key); showSafety(); }
  // arrival screen at the gate
  if (lastStage != null && lastStage < 4 && m.stage === 4 && store.get('arrived', '') !== key) { store.set('arrived', key); showArrival(m); }
  // announcements from the flight deck, and the cabin crew's own at each phase
  const pa = m.f.ife?.pa;
  if (pa && pa.at !== lastPa) { if (lastPa !== null) say('From the flight deck', pa.text); lastPa = pa.at; }
  else if (lastPa === null) lastPa = pa?.at || '';
  if (lastStage != null && m.stage !== lastStage) {
    const auto = { 1: 'We are preparing for departure. Please make sure your seatbelt is fastened, your table is stowed and your seat is upright.', 2: `We are on our way to ${m.arrCity}. Sit back, relax and enjoy the flight.`,
      3: `Welcome to ${m.arrCity}. Please stay seated with your seatbelt fastened until the seatbelt sign has been switched off.` }[m.stage];
    if (auto) say('Cabin crew', auto);
  }
  lastStage = m.stage;
  document.body.classList.toggle('belt', !!m.belt);
}
function overlay(id, html, cls = '') {
  $(id)?.remove();
  const d = document.createElement('div'); d.id = id; d.className = 'ov ' + cls; d.innerHTML = html;
  document.body.append(d);
  return d;
}
function showWelcome(m) {
  overlay('ov-welcome', `<div class="wl"><div class="wmark">${mark()}<span>${esc(theme.name)}</span></div><h1><span>WELCOME</span><span class="outline">ON BOARD</span></h1>
    <p>${esc(m.flightNo)} · ${esc(m.depCity)} to ${esc(m.arrCity)}</p><small>Touch the screen to start</small><b class="seat">${esc(seat)}</b></div>`, 'wscreen')
    .addEventListener('click', () => { store.set('welcomed', fkey()); $('ov-welcome')?.remove(); });
}
function showArrival(m) {
  const a = wx?.airports?.[m.arr]?.metar;
  overlay('ov-arrival', `<div class="wl"><div class="wmark">${mark()}<span>${esc(theme.name)}</span></div><h1><span>WELCOME TO</span><span class="outline">${esc(m.arrCity.toUpperCase())}</span></h1>
    <p>Local time <b>${hhmm(Date.now(), m.arrTz)}</b>${a?.temp != null ? ` · ${Math.round(a.temp)}°C, ${esc(wxText(a) || '')}` : ''}</p><p>Thank you for flying with ${esc(theme.name)}. We hope to see you again soon.</p><small>Touch the screen to close</small></div>`, 'wscreen arrival')
    .addEventListener('click', () => $('ov-arrival')?.remove());
}
let safetyTimer = null;
function showSafety() {
  let i = 0;
  const d = overlay('ov-safety', `<div class="sv"><div class="svtop">${mark()}<span>${esc(theme.name)} · Safety demonstration</span><span class="spacer"></span><button class="ghost" data-sclose>Skip</button></div>
    <div class="svstage" id="sv-stage"></div><div class="svbar"><i id="sv-prog"></i></div></div>`, 'safetyv');
  const step = () => {
    if (i >= SAFETY.length) { closeSafety(); return; }
    const [k, t, txt] = SAFETY[i];
    $('sv-stage').innerHTML = `<div class="svscene" style="animation:svin .6s ease">${safetyArt(k)}<div><small>${i + 1} of ${SAFETY.length}</small><h2>${t}</h2><p>${txt}</p></div></div>`;
    $('sv-prog').style.width = ((i + 1) / SAFETY.length * 100) + '%';
    i++; safetyTimer = setTimeout(step, 7000);
  };
  d.querySelector('[data-sclose]').addEventListener('click', closeSafety);
  step();
}
function closeSafety() { clearTimeout(safetyTimer); $('ov-safety')?.remove(); }
function say(from, text) {
  $('pa-from').textContent = from; $('pa-text').textContent = text;
  $('pa').classList.add('on'); clearTimeout(paTimer); paTimer = setTimeout(() => $('pa').classList.remove('on'), 14000);
}

// ------------------------------------------------------------------ media players
async function playMovie(id) {
  const v = await library.get(id);
  if (!v) return;
  const url = URL.createObjectURL(v.blob);
  const d = overlay('ov-movie', `<div class="mv"><video src="${url}" controls autoplay playsinline></video><div class="mvbar"><b>${esc(v.name)}</b><span class="spacer"></span><button class="ghost" data-mclose>${ico('close')}<span>Close</span></button></div></div>`, 'movie');
  const vid = d.querySelector('video');
  vid.addEventListener('loadedmetadata', () => { if (v.at && v.at < (vid.duration || 0) - 30) vid.currentTime = v.at; }, { once: true });
  const save = () => library.setProgress(id, vid.currentTime);
  const iv = setInterval(save, 10000);
  d.querySelector('[data-mclose]').addEventListener('click', () => { save(); clearInterval(iv); URL.revokeObjectURL(url); d.remove(); if (route.p === 'movies') draw(true); });
  stopAudio();
}
function playAudio(src, name, id = null) {
  stopCalmAll();
  const a = $('aud');
  if (nowAudio?.src === src && !a.paused) { a.pause(); nowAudio = { ...nowAudio, paused: true }; miniBar(); return; }
  if (nowAudio?.src !== src) { if (nowAudio?.blobUrl) URL.revokeObjectURL(nowAudio.blobUrl); a.src = src; }
  a.play().catch(() => say('Music', 'That station is not available right now. Please try another.'));
  nowAudio = { src, name, id, paused: false, blobUrl: src.startsWith('blob:') ? src : null };
  miniBar();
}
function stopAudio() { const a = $('aud'); a.pause(); a.removeAttribute('src'); if (nowAudio?.blobUrl) URL.revokeObjectURL(nowAudio.blobUrl); nowAudio = null; miniBar(); }
function stopCalmAll() { stopCalm(); store.set('calmOn', null); }
function miniBar() {
  const b = $('mini');
  if (!nowAudio) { b.classList.remove('on'); return; }
  b.classList.add('on');
  b.innerHTML = `<span class="eq ${nowAudio.paused ? 'paused' : ''}"><i></i><i></i><i></i><i></i></span><b>${esc(nowAudio.name)}</b><button data-mtoggle>${ico(nowAudio.paused ? 'play' : 'pause')}</button><button data-mstop>${ico('close')}</button>`;
}

// ------------------------------------------------------------------ actions
function go(where) {
  const [s, p] = where.split('/');
  route = { s, p: s === 'home' ? '' : p || SECTIONS[s].pages[0][0] };
  store.set('route', route);
  draw(true);
}
// every order also goes to the live updates channel on Discord (when live updates are on in the EFB)
const order = (kind, items, total = '') => fetch('/api/ife/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, seat, items, total }) }).catch(() => {});
const post = (path, value) => fetch('/api/patch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc: 'flight', ops: [{ op: 'set', path, value }] }) }).catch(() => {});

async function addFiles(files, kind) {
  const list = [...files].filter(f => f.type.startsWith(kind));
  if (!list.length) return;
  say('Library', `Adding ${list.length} file${list.length > 1 ? 's' : ''}…`);
  for (const f of list) await library.add(f);
  say('Library', `${list.length} file${list.length > 1 ? 's' : ''} added.`);
  draw(true);
}

document.addEventListener('click', async e => {
  const b = e.target.closest('button,[data-go]');
  if (!b) return;
  const d = b.dataset;
  if (d.go) go(d.go);
  else if ('efb' in d) location.href = '/#pilot';
  else if ('call' in d) { const on = !store.get('call', false); store.set('call', on); post(['ife', 'calls', seat], on ? { at: new Date().toISOString() } : null); say('Cabin crew', on ? 'A member of the cabin crew will be with you shortly.' : 'Call cancelled.'); draw(); }
  else if (d.cam) { cam = d.cam; store.set('cam', cam); mapInst?.setMode?.(cam); document.querySelectorAll('[data-cam]').forEach(x => x.classList.toggle('on', x.dataset.cam === cam)); }
  else if ('safety' in d) showSafety();
  else if (d.movie) playMovie(d.movie);
  else if (d.del) { await library.remove(d.del); if (nowAudio?.id === d.del) stopAudio(); draw(true); }
  else if (d.tw) { store.set('watching', { kind: 'tw', id: d.tw }); stopAudio(); draw(true); }
  else if (d.twdel) { store.set('twitch', store.get('twitch', []).filter(x => x !== d.twdel)); draw(true); }
  else if ('twchat' in d) { store.set('twChat', !store.get('twChat', true)); draw(true); }
  else if (d.yt) { store.set('watching', { kind: 'yt', id: d.yt }); stopAudio(); draw(true); }
  else if (d.ytdel) { store.set('videos', store.get('videos', []).filter(x => x !== d.ytdel)); draw(true); }
  else if (d.ytcat) { if (d.ytcat === 'Lofi live') { store.set('watching', { kind: 'yt', id: 'jfKfPfyJRdk' }); draw(true); } else window.open('https://www.youtube.com/results?search_query=' + encodeURIComponent(d.ytcat), '_blank', 'noopener'); }
  else if ('stopwatch' in d) { store.set('watching', null); draw(true); }
  else if (d.radio != null) { const r = RADIOS[+d.radio]; playAudio(r[2], r[0]); draw(true); }
  else if (d.track) { const t = await library.get(d.track); if (t) { if (nowAudio?.id === t.id) playAudio(nowAudio.src, t.name, t.id); else playAudio(URL.createObjectURL(t.blob), t.name, t.id); } draw(true); }
  else if ('mtoggle' in d) { const a = $('aud'); if (a.paused) { a.play(); nowAudio.paused = false; } else { a.pause(); nowAudio.paused = true; } miniBar(); }
  else if ('mstop' in d) { stopAudio(); if (route.p === 'music') draw(true); }
  else if (d.calm) { const on = store.get('calmOn', null); if (on === d.calm) { stopCalmAll(); } else { stopAudio(); playCalm(d.calm, store.get('calmVol', 0.6)); store.set('calmOn', d.calm); } draw(true); }
  else if ('quizstart' in d) { quiz = { ids: quizRound(10), i: 0, score: 0, answer: null }; draw(true); }
  else if (d.qa != null) { const q = QUESTIONS[quiz.ids[quiz.i]]; quiz.answer = +d.qa; if (+d.qa === q[3]) quiz.score++; draw(true); }
  else if ('qnext' in d) { quiz.i++; quiz.answer = null; if (quiz.i >= quiz.ids.length) { quiz.done = true; store.set('quizBest', Math.max(store.get('quizBest', 0), quiz.score)); } draw(true); }
  else if (d.dish) { const [si, di] = d.dish.split(':').map(Number); const key = 'order.' + fkey(), o = store.get(key, {}); o[si] = o[si] === di ? undefined : di; store.set(key, JSON.parse(JSON.stringify(o))); store.set(key + '.sent', false); draw(true); }
  else if ('order' in d) {
    const m = model(), menu = menuData(m), o = store.get('order.' + fkey(), {});
    const items = Object.entries(o).map(([si, di]) => menu.services[si]?.dishes[di]?.name).filter(Boolean);
    store.set('order.' + fkey() + '.sent', true); post(['ife', 'orders', seat], { items, at: new Date().toISOString() }); order('meal', items);
    say('Cabin crew', `Thank you. We will bring your ${items.join(' and ')} to seat ${seat}.`); draw(true);
  }
  else if (d.drink) { const key = 'drinks.' + fkey(), have = store.get(key, []); const next = have.includes(d.drink) ? have.filter(x => x !== d.drink) : [...have, d.drink]; store.set(key, next); store.set(key + '.sent', false); draw(true); }
  else if ('orderdrinks' in d) { const key = 'drinks.' + fkey(), have = store.get(key, []); if (!have.length) return; store.set(key + '.sent', true); post(['ife', 'drinks', seat], { items: have, at: new Date().toISOString() }); order('drinks', have); say('Cabin crew', `Thank you. We will bring your ${have.join(', ')} to seat ${seat}.`); draw(true); }
  else if (d.buy) { const key = 'basket.' + fkey(), bk = store.get(key, {}); bk[d.buy] = (bk[d.buy] || 0) + 1; store.set(key, bk); store.set(key + '.sent', false); draw(true); }
  else if (d.qty) { const [n, dq] = d.qty.split(':'); const key = 'basket.' + fkey(), bk = store.get(key, {}); bk[n] = Math.max(0, (bk[n] || 0) + Number(dq)); if (!bk[n]) delete bk[n]; store.set(key, bk); store.set(key + '.sent', false); draw(true); }
  else if ('sendbasket' in d) {
    const bk = store.get('basket.' + fkey(), {}), cur = currencyFor(model().f.dep), lines = Object.entries(bk).filter(([, q]) => q > 0);
    const total = lines.reduce((t, [n, q]) => t + q * (DUTY_FREE.find(x => x[1] === n)?.[2] || 0), 0);
    store.set('basket.' + fkey() + '.sent', true); post(['ife', 'dutyFree', seat], { items: bk, at: new Date().toISOString() });
    order('dutyfree', lines.map(([n, q]) => `${q} × ${n}`), cur + total); say('Cabin crew', 'Thank you. The crew will bring your duty-free order to your seat.'); draw(true); }
  else if ('bri' in d) { bright = Math.max(0.35, Math.min(1, bright + Number(d.bri))); store.set('bright', bright); document.documentElement.style.setProperty('--bri', bright);
$('seat-no').textContent = seat; }
  else if ('off' in d) overlay('ov-off', '<div class="off"><small>Touch to wake the screen</small></div>', 'blackout').addEventListener('click', () => $('ov-off')?.remove());
});
document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'tw-form') {
    const name = $('tw-name').value.trim().replace(/^.*twitch\.tv\//i, '').replace(/[^\w]/g, '').toLowerCase();
    if (name) store.set('twitch', [...new Set([...store.get('twitch', []), name])]);
    draw(true);
  } else if (e.target.id === 'yt-form') {
    const v = $('yt-url').value.trim(), id = ytId(v);
    if (id) { store.set('videos', [id, ...store.get('videos', []).filter(x => x !== id)].slice(0, 16)); store.set('watching', { kind: 'yt', id }); stopAudio(); draw(true); }
    else if (v) window.open('https://www.youtube.com/results?search_query=' + encodeURIComponent(v), '_blank', 'noopener');
  }
});
document.addEventListener('change', e => {
  if (e.target.id === 'add-video') addFiles(e.target.files, 'video');
  if (e.target.id === 'add-audio') addFiles(e.target.files, 'audio');
});
document.addEventListener('input', e => { if (e.target.id === 'calm-vol') { store.set('calmVol', +e.target.value); setCalmVolume(+e.target.value); } });
for (const ev of ['dragover', 'drop']) document.addEventListener(ev, e => {
  const zone = e.target.closest?.('.drop');
  if (!zone) return;
  e.preventDefault();
  if (ev === 'drop') addFiles(e.dataTransfer.files, zone.id === 'drop-audio' ? 'audio' : 'video');
});
$('aud').addEventListener('ended', () => { nowAudio = null; miniBar(); });

// breathing guide
setInterval(() => { const t = $('breath-txt'); if (!t) return; const s = (Date.now() / 1000) % 14; t.textContent = s < 4 ? 'Breathe in' : s < 8 ? 'Hold' : 'Breathe out'; }, 250);
// clocks and live numbers
setInterval(() => { const page = route.s === 'home' ? 'home' : route.p; if (LIVE_PAGES.has(page) || MAP_PAGES.has(page)) draw(); else { const m = S.flight && model(); if (m) { const top = document.querySelector('.hdr,.nav'); if (top) top.outerHTML = route.s === 'home' ? header(m) : nav(m); } } }, 5000);
window.addEventListener('resize', () => mapInst?.resize?.());
document.documentElement.style.setProperty('--bri', bright);
$('seat-no').textContent = seat;

// ------------------------------------------------------------------ start
async function start() {
  try {
    const s = await fetch('/api/state').then(r => r.json());
    S = { flight: s.flight, sim: s.sim, settings: s.settings || {} };
    await airlinesReady.catch(() => {});
    applyTheme();
    if (route.s !== 'home' && !SECTIONS[route.s]?.pages.some(p => p[0] === route.p)) route = { s: 'home', p: '' };
    lastStage = model().stage;
    draw(true);
  } catch { setTimeout(start, 5000); return; }
  const es = new EventSource('/api/events');
  let pending = false;
  es.onmessage = ev => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.t === 'sim') S.sim = msg.d;
      else if (msg.t === 'doc' && msg.doc === 'flight') { const changed = msg.d?.type !== S.flight?.type || msg.d?.flightNo !== S.flight?.flightNo; S.flight = msg.d; if (changed) { applyTheme(); draw(true); return; } }
      else if (msg.t === 'doc' && msg.doc === 'settings') { S.settings = msg.d; applyTheme(); }
      else return;
      if (!pending) { pending = true; setTimeout(() => { pending = false; const page = route.s === 'home' ? 'home' : route.p; if (MAP_PAGES.has(page)) draw(); else if (LIVE_PAGES.has(page) && msg.t === 'doc') draw(); else overlays(model()); }, 800); }
    } catch { /* ignore */ }
  };
  es.onerror = () => { es.close(); setTimeout(start, 5000); };
  const m = model();
  if (m.arr && m.arr !== '----') fetch('/api/weather?ids=' + encodeURIComponent(m.arr)).then(r => r.json()).then(d => { wx = d; wxKey = m.arr; }).catch(() => {});
  setInterval(() => { const mm = model(); if (mm.arr && mm.arr !== '----' && (mm.arr !== wxKey || !wx)) fetch('/api/weather?ids=' + encodeURIComponent(mm.arr)).then(r => r.json()).then(d => { wx = d; wxKey = mm.arr; }).catch(() => {}); }, 600000);
}
start();
