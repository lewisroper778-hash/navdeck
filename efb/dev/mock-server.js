// Development stand-in for the Windows host: same API, with a scripted flight instead of the simulator.
// Usage: node efb/dev/mock-server.js [port]      then open http://localhost:8640
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = +process.argv[2] || 8640;
const WEB = path.join(__dirname, '..', 'web');
const LIB = fs.mkdtempSync(path.join(os.tmpdir(), 'navdeck-efb-lib-'));
// like the Windows host: the bundled QRH and FCOM manuals are in Documents from the start
// like GroundCharges on the host
const CHARGE_DEFAULTS = { pushback: 500, boardingPerPax: 5, deboardingPerPax: 4, cateringPerPax: 14, deicing: 3500, landingPerTonne: 15, paxCharge: 25, handlingPerTonne: 18, navUnitRate: 95 };
const rate = k => (state.settings.charges && state.settings.charges[k] >= 0 ? state.settings.charges[k] : CHARGE_DEFAULTS[k]);
function addAirportCharges(f, iso) {
  f.gsx = f.gsx || { receipts: [] };
  if (f.gsx.airportCharges) return false;
  const pax = (f.load && f.load.final && f.load.final.pax) || (f.plan && f.plan.pax) || 0;
  const t = ((f.plan && (f.plan.maxTow || f.plan.estTow)) || 0) / 1000;
  const arr = (f.diversion && f.diversion.to) || f.arr, dep = f.dep, cur = state.settings.currency || 'EUR';
  const add = (type, text, amount) => amount > 0 && f.gsx.receipts.push({ id: Math.random().toString(36).slice(2, 12), time: iso, type, text, amount: Math.round(amount * 100) / 100, currency: cur, auto: true });
  if (t > 0) {
    add('Landing fee', `${arr}, ${t.toFixed(1)} t MTOW`, t * rate('landingPerTonne'));
    add('Ground handling', `Turnaround at ${arr}, ${t.toFixed(1)} t MTOW`, t * rate('handlingPerTonne'));
    if (f.distanceNm > 0) add('Navigation charges', `En-route ${dep}-${arr}, ${Math.round(f.distanceNm * 1.852)} km`, f.distanceNm * 1.852 / 100 * Math.sqrt(t / 50) * rate('navUnitRate'));
  }
  if (pax > 0) add('Passenger charges', `${pax} departing passengers at ${dep}`, pax * rate('paxCharge'));
  f.gsx.airportCharges = true;
  notify('Airport charges added', 'See GSX > Receipts.', 'good');
  return true;
}

// like Store.EnsurePic on the host: the pilot's own name is the PIC on every sector
function ensurePic(f) {
  const name = (state.settings.picName || '').trim();
  if (!name) return false;
  f.crew = f.crew || [];
  const pic = f.crew.find(c => c.role === 'PIC');
  if (!pic) { f.crew.unshift({ role: 'PIC', name }); return true; }
  if (pic.name === name) return false;
  pic.name = name; return true;
}
const MANUALS = path.join(__dirname, '..', 'manuals');
if (fs.existsSync(MANUALS)) fs.cpSync(MANUALS, path.join(LIB, 'docs'), { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff': 'font/woff' };

const state = { flight: { id: 'none', navlog: [], times: {}, fuel: {}, goArounds: [], fuelChecks: [], crew: [], safety: [], movement: [], occ: { messages: {}, turnaround: {}, delays: [] }, gsx: { receipts: [] } }, settings: {}, library: {}, safety: { reports: {} }, history: [], archive: {} };
let sim = { connected: false };
const clients = new Set();

function applyOp(root, op) {
  let node = root;
  const p = op.path;
  for (let i = 0; i < p.length - 1; i++) {
    if (node[p[i]] === null || typeof node[p[i]] !== 'object') node[p[i]] = typeof p[i + 1] === 'number' ? [] : {};
    node = node[p[i]];
  }
  const last = p[p.length - 1];
  if (op.op === 'set') node[last] = op.value;
  else if (op.op === 'push') { if (!Array.isArray(node[last])) node[last] = []; node[last].push(op.value); }
  else if (op.op === 'del') { if (Array.isArray(node)) node.splice(last, 1); else delete node[last]; }
}
const send = msg => { const data = `data: ${JSON.stringify(msg)}\n\n`; clients.forEach(c => c.write(data)); };
const pushDoc = doc => send({ t: 'doc', doc, d: state[doc] });
const notify = (title, text, kind = 'info') => send({ t: 'notify', d: { title, text, kind } });
const summary = f => ({ id: f.id, date: f.times.out || f.created, flightNo: f.flightNo, dep: f.dep, arr: f.arr, type: f.type,
  blockMs: f.times.out && f.times.in ? Date.parse(f.times.in) - Date.parse(f.times.out) : null, rate: f.landing ? f.landing.rate : null,
  burnKg: f.fuel.out != null && f.fuel.in != null ? f.fuel.out - f.fuel.in : null,
  airMs: f.times.off && f.times.on ? Date.parse(f.times.on) - Date.parse(f.times.off) : null, distanceNm: f.distanceNm ?? null,
  arrFuelDiffKg: f.fuel.in != null && f.fuel.planLanding != null ? f.fuel.in - f.fuel.planLanding : null, goArounds: (f.goArounds || []).length,
  diverted: !!f.diversion, airline: f.airline || '', reg: f.reg || '', pic: f.closed?.name || '',
  paxStars: f.scores?.paxStars ?? null, revenue: f.scores?.revenue ?? null, profit: f.scores?.profit ?? null, currency: f.scores?.currency || '',
  depDelayMin: f.scores?.depDelayMin ?? null, arrDelayMin: f.scores?.arrDelayMin ?? null, delayCodes: f.scores?.delayCodes || null,
  approachScore: f.approach?.score ?? null, stable: f.approach ? f.approach.stable !== false : null, imported: !!f.imported, source: f.source || '' });

// MOCK_HISTORY=1: a career's worth of flights, for screenshots of the Pilot page
if (process.env.MOCK_HISTORY) {
  const legs = [['EGLL', 'EHAM', 'A20N', 55, 200], ['EHAM', 'EGLL', 'A20N', 60, 200], ['EGLL', 'LEMD', 'A321', 135, 670], ['LEMD', 'EGLL', 'A321', 140, 670], ['EGLL', 'KJFK', 'B77W', 470, 3000],
    ['KJFK', 'EGLL', 'B77W', 420, 3000], ['EGLL', 'EDDF', 'A20N', 80, 350], ['EGKK', 'LPPT', 'B738', 165, 860], ['EGLL', 'VHHH', 'A35K', 760, 5200], ['EGCC', 'EGLL', 'AT76', 70, 150]];
  const start = Date.parse('2026-03-01T06:00:00Z');
  for (let i = 0; i < 46; i++) {
    const [dep, arr, type, mins, nm] = legs[i % legs.length];
    const out = new Date(start + i * 4.3 * 86400000 + (i % 7) * 3600000);
    state.history.unshift({ id: 'h' + i, date: out.toISOString(), flightNo: 'BAW' + (100 + i), dep, arr, type, blockMs: (mins + 18) * 60000, airMs: mins * 60000, distanceNm: nm,
      rate: [48, 95, 140, 180, 220, 260, 310, 150, 110, 420, 205, 75, 640, 170][i % 14], arrFuelDiffKg: [-40, 80, 210, -120, 30, 60, -15][i % 7], goArounds: i === 17 ? 1 : 0, diverted: i === 29, airline: 'BAW', reg: 'G-EUYA', pic: 'Lewis Roper',
      paxStars: [5, 4.5, 4, 5, 3.5, 4.5, 5, 3, 4][i % 9], revenue: Math.round(nm * 22 + 9000), profit: Math.round(nm * 6 + [2400, -800, 1500, 3100, 600][i % 5]), currency: 'EUR',
      depDelayMin: [2, 9, 24, -3, 41, 0, 12][i % 7], arrDelayMin: [-4, 6, 18, -8, 35, -2, 9][i % 7], delayCodes: i % 7 === 4 ? ['93'] : i % 7 === 2 ? ['81'] : [],
      approachScore: [96, 88, 72, 91, 64, 99][i % 6], stable: i % 6 !== 4 });
  }
}

// ---------------------------------------------------------------- sample SimBrief plan
function sampleOfp() {
  const now = Math.floor(Date.now() / 1000);
  const fixes = [
    ['EGLL', 'apt', 51.4706, -0.4619, 0, 0, 7400], ['DET', 'vor', 51.304, 0.5973, 9000, 540, 6900], ['DVR', 'vor', 51.1625, 1.359, 17000, 900, 6500],
    ['TOC', 'wpt', 51.05, 1.9, 25000, 1140, 6250], ['KONAN', 'wpt', 51.1308, 2.0, 25000, 1200, 6200], ['KOK', 'vor', 51.0948, 2.6523, 25000, 1500, 6000],
    ['TOD', 'wpt', 51.3, 3.3, 25000, 1860, 5800], ['HELEN', 'wpt', 51.2353, 3.8686, 18000, 2100, 5700], ['SUGOL', 'wpt', 52.5253, 3.9672, 7000, 2700, 5450],
    ['EHAM', 'apt', 52.3086, 4.7639, 0, 3300, 5200],
  ];
  return {
    params: { units: 'kgs', request_id: 'mock-ofp-1' }, general: { icao_airline: 'BAW', flight_number: '428', route: 'DET L6 DVR UL9 KONAN UL607 KOK HELEN SUGOL', route_distance: '231', costindex: '20', initial_altitude: '25000' },
    atc: { callsign: 'BAW428' }, aircraft: { icaocode: 'A20N', reg: 'G-TTNA', max_passengers: '180' },
    origin: { icao_code: 'EGLL', iata_code: 'LHR', name: 'London Heathrow', plan_rwy: '27R', pos_lat: '51.4706', pos_long: '-0.461941' }, destination: { icao_code: 'EHAM', iata_code: 'AMS', name: 'Amsterdam Schiphol', plan_rwy: '18R', pos_lat: '52.308613', pos_long: '4.763889' },
    alternate: { icao_code: 'EHRD', name: 'Rotterdam' },
    times: { sched_out: String(now + 600), sched_in: String(now + 600 + 4800), sched_block: '4800', est_time_enroute: '3300', orig_timezone: '0', dest_timezone: '1' },
    fuel: { plan_ramp: '7600', plan_takeoff: '7400', plan_landing: '5200', taxi: '200', enroute_burn: '2200', alternate_burn: '900', reserve: '1100' },
    weights: { pax_count: '168', bag_count: '142', cargo: '1200', oew: '44300', est_zfw: '60100', est_tow: '67500', est_ldw: '65300', max_zfw: '64300', max_tow: '79000', max_ldw: '67400', pax_weight: '84', bag_weight: '15' },
    crew: { cpt: 'L ROPER', fo: 'A PATEL', pu: 'S MORGAN', fa: ['J DAVIES', 'K OBI'] },
    navlog: { fix: fixes.map(([ident, type, lat, lon, alt, t, fob]) => ({ ident, name: ident, type, pos_lat: String(lat), pos_long: String(lon), altitude_feet: String(alt), time_total: String(t), fuel_plan_onboard: String(fob), via_airway: 'DCT', distance: '30' })) },
  };
}

// ---------------------------------------------------------------- sample VATSIM traffic
function sampleVatsim() {
  const apts = [['EGLL', 51.47, -0.46], ['EHAM', 52.31, 4.76], ['LFPG', 49.01, 2.55], ['EDDF', 50.03, 8.56], ['LEMD', 40.47, -3.56], ['EIDW', 53.42, -6.27], ['EGKK', 51.15, -0.19], ['LIRF', 41.8, 12.24], ['KJFK', 40.64, -73.78], ['EGCC', 53.35, -2.27]];
  const types = ['A20N', 'B738', 'A321', 'B77W', 'A359', 'E190', 'B789', 'A320', 'C172'];
  const pilots = [];
  let seed = 7;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 60; i++) {
    const a = apts[Math.floor(r() * apts.length)], b = apts[Math.floor(r() * apts.length)];
    const k = r();
    pilots.push({ cid: 1000000 + i * 37, callsign: ['BAW', 'KLM', 'AFR', 'DLH', 'EZY', 'RYR', 'IBE', 'EIN'][i % 8] + (100 + i * 7), name: 'Pilot ' + (i + 1),
      lat: a[1] + (b[1] - a[1]) * k, lon: a[2] + (b[2] - a[2]) * k, alt: Math.round(r() * 38000), gs: Math.round(120 + r() * 360), hdg: Math.round(r() * 359),
      dep: a[0], arr: b[0] === a[0] ? 'EGLL' : b[0], aircraft: types[i % types.length],
      planAlt: String(24000 + (i % 5) * 4000), rules: 'I', squawk: String(1000 + i * 13).slice(0, 4), logon: new Date(Date.now() - (20 + i) * 60000).toISOString(),
      depPos: [a[1], a[2]], arrPos: b[0] === a[0] ? [51.47, -0.46] : [b[1], b[2]] });
  }
  return { updated: new Date().toISOString(), fetched: new Date().toISOString(), pilots };
}

// ---------------------------------------------------------------- scripted flight (what the Windows host does from FSUIPC data)
function simStep(action) {
  const f = state.flight, iso = new Date().toISOString();
  const tele = extra => { sim = { connected: true, hasPosition: true, stage: 0, lat: 51.47, lon: -0.46, altFt: 80, gsKt: 0, vsFpm: 0, fobKg: 7600, onGround: true, simUtc: iso, aircraft: 'Airbus A320neo', faultProfile: 'Fenix A320 family', gearDown: true, parkingBrake: false, gForce: 1.0, aglFt: 0, deck: { n1: [21, 21], flapsIndex: 0, flapsPct: 0, spoilersPct: 0, beacon: true, nav: true, strobe: false, landing: false, taxi: true, baroHpa: 1013, autopilot: false }, ...sim, ...extra, connected: true }; send({ t: 'sim', d: sim }); };
  if (action === 'connect') tele({});
  else if (action.startsWith('wait-')) { const was = sim; send({ t: 'sim', d: { connected: false, waiting: action.slice(5) } }); sim = was; }
  else if (action === 'refuel') { f.fuel.uplift = 3100; f.gsx.receipts.push({ id: 'auto-fuel', time: iso, type: 'Fuel', text: '3,100 kg Jet A-1 uplift', amount: 2945, currency: 'EUR', auto: true }); notify('Receipt saved', 'Fuel uplift 3,100 kg'); pushDoc('flight'); }
  else if (action === 'out') {
    f.times.out = iso; f.fuel.out = 7580; tele({ stage: 1, gsKt: 14, fobKg: 7580 }); notify('Off blocks', 'Recorded automatically', 'good');
    if (f.load) {   // like Paperwork.SignAtPushback on the host
      if (!f.load.final) Object.assign(f.load, { final: { pax: f.load.booked, noShows: 0, late: 0, jump: 0, bags: f.load.bagsBooked || f.load.booked, time: iso, auto: true }, edition: (f.load.edition || 0) + 1 });
      const pic = (f.crew.find(c => c.role === 'PIC') || {}).name || 'PIC';
      for (const k of ['sheetSig', 'lidSig']) if (!f.load[k]) f.load[k] = { name: pic, image: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnLz4=', time: iso, auto: true };
    }
    pushDoc('flight');
  }
  else if (action === 'shutdown') { f.parked = iso; notify('Parked, engines shut down', 'Sign and close the journey log to finish the flight.', 'good'); pushDoc('flight'); }
  else if (action === 'off') { f.times.off = iso; f.fuel.off = 7390; tele({ stage: 2, gsKt: 160, altFt: 900, aglFt: 820, onGround: false, fobKg: 7390, vsFpm: 2400, gearDown: false, deck: { ...sim.deck, n1: [92, 92], flapsIndex: 1, strobe: true, landing: true, taxi: false } }); notify('Airborne', 'Take-off time recorded', 'good'); pushDoc('flight'); }
  else if (action === 'fix') {
    const i = f.navlog.findIndex(x => !x.ata);
    if (i >= 0) {
      const x = f.navlog[i], off = Date.parse(f.times.off);
      x.ata = new Date(off + (x.planT + 60 + i * 20) * 1000).toISOString();
      x.fob = Math.round(x.planFob + (i % 2 ? -140 - i * 12 : 90));
      x.alt = x.planAlt; x.auto = true;
      // like the host's track recording: a couple of points per fix, slightly off the planned line
      f.track = f.track || [];
      const prev = f.navlog[i - 1];
      if (prev && Number.isFinite(prev.lat)) for (const t of [0.35, 0.7]) f.track.push([prev.lat + (x.lat - prev.lat) * t + 0.06 * Math.sin(i + t * 3), prev.lon + (x.lon - prev.lon) * t + 0.05, Math.round(x.planAlt * (0.9 + 0.1 * t))]);
      if (Number.isFinite(x.lat)) f.track.push([x.lat + 0.02, x.lon, x.planAlt]);
      const prevFix = sim.lat != null ? [sim.lat, sim.lon] : [x.lat, x.lon];
      const hdg = Math.round((Math.atan2((x.lon - prevFix[1]) * Math.cos(x.lat * Math.PI / 180), x.lat - prevFix[0]) * 180 / Math.PI + 360) % 360);
      tele({ stage: 2, altFt: x.planAlt, aglFt: x.planAlt - 40, gearDown: false, deck: { ...sim.deck, n1: [80, 80], flapsIndex: 0, landing: x.planAlt < 10000, taxi: false, strobe: true }, gsKt: 430, iasKt: 270, mach: 0.78, oatC: -15 - x.planAlt / 600, windDir: 250, windKt: 42, hdg, pitch: 2.5, bank: 0, fobKg: x.fob, onGround: false, lat: x.lat, lon: x.lon, nextDistNm: 24 });
      notify('Waypoint ' + x.ident, 'Time and fuel on board logged');
      pushDoc('flight');
    }
  } else if (action === 'fuelcheck') { f.fuelChecks.push({ time: iso, fob: sim.fobKg, plan: sim.fobKg + 120, auto: true }); f.lastFuelCheck = iso; notify('Fuel check', 'Recorded automatically'); pushDoc('flight'); }
  else if (action === 'touchandgo') { f.goArounds.push({ time: iso, raFt: 0, kind: 'touch-and-go', reason: '', remark: '' }); notify('Touch-and-go', 'The flight continues', 'warn'); pushDoc('flight'); }
  else if (action === 'mastercaution') {   // as the host does when the aircraft's master caution stays on in flight
    const x = { id: Math.random().toString(36).slice(2, 12), time: iso, key: 'hyd1', label: 'Engine 1 hydraulic pump fault', level: 'fault', source: 'auto', profile: 'Fenix A320 family', phase: 'In flight', altFt: 25000, discord: 'sending' };
    (f.faults = f.faults || []).push(x); state.posted = [...(state.posted || []), 'fault:' + x.label];
    notify('Engine 1 hydraulic pump fault', 'Reported to the NAVDECK faults channel.', 'bad'); pushDoc('flight');
    setTimeout(() => { x.discord = new Date().toISOString(); pushDoc('flight'); }, 300);
  }
  else if (action === 'crash') { f.crash = { time: iso, reason: 'The simulator reported a crash', lat: sim.lat, lon: sim.lon, altFt: sim.altFt }; notify('Aircraft lost', 'The simulator reported a crash.', 'bad'); pushDoc('flight'); }
  else if (action === 'goaround') { f.goArounds.push({ time: iso, raFt: 410, reason: '', remark: '' }); notify('Go-around detected', 'A reason is required before closing', 'warn'); pushDoc('flight'); }
  else if (action === 'on') {
    f.times.on = iso; f.fuel.on = 5290;
    f.landing = { rate: 164, runway: '18R', airport: 'EHAM', distFt: 1420, offsetFt: 6.5, lengthFt: 12467, widthFt: 197, gsKt: 134, lat: 52.36, lon: 4.71 };
    const last = f.navlog[f.navlog.length - 1];
    if (last && !last.ata) { last.ata = iso; last.fob = 5290; last.auto = true; }
    tele({ stage: 3, gsKt: 60, altFt: 0, onGround: true, fobKg: 5290 }); notify('Landed', '164 fpm on runway 18R', 'good'); pushDoc('flight');
  } else if (action === 'in') { f.times.in = iso; f.fuel.in = 5180; tele({ stage: 4, gsKt: 0, fobKg: 5180 }); notify('On blocks', 'Flight ready to sign and close', 'good'); addAirportCharges(f, iso); pushDoc('flight'); }
  else if (action === 'gsxpush') {   // as the host does when GSX reports the pushback completed
    const r = { id: Math.random().toString(36).slice(2, 12), time: iso, type: 'Pushback', text: `Pushback at ${f.dep} (GSX, narrow-body)`, amount: rate('pushback'), currency: state.settings.currency || 'EUR', auto: true };
    f.gsx.receipts.push(r); notify('Pushback receipt saved', `${r.text}: ${r.amount} ${r.currency}.`, 'good'); pushDoc('flight');
  }
}

// ---------------------------------------------------------------- http
const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const readBody = req => new Promise(resolve => { const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => resolve(Buffer.concat(chunks))); });
const safe = p => { const full = path.normalize(path.join(LIB, p)); return full.startsWith(LIB) ? full : null; };
function listFiles(dir, base = '') {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? listFiles(path.join(dir, e.name), base + e.name + '/')
    : [{ path: base + e.name, size: fs.statSync(path.join(dir, e.name)).size }]);
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);
  try {
    if (p === '/api/state') return json(res, 200, { flight: state.flight, settings: state.settings, library: state.library, safety: state.safety, history: state.history, sim, info: { urls: ['http://192.168.1.20:' + PORT], version: 'dev', driveAvailable: true, uploadTarget: 'truenas', aiBuiltIn: true, update: state.update || { version: '2.1.4', build: 116 } } });
    if (p === '/dev/cut') { clients.forEach(c => c.destroy()); clients.clear(); return json(res, 200, { ok: true }); }   // like a minimised window or a sleeping iPad
    if (p === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': ok\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
    }
    if (p === '/api/ife/order' && req.method === 'POST') {       // IFE orders go to the live Discord channel in the real app
      const body = JSON.parse(await readBody(req) || '{}');
      (globalThis.ifeOrders ||= []).push(body);
      return json(res, 200, { ok: true, posted: false });
    }
    if (p === '/dev/ife-orders') return json(res, 200, globalThis.ifeOrders || []);
    if (p === '/api/patch' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      body.ops.forEach(op => {
        if (body.doc === 'safety') {   // as on the host: a closed report is locked; reports are opened through /api/safety/open
          const r = state.safety.reports[op.path[1]];
          if (op.path[0] !== 'reports' || !r || (op.path.length === 2 && op.op !== 'del')) return;
          if (r.status === 'closed' && op.path[2] !== 'review') return;   // submitted: only the safety team's review
        }
        applyOp(state[body.doc], op);
      });
      pushDoc(body.doc);
      if (body.doc === 'settings' && !state.flight.closed && ensurePic(state.flight)) pushDoc('flight');
      return json(res, 200, { ok: true });
    }
    if (p === '/api/flight/new' && req.method === 'POST') { state.flight = JSON.parse(await readBody(req)).flight; ensurePic(state.flight); pushDoc('flight'); return json(res, 200, { ok: true }); }
    if (p === '/api/weather') {
      const metar = (id, wdir, wspd, wgst, raw) => ({ icaoId: id, obsTime: Math.floor(Date.now() / 1000) - 600, wdir, wspd, wgst, visib: '10+', temp: 7, dewp: 3, altim: 1013, wxString: id === 'EHAM' ? '-RA' : null,
        clouds: id === 'EHAM' ? [{ cover: 'SCT', base: 1800 }, { cover: 'BKN', base: 2600 }] : [{ cover: 'FEW', base: 3500 }], rawOb: raw });
      const airports = {
        EGLL: { metar: metar('EGLL', 240, 14, null, 'EGLL 081920Z 24014KT 9999 FEW035 07/03 Q1013'), taf: { rawTAF: 'TAF EGLL 081700Z 0818/0924 24014KT 9999 FEW035 TEMPO 0820/0824 25020G32KT 6000 -RA BECMG 0903/0906 27010KT' },
          runways: [{ id: '09L', hdg: 90, lengthM: 3902 }, { id: '27R', hdg: 270, lengthM: 3902 }, { id: '09R', hdg: 90, lengthM: 3660 }, { id: '27L', hdg: 270, lengthM: 3660 }] },
        EHAM: { metar: metar('EHAM', 230, 22, 38, 'EHAM 081925Z 23022G38KT 9999 -RA SCT018 BKN026 08/05 Q1009'), taf: { rawTAF: 'TAF EHAM 081700Z 0818/0924 23020G35KT 9999 BKN025 PROB30 TEMPO 0819/0823 6000 RA' },
          runways: [{ id: '18R', hdg: 183, lengthM: 3800 }, { id: '36L', hdg: 3, lengthM: 3800 }, { id: '24', hdg: 236, lengthM: 3500 }, { id: '06', hdg: 56, lengthM: 3500 }] },
        EBBR: { metar: metar('EBBR', 220, 10, null, 'EBBR 081920Z 22010KT CAVOK 09/04 Q1011'), taf: null, runways: [{ id: '25R', hdg: 245, lengthM: 3638 }, { id: '07L', hdg: 65, lengthM: 3638 }] },
      };
      const ids = String(url.searchParams.get('ids') || '').split(',');
      if (url.searchParams.get('source') === 'vatsim') return json(res, 200, { fetched: new Date().toISOString(), source: 'vatsim', airports: Object.fromEntries(ids.map(i => [i, { raw: airports[i]?.metar?.rawOb || null, runways: airports[i]?.runways || [] }])) });
      return json(res, 200, { fetched: new Date().toISOString(), airports: Object.fromEntries(ids.map(i => [i, airports[i] || { metar: null, taf: null, runways: [] }])) });
    }
    // backups: /dev/backups?on=1 puts one automatic backup in the (pretend) Documents folder
    if (p === '/dev/backups') { state.backupsOn = url.searchParams.get('on') === '1'; return json(res, 200, { ok: true }); }
    if (p === '/api/backup') {
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="NAVDECK EFB backup.zip"', 'X-Navdeck-Flights': String(state.history.length) });
      return res.end(Buffer.from('PK\x05\x06' + '\0'.repeat(18), 'binary'));
    }
    if (p === '/api/backup/list') return json(res, 200, { folder: 'C:\\Users\\pilot\\Documents\\NAVDECK EFB Backups', auto: true,
      backups: state.backupsOn ? [{ file: 'NAVDECK EFB backup 2026-12-24 1830.zip', created: '2026-12-24T18:30:00Z', flights: 12, hours: 24.5, pilot: 'Test Pilot', app: 'NAVDECK EFB', kind: 'backup' }] : [] });
    if (p === '/api/backup/now' && req.method === 'POST') return json(res, 200, { app: 'NAVDECK EFB', kind: 'backup', flights: state.history.length, hours: 3.2, file: 'NAVDECK EFB backup now.zip' });
    if (p === '/api/backup/restore' && req.method === 'POST') {
      await readBody(req);
      return json(res, 200, { ok: true, added: 12, skipped: 0, hours: 24.5, reports: 1, settings: url.searchParams.get('everything') === '1', docs: 0 });
    }
    // app updates: /dev/update?on=1 makes a newer release "appear" (as the Windows app sees on GitHub)
    if (p === '/dev/update') {
      const at = new Date(Date.now() + (url.searchParams.get('due') === '1' ? -60000 : 86400000)).toISOString();
      state.update = url.searchParams.get('on') === '1' ? { version: '2.1.4', build: 116, available: { tag: 'efb-v2.2.0-build130', version: '2.2.0', build: 130, title: 'NAVDECK EFB V2 (2.2.0)',
        notes: "### What's new\n- Flight replay on the debrief\n- AI captain's debrief built in", published: new Date().toISOString(), autoInstall: at }, status: '', progress: 0 } : { version: '2.1.4', build: 116 };
      send({ t: 'update', d: state.update }); return json(res, 200, state.update);
    }
    if (p === '/api/update/check' && req.method === 'POST') return json(res, 200, state.update || { version: '2.1.4', build: 116 });
    if (p === '/api/update/install' && req.method === 'POST') {
      if (!state.update?.available) return json(res, 400, { error: 'NAVDECK EFB is up to date.' });
      state.update.status = 'installing'; state.update.progress = 100; send({ t: 'update', d: state.update }); return json(res, 200, { ok: true });
    }
    if (p === '/api/simbrief/latest') return json(res, 200, { id: 'mock-ofp-2', generated: '1796000000', flightNo: 'BAW432', dep: 'EGLL', arr: 'EHAM' });
    if (p === '/api/flight/phase' && req.method === 'POST') {
      const stage = { parked: 0, taxiout: 1, airborne: 2, taxiin: 3 }[JSON.parse(await readBody(req)).phase];
      if (stage == null) return json(res, 400, { error: 'Unknown phase.' });
      sim = { ...sim, stage }; send({ t: 'sim', d: sim });
      notify('Tracking phase changed', 'NAVDECK is now tracking the flight in the new phase.', 'good');
      return json(res, 200, { ok: true });
    }
    if (p === '/api/tracking-log') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('2026-12-05 00:00:00z  NAVDECK EFB (mock) started\n'); }
    if (p === '/api/flight/undo-landing' && req.method === 'POST') {
      const f = state.flight;
      if (f.closed) return json(res, 400, { error: 'The flight is already closed.' });
      delete f.times.on; delete f.times.in; delete f.fuel.on; delete f.fuel.in; delete f.landing;
      const last = f.navlog[f.navlog.length - 1];
      if (last && last.type === 'apt' && last.auto) { delete last.ata; delete last.fob; delete last.alt; delete last.auto; }
      sim = { ...sim, stage: 2, onGround: false }; send({ t: 'sim', d: sim });
      notify('Landing removed', 'The flight continues; the next landing will be recorded.', 'good'); pushDoc('flight');
      return json(res, 200, { ok: true });
    }
    if (p === '/api/fault' && req.method === 'POST') {
      const b = JSON.parse(await readBody(req));
      if (!(b.message || '').trim()) return json(res, 400, { error: 'Enter the ECAM / EICAS message or describe the fault.' });
      if (state.flight.closed) return json(res, 400, { error: 'The flight is already closed.' });
      const x = { id: Math.random().toString(36).slice(2, 12), time: new Date().toISOString(), key: 'pilot', label: 'Pilot report', level: 'fault', source: 'pilot', reportedBy: b.reportedBy || 'Flight crew',
        message: b.message.trim(), system: b.system || '', remarks: b.remarks || '', phase: 'In flight', altFt: b.altFt ?? null, discord: 'sending' };
      (state.flight.faults = state.flight.faults || []).push(x); state.posted = [...(state.posted || []), 'fault:' + x.message];
      pushDoc('flight');
      setTimeout(() => { x.discord = new Date().toISOString(); pushDoc('flight'); }, 300);
      return json(res, 200, { ok: true, sending: true });
    }
    if (p === '/api/safety/open' && req.method === 'POST') {
      const b = JSON.parse(await readBody(req));
      state.safety.seq = (state.safety.seq || 0) + 1;
      const id = Math.random().toString(36).slice(2, 14);
      const r = { id, number: `SR-${new Date().getUTCFullYear()}-${String(state.safety.seq).padStart(4, '0')}`, type: b.type, typeName: b.typeName, title: '', status: 'open',
        openedAt: new Date().toISOString(), openedBy: b.openedBy || '', severity: '', flight: b.flight || {}, fields: b.fields || {}, labels: b.labels || {}, required: b.required || [], narrative: b.narrative || '' };
      state.safety.reports[id] = r; pushDoc('safety');
      return json(res, 200, r);
    }
    if (p === '/api/safety/close' && req.method === 'POST') {
      const b = JSON.parse(await readBody(req));
      const r = state.safety.reports[b.id];
      if (!r) return json(res, 400, { error: 'Report not found.' });
      if (r.status === 'closed') return json(res, 400, { error: 'This report is already closed.' });
      const miss = [];
      if (!r.severity) miss.push('severity');
      if ((r.narrative || '').trim().length < 10) miss.push('what happened');
      for (const k of r.required) if (r.fields[k] === '' || r.fields[k] == null) miss.push(r.labels[k] || k);
      if (!b.name || !b.outcome) miss.push('name and outcome');
      if (miss.length) return json(res, 400, { error: 'Complete before closing: ' + miss.join(', ') + '.' });
      r.status = 'closed'; r.closed = { time: new Date().toISOString(), name: b.name, outcome: b.outcome, actions: b.actions || '', signature: b.signature || '' };
      const sending = state.settings.sendReports !== false;
      r.discord = sending ? 'sending' : 'off';
      state.posted = [...(state.posted || []), r.number];
      pushDoc('safety');
      if (sending) setTimeout(() => { r.discord = new Date().toISOString(); pushDoc('safety'); notify('Safety report posted', `${r.number} ${r.typeName} was sent to the NAVDECK Discord.`, 'good'); }, 400);
      return json(res, 200, { ok: true, sending });
    }
    if (p === '/api/flight/close' && req.method === 'POST') {
      const f = state.flight;
      if (!f.closed || !f.closed.signature) return json(res, 400, { error: 'The flight must be signed first.' });
      if ((f.goArounds || []).some(g => !g.reason)) return json(res, 400, { error: 'Enter the reason for every go-around first.' });
      if (!(f.flaps && f.flaps.takeoff && f.flaps.landing)) return json(res, 400, { error: 'Enter the takeoff and landing flap settings first.' });
      const mine = Object.values(state.safety.reports).filter(r => r.flight && r.flight.id === f.id && r.status === 'closed').map(r => r.type);
      const need = [];
      if (f.crash) need.push(['crash', 'Accident, hull loss']);
      if ((f.goArounds || []).length) need.push(['unstable', 'Unstable approach / go-around']);
      if (f.landing && f.landing.rate >= (state.settings.hardLandingFpm || 600)) need.push(['hardlanding', 'Hard landing / tailstrike']);
      const minFuel = state.settings.minLandingFuelKg || 1500, dep = f.fuel && (f.fuel.out ?? f.fuel.planRamp);
      const fuelLimit = dep == null || dep >= minFuel * 3 ? minFuel : f.fuel.planReserve > 0 ? f.fuel.planReserve : null;
      if (f.fuel && f.fuel.on != null && fuelLimit != null && f.fuel.on < fuelLimit) need.push(['fuel', 'Fuel event']);
      const missingSr = need.filter(([t]) => !mine.includes(t));
      if (missingSr.length) return json(res, 400, { error: 'Complete and close the required safety report first: ' + missingSr.map(x => x[1]).join('; ') + '.' });
      state.archive[f.id] = JSON.parse(JSON.stringify(f));
      state.history = [summary(f), ...state.history.filter(h => h.id !== f.id)];
      send({ t: 'history', d: state.history });
      return json(res, 200, { ok: true, sending: state.settings.sendReports !== false });
    }
    if (p === '/api/logbook/import' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const rows = (body && body.flights) || [];
      if (!rows.length) return json(res, 400, { error: 'No flights to import.' });
      let added = 0, skipped = 0;
      for (const r of rows.slice(0, 5000)) {
        const t = Date.parse(r.date);
        if (isNaN(t) || !(r.dep || r.arr)) { skipped++; continue; }
        const id = 'imp' + require('crypto').createHash('sha1').update(`${String(r.date).slice(0, 16)}|${(r.dep || '').toUpperCase()}|${(r.arr || '').toUpperCase()}|${r.flightNo || ''}`).digest('hex').slice(0, 16);
        if (state.archive[id]) { skipped++; continue; }
        const out = r.times?.out || new Date(t).toISOString();
        const inT = r.times?.in || (r.blockMin ? new Date(Date.parse(out) + r.blockMin * 60000).toISOString() : null);
        const f = { id, imported: true, source: body.source || 'CSV', created: new Date().toISOString(), flightNo: r.flightNo || '', dep: (r.dep || '').toUpperCase(), arr: (r.arr || '').toUpperCase(), type: (r.type || '').toUpperCase(), reg: r.reg || '',
          times: { out, in: inT, off: r.times?.off || null, on: r.times?.on || null }, fuel: {}, distanceNm: r.distanceNm || null, landing: r.rate ? { rate: r.rate } : null, goArounds: [], closed: { name: r.pic || state.settings.picName || '', signature: '', imported: true } };
        state.archive[id] = f;
        state.history.push(summary(f));
        added++;
      }
      state.history.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      send({ t: 'history', d: state.history });
      return json(res, 200, { ok: true, added, skipped });
    }
    if (p.startsWith('/api/history/')) {
      const id = p.slice('/api/history/'.length);
      if (req.method === 'DELETE') { delete state.archive[id]; state.history = state.history.filter(h => h.id !== id); send({ t: 'history', d: state.history }); return json(res, 200, { ok: true }); }
      return state.archive[id] ? json(res, 200, state.archive[id]) : json(res, 404, { error: 'Flight not found' });
    }
    if (p === '/api/simbrief') return json(res, 200, sampleOfp());
    if (p === '/api/vatsim') return json(res, 200, sampleVatsim());
    // other NAVDECK pilots flying now (from the NAVDECK server in the real app); /dev/traffic?n=0 turns them off
    if (p === '/dev/traffic') { state.trafficN = +url.searchParams.get('n'); return json(res, 200, { ok: true }); }
    if (p === '/api/traffic') {
      const t = new Date(Date.now() - 4000).toISOString();
      const all = [
        { id: 'p1', name: 'Sam K', callsign: 'NDK118', aircraft: 'A320', dep: 'EDDF', arr: 'LIRF', lat: 49.6, lon: 8.9, altFt: 34000, gsKt: 452, hdg: 160, time: t },
        { id: 'p2', name: 'Jordan P', callsign: 'NDK902', aircraft: 'B738', dep: 'LIMC', arr: 'LGAV', lat: 45.2, lon: 12.9, altFt: 37000, gsKt: 470, hdg: 135, time: t },
        { id: 'p3', name: 'Alex M', callsign: 'NDK441', aircraft: 'A20N', dep: 'EIDW', arr: 'EGLL', lat: 53.1, lon: -4.6, altFt: 28000, gsKt: 430, hdg: 110, time: t },
        { id: 'p4', name: 'Chris D', callsign: 'NDK577', aircraft: 'A321', dep: 'LEBL', arr: 'EGKK', lat: 42.4, lon: 2.4, altFt: 31000, gsKt: 445, hdg: 5, time: t },
        { id: 'p5', name: 'Riley T', callsign: 'NDK305', aircraft: 'B789', dep: 'LOWW', arr: 'KJFK', lat: 48.4, lon: 15.2, altFt: 24000, gsKt: 410, hdg: 290, time: t },
      ];
      const n = state.trafficN ?? 5;
      return json(res, 200, { available: true, pilots: all.slice(0, n) });
    }
    if (p === '/api/gsx/probe') return json(res, 200, { ok: false });
    if (p === '/api/gsx/charges' && req.method === 'POST') {
      const ok = !state.flight.closed && addAirportCharges(state.flight, new Date().toISOString());
      if (ok) pushDoc('flight');
      return ok ? json(res, 200, { ok: true }) : json(res, 400, { error: 'Airport charges are already on this flight, or the plan has no weights or passengers to charge for.' });
    }
    if (p === '/api/report.pdf') return json(res, 501, { error: 'PDF export needs the Windows app' });
    if (p === '/api/lib/list') return json(res, 200, listFiles(path.join(LIB, url.searchParams.get('kind'))));
    if (p === '/api/lib/file') {
      const full = safe(path.join(url.searchParams.get('kind'), url.searchParams.get('path')));
      if (!full) return json(res, 400, { error: 'Bad path' });
      if (req.method === 'PUT') { fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, await readBody(req)); return json(res, 200, { ok: true }); }
      if (req.method === 'DELETE') { fs.rmSync(full, { force: true }); return json(res, 200, { ok: true }); }
    }
    // a stand-in for an Ollama server, for the AI debrief
    // the built-in NAVDECK AI (the host forwards to the NAVDECK Google script, which answers like this)
    if (p === '/api/ai/debrief' && req.method === 'POST') {
      const b = JSON.parse(await readBody(req));
      if (b.check) return json(res, 200, { ok: true, model: 'llama-3.3-70b-versatile' });
      const ok = /## Approach/.test(b.facts || '') && /## Touchdown and landing roll/.test(b.facts || '') && /## Fuel/.test(b.facts || '') && /training captain/.test(b.prompt || '') && /^[0-9a-z]+$/.test(b.pilot || '');
      return json(res, 200, { ok: true, model: 'openai/gpt-oss-120b', text: JSON.stringify(ok
        ? { score: 9, verdict: 'Textbook arrival', summary: 'The built-in NAVDECK AI rated this flight.',
          phases: [{ phase: 'Approach', rating: 'good', note: 'Stable at both gates.' }, { phase: 'Punctuality', rating: 'poor', note: 'Arrived late.' }],
          good: [{ point: 'Soft landing', why: '164 fpm, well inside the 60 to 240 fpm band.' }],
          improve: [{ point: 'Arrive closer to schedule', cause: 'The pushback was late.', tip: 'Start boarding earlier.' }] }
        : { score: 1, verdict: 'No data', summary: 'The flight facts were missing.', good: [], improve: [] }) });
    }
    if (p === '/dev/ai/v1/models') return json(res, 200, { data: [{ id: 'llama-3.3-70b-versatile' }] });
    if (p === '/dev/ai/v1/chat/completions' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const ok = /Touchdown rate \d+ fpm/.test(body.messages?.[0]?.content || '') && (req.headers.authorization || '') === 'Bearer test-key';
      const answer = ok ? { score: 8, verdict: 'Smooth and well flown', summary: 'A gentle touchdown in the zone and a tidy approach. Fuel was close to plan.', good: ['Soft landing', 'On the centreline'], improve: ['Arrive closer to schedule'] }
        : { score: 1, verdict: 'No data', summary: 'The flight facts or the key were missing.', good: [], improve: [] };
      return json(res, 200, { model: body.model, choices: [{ message: { role: 'assistant', content: 'Here is the debrief:\n```json\n' + JSON.stringify(answer) + '\n```' } }] });
    }
    if (p === '/dev/ai/api/tags') return json(res, 200, { models: [{ name: 'llama3.1:8b' }] });
    if (p === '/dev/ai/api/generate' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      const ok = /Touchdown rate \d+ fpm/.test(body.prompt || '') && body.format === 'json' && body.stream === false;
      return json(res, 200, { model: body.model, done: true, response: JSON.stringify(ok
        ? { score: 8, verdict: 'Smooth and well flown', summary: 'A gentle touchdown in the zone and a tidy approach. Fuel was close to plan.', good: ['Soft landing', 'On the centreline'], improve: ['Arrive closer to schedule'] }
        : { score: 1, verdict: 'No data', summary: 'The flight facts were missing.', good: [], improve: [] }) });
    }
    if (p.startsWith('/dev/sim/')) { simStep(p.slice('/dev/sim/'.length)); return json(res, 200, { ok: true }); }
    const file = p.startsWith('/lib/') ? safe(p.slice(5)) : path.join(WEB, p === '/' ? 'index.html' : p);
    if (file && file.startsWith(p.startsWith('/lib/') ? LIB : WEB) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      return fs.createReadStream(file).pipe(res);
    }
    res.writeHead(404); res.end('Not found');
  } catch (e) { json(res, 500, { error: String(e.message || e) }); }
}).listen(PORT, () => console.log('NAVDECK EFB mock host on http://localhost:' + PORT));
