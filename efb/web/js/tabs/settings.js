// Settings: sorted by topic, searchable. Units, themes, airline profiles, tabs, SimBrief, GSX and devices.
import { S, h, setS, uid, api, emit } from '../core.js';
import { modal, confirmBox, toast } from '../widgets.js';
import { activeTabs } from '../app.js';
import { testAi, AI_SERVICES, aiProvider, aiOn, builtInAi } from '../ai-debrief.js';
import { showUpdate } from '../update.js';
import { downloadBackup, chooseFile, backupList, backupNow } from '../backup.js';
import { allAirlines, airlineByIcao, airlineOf } from '../airlines.js';

let topic = 'general', query = '';
const PROFILE_COLORS = ['#a78bfa', '#7c3aed', '#2563eb', '#00c8eb', '#e11d48', '#f59e0b', '#16a34a', '#0f766e', '#ea580c', '#475569'];

const seg = (path, options, current) => h('div', { class: 'seg' }, options.map(([v, label]) => h('button', { class: current === v ? 'on' : '', onclick: () => setS(path, v) }, label)));
const toggle = (path, value, label) => h('button', { class: 'switch' + (value ? ' on' : ''), 'aria-label': label, onclick: () => setS(path, !value) });
const text = (path, value, placeholder = '', type = 'text') => {
  const el = h('input', { class: 'input', type, value: value ?? '', placeholder, style: { minWidth: '220px' } });
  el.addEventListener('change', () => setS(path, type === 'number' ? (parseFloat(el.value) || 0) : el.value.trim()));
  return el;
};
const row = (title, hint, control) => ({ title, hint, control });

async function editProfile(existing, preset) {
  const p = existing ? { ...existing } : { id: uid(), name: preset?.name || '', icao: preset?.icao || '', color: PROFILE_COLORS[0], logo: '' };
  const name = h('input', { class: 'input', type: 'text', value: p.name, placeholder: 'Airline name' });
  const icao = h('input', { class: 'input', type: 'text', value: p.icao, placeholder: 'ICAO code, for example BAW', autocapitalize: 'characters', maxlength: 4, list: 'airline-codes' });
  icao.addEventListener('input', () => { const a = airlineByIcao(icao.value); if (a && !name.value.trim()) name.value = a.name; });
  const codes = h('datalist', { id: 'airline-codes' }, allAirlines().map(a => h('option', { value: a.icao }, `${a.name}${a.iata ? ' (' + a.iata + ')' : ''}`)));
  const swatches = h('div', { class: 'swatches' });
  const drawSwatches = () => swatches.replaceChildren(...PROFILE_COLORS.map(c => h('button', { class: p.color === c ? 'on' : '', style: { background: c }, 'aria-label': c, onclick: () => { p.color = c; drawSwatches(); } })));
  drawSwatches();
  const preview = h('img', { class: 'sig-img', style: { maxWidth: '140px', display: p.logo ? 'block' : 'none' }, src: p.logo || '' });
  const file = h('input', { class: 'input', type: 'file', accept: 'image/*' });
  file.addEventListener('change', () => {
    const f = file.files[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => {            // shrink the logo so it stays small in the settings file
      const scale = Math.min(1, 320 / img.width, 160 / img.height);
      const c = h('canvas', { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      p.logo = c.toDataURL('image/png');
      preview.src = p.logo;
      preview.style.display = 'block';
    };
    img.src = URL.createObjectURL(f);
  });
  const ok = await modal({
    title: existing ? 'Edit airline profile' : 'New airline profile',
    body: h('div', { class: 'stack' }, h('label', { class: 'field' }, h('span', null, 'Name'), name), h('label', { class: 'field' }, h('span', null, 'ICAO code (chosen automatically when the flight number or callsign starts with this airline\'s ICAO or IATA code)'), icao, codes),
      h('div', { class: 'field' }, h('span', null, 'Colour'), swatches), h('label', { class: 'field' }, h('span', null, 'Logo'), file), preview),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Save profile', value: true, primary: true }],
  });
  if (!ok || !name.value.trim()) return;
  p.name = name.value.trim();
  p.icao = icao.value.trim().toUpperCase();
  const list = [...(S.settings.profiles || [])];
  const i = list.findIndex(x => x.id === p.id);
  if (i >= 0) list[i] = p; else list.push(p);
  await setS(['profiles'], list);
}

// Ground charge rates; the same defaults as GroundCharges.Defaults on the Windows host.
const CHARGE_RATES = [
  ['pushback', 'Pushback', 'Per pushback, narrow-body.', 500],
  ['boardingPerPax', 'Boarding', 'Per passenger boarded.', 5],
  ['deboardingPerPax', 'Deboarding', 'Per passenger deboarded.', 4],
  ['cateringPerPax', 'Catering', 'Per passenger.', 14],
  ['deicing', 'De-icing', 'Per de-icing, narrow-body.', 3500],
  ['landingPerTonne', 'Landing fee', 'Per tonne of maximum take-off weight.', 15],
  ['paxCharge', 'Passenger charges', 'Per departing passenger.', 25],
  ['handlingPerTonne', 'Ground handling', 'Per tonne of maximum take-off weight, per turnaround.', 18],
  ['navUnitRate', 'Navigation unit rate', 'En-route charge: distance in km / 100 x square root of (MTOW in tonnes / 50) x this rate.', 95],
];

function profilesControl() {
  const list = S.settings.profiles || [];
  const current = airlineOf(S.flight);
  return h('div', { class: 'stack', style: { minWidth: '280px' } },
    list.map(p => h('div', { class: 'row' },
      h('span', { style: { width: '18px', height: '18px', borderRadius: '5px', background: p.color, flex: 'none' } }),
      h('b', { style: { flex: '1' } }, p.name, p.icao ? h('span', { class: 'muted' }, '  ' + p.icao) : null),
      h('button', { class: 'btn small' + (S.settings.activeProfile === p.id ? ' primary' : ''), onclick: () => setS(['activeProfile'], S.settings.activeProfile === p.id ? '' : p.id) }, S.settings.activeProfile === p.id ? 'Default' : 'Use'),
      h('button', { class: 'btn small', onclick: () => editProfile(p) }, 'Edit'),
      h('button', { class: 'btn small danger', 'aria-label': 'Delete profile', onclick: async () => { if (await confirmBox('Delete profile?', p.name, 'Delete', true)) setS(['profiles'], list.filter(x => x.id !== p.id)); } }, '✕'))),
    current && !list.some(p => p.icao && p.icao.toUpperCase() === current.icao) && h('div', { class: 'row' }, h('span', { class: 'muted', style: { flex: '1' } }, `This flight: ${current.name || current.icao} (${current.icao}) has no logo yet.`),
      h('button', { class: 'btn small primary', onclick: () => editProfile(null, current) }, 'Add logo')),
    h('div', null, h('button', { class: 'btn small', onclick: () => editProfile(null) }, 'Add airline profile')));
}

function tabsControl() {
  const tabs = activeTabs();
  const save = next => setS(['tabs'], next.map(t => ({ id: t.id, on: t.on })));
  const move = (i, d) => { const next = [...tabs]; const j = i + d; if (j < 0 || j >= next.length) return; [next[i], next[j]] = [next[j], next[i]]; save(next); };
  return h('div', { class: 'stack', style: { minWidth: '280px', gap: '6px' } }, tabs.map((t, i) => h('div', { class: 'row', style: { flexWrap: 'nowrap' } },
    h('b', { style: { flex: '1' } }, t.label),
    h('button', { class: 'btn small', 'aria-label': 'Move up', disabled: i === 0, onclick: () => move(i, -1) }, '▲'),
    h('button', { class: 'btn small', 'aria-label': 'Move down', disabled: i === tabs.length - 1, onclick: () => move(i, 1) }, '▼'),
    h('button', { class: 'switch' + (t.on ? ' on' : ''), 'aria-label': 'Show ' + t.label, disabled: t.id === 'settings', onclick: () => { const next = tabs.map(x => ({ ...x })); next[i].on = !next[i].on; save(next); } }))));
}

function delaysControl() {
  const list = S.settings.customDelays || [];
  const add = async () => {
    const code = h('input', { class: 'input', type: 'text', placeholder: 'Code, for example C1', maxlength: 4 });
    const reason = h('input', { class: 'input', type: 'text', placeholder: 'Reason' });
    const ok = await modal({ title: 'Own delay code', body: h('div', { class: 'stack' }, code, reason), buttons: [{ label: 'Cancel', value: false }, { label: 'Add', value: true, primary: true }] });
    if (ok && code.value.trim() && reason.value.trim()) setS(['customDelays'], [...list, { code: code.value.trim().toUpperCase(), text: reason.value.trim() }]);
  };
  return h('div', { class: 'stack', style: { minWidth: '280px', gap: '6px' } },
    list.map((d, i) => h('div', { class: 'row' }, h('span', { class: 'tag warn' }, d.code), h('span', { style: { flex: '1' } }, d.text),
      h('button', { class: 'btn small', 'aria-label': 'Remove', onclick: () => setS(['customDelays'], list.filter((_, j) => j !== i)) }, '✕'))),
    h('div', null, h('button', { class: 'btn small', onclick: add }, 'Add own code')));
}

function devicesControl() {
  const urls = S.info.urls || [];
  return h('div', { class: 'stack', style: { minWidth: '280px', gap: '6px' } },
    urls.length ? urls.map(u => h('div', { class: 'row' }, h('b', { class: 'mono', style: { flex: '1' } }, u),
      h('button', { class: 'btn small', onclick: () => navigator.clipboard?.writeText(u).then(() => toast('Address copied.', 'good')) }, 'Copy')))
      : h('span', { class: 'muted' }, 'Shown when the Windows app is running.'));
}

// Stream overlays for OBS / Streamlabs: a page on this PC with a transparent background that follows the flight live.
const OVERLAYS = [
  ['card', 'Flight card', 'Flight, route with progress, altitude, speed, vertical speed and time to go. Bottom left.'],
  ['strip', 'Broadcast strip', 'A full-width lower third, like a TV sports bar. Bottom of the screen.'],
  ['pass', 'Boarding pass', 'A boarding pass ticket with times, aircraft and a phase stamp. Bottom left.'],
  ['instruments', 'Instruments', 'Glass-cockpit tiles: airspeed, altitude, vertical speed with arrow, heading rose. Bottom right.'],
  ['minimal', 'Minimal', 'One slim line at the top: flight, route, phase, altitude, speed, time to go.'],
  ['landing', 'Landing only', 'Nothing until touchdown, then a big landing rate with the rating and passenger stars. Combine with any other.'],
  ['ring', 'Progress ring', 'A round progress ring for how far along the flight is, with the route, altitude and ground speed. Bottom left.'],
  ['arrival', 'Arrivals board', 'An airport arrivals board for the destination: scheduled and estimated time, and time to go. Top right.'],
  ['ticker', 'Company ticker', 'A full-width bar with the flight facts and the latest company message. Bottom of the screen.'],
  ['scorecard', 'Flight score', 'Passenger stars, landing rate, approach score and profit on a score card. Bottom right.'],
];
let ovOpts = { pos: '', scale: '1', theme: 'dark', accent: '' };
function overlayControl() {
  const port = (() => { try { return new URL((S.info.urls || [])[0]).port || '8080'; } catch { return '8080'; } })();
  const address = id => {
    const p = new URLSearchParams({ style: id });
    if (ovOpts.pos) p.set('pos', ovOpts.pos);
    if (ovOpts.scale !== '1') p.set('scale', ovOpts.scale);
    if (ovOpts.theme !== 'dark') p.set('theme', ovOpts.theme);
    if (ovOpts.accent) p.set('accent', ovOpts.accent.replace('#', ''));
    return `http://localhost:${port}/overlay.html?${p}`;
  };
  const grid = h('div', { class: 'ov-grid' });
  const drawGrid = () => { grid.replaceChildren(...OVERLAYS.map(([id, name, about]) => {
    const prev = new URLSearchParams({ style: id, demo: '1', land: id === 'landing' ? '1' : '0' });
    if (ovOpts.theme !== 'dark') prev.set('theme', ovOpts.theme);
    if (ovOpts.accent) prev.set('accent', ovOpts.accent.replace('#', ''));
    if (ovOpts.pos) prev.set('pos', ovOpts.pos);
    return h('div', { class: 'ov-item', 'data-style': id },
      h('div', { class: 'ov-thumb' }, h('iframe', { src: 'overlay.html?' + prev, title: name + ' preview', loading: 'lazy', tabindex: '-1' })),
      h('div', { class: 'ov-meta' }, h('b', null, name), h('small', null, about),
        h('div', { class: 'row' },
          h('button', { class: 'btn small primary', onclick: () => navigator.clipboard?.writeText(address(id)).then(() => toast(`In OBS: Sources → + → Browser, paste the address, width 1920, height 1080.`, 'good', name + ' address copied')).catch(() => toast(address(id))) }, 'Copy address'),
          h('a', { class: 'btn small', href: 'overlay.html?' + new URLSearchParams({ style: id, demo: '1' }), target: '_blank', rel: 'noopener' }, 'Open'))));
  }));
    requestAnimationFrame(() => grid.querySelectorAll('.ov-thumb').forEach(t => t.clientWidth && t.style.setProperty('--ovs', String(t.clientWidth / 1920))));
  };
  const sel = (key, opts) => h('select', { class: 'input', onchange: e => { ovOpts[key] = e.target.value; drawGrid(); } }, opts.map(([v, l]) => h('option', { value: v, selected: ovOpts[key] === v }, l)));
  const accent = h('input', { class: 'input', type: 'color', value: ovOpts.accent || '#4fc3f7', onchange: e => { ovOpts.accent = e.target.value; drawGrid(); } });
  drawGrid();
  // the previews are full 1920 × 1080 pages shrunk to fit their tile
  try { new ResizeObserver(() => grid.querySelectorAll('.ov-thumb').forEach(t => t.style.setProperty('--ovs', String(t.clientWidth / 1920)))).observe(grid); } catch { /* older browsers: default size */ }
  return h('div', { class: 'stack' },
    h('div', { class: 'ov-opts' },
      h('label', { class: 'field' }, h('span', null, 'Position'), sel('pos', [['', 'Style default'], ['bl', 'Bottom left'], ['bc', 'Bottom centre'], ['br', 'Bottom right'], ['tl', 'Top left'], ['tc', 'Top centre'], ['tr', 'Top right']])),
      h('label', { class: 'field' }, h('span', null, 'Size'), sel('scale', [['0.8', 'Small'], ['1', 'Normal'], ['1.25', 'Large'], ['1.5', 'Extra large']])),
      h('label', { class: 'field' }, h('span', null, 'Theme'), sel('theme', [['dark', 'Dark'], ['light', 'Light']])),
      h('label', { class: 'field' }, h('span', null, 'Accent colour'), accent)),
    grid,
    h('p', { class: 'muted' }, 'The address uses localhost, so OBS must run on the same PC as NAVDECK. Every overlay pops up your landing rate at touchdown. You can add more than one, for example Minimal at the top and Landing only in the middle.'));
}

function topics() {
  const st = S.settings, u = st.units, prov = aiProvider(st);
  return [
    { id: 'general', label: 'General', rows: [
      row('Appearance', 'Dark is the cockpit at night, Light is a printed chart. Automatic is light between 07:00 and 19:00.', seg(['theme'], [['night', 'Dark'], ['day', 'Light'], ['auto', 'Automatic']], st.theme)),
      row('Follow the flight', 'Switch pages by themselves as the flight goes on: Flight page at pushback, Route after takeoff, the Arrival part of the Flight page after touchdown, Flight page on blocks.',
        toggle(['followFlight'], st.followFlight !== false, 'Switch pages automatically during the flight')),
      row('Simulator connection', `How NAVDECK reads the simulator. Automatic uses Microsoft SimConnect (built into MSFS, nothing to install) and falls back to FSUIPC7 if SimConnect cannot connect.${S.sim?.connected && S.sim.link ? ' Connected now through ' + S.sim.link + '.' : ''}`,
        seg(['simLink'], [['', 'Automatic'], ['simconnect', 'SimConnect'], ['fsuipc', 'FSUIPC']], st.simLink || '')),
      row('Simulator load', 'Light reads the simulator less often in the cruise and skips add-on warning lights and GSX states. Use it if you notice stutters.',
        seg(['simLoad'], [['', 'Normal'], ['light', 'Light']], st.simLoad || '')),
      row('EFB clock', 'Automatic follows simulator time when it differs from real time.', seg(['clock'], [['auto', 'Automatic'], ['real', 'Real'], ['sim', 'Simulator']], st.clock)),
      row('Your name (PIC)', 'Shown as PIC (captain) on every sector, and used for signatures, journey logs and safety reports.', text(['picName'], st.picName, 'Your name')),
      row('Company name', 'Shown on the journey log.', text(['company'], st.company, 'Airline or virtual airline')),
      row('Company e-mail', 'Used by "Send to company".', text(['companyEmail'], st.companyEmail, 'ops@example.com', 'email')),
    ] },
    { id: 'overlay', label: 'Stream overlay', rows: [
      { ...row('Stream overlays for OBS', 'Show your flight on stream. Pick a style, copy its address, and in OBS or Streamlabs add a Browser source with it (1920 × 1080). The background is transparent and it follows the simulator live.', overlayControl()), wide: true },
    ] },
    { id: 'ai', label: 'AI debrief', rows: [
      row('Rate my flights with AI', 'When a flight is closed, the landing debrief asks an AI to rate it and say what went well and what to work on. Only the numbers of the flight are sent.', toggle(['aiOn'], aiOn(st), 'Rate my flights with AI')),
      row('AI service', builtInAi() ? 'NAVDECK AI comes with the EFB: nothing to set up. Or use a free service with your own key, or your own Ollama server.' : 'A free online service needs no server: each pilot makes their own free key on its website. Or use your own Ollama server.',
        h('select', { class: 'input', onchange: e => setS(['aiProvider'], e.target.value) },
          [...(builtInAi() || prov === 'navdeck' ? [['navdeck', 'NAVDECK AI (built in, no key)']] : []), ...Object.entries(AI_SERVICES).map(([id, x]) => [id, x.name]), ['ollama', 'My own Ollama server'], ['openai', 'Another OpenAI-compatible service']]
            .map(([v, label]) => h('option', { value: v, selected: prov === v }, label)))),
      prov === 'navdeck' ? null : AI_SERVICES[prov]
        ? row('Free key', 'Paste the key you made on the service\'s website. It is kept in this EFB only.', h('div', { class: 'row', style: { flexWrap: 'nowrap' } },
          h('input', { class: 'input', type: 'password', autocomplete: 'off', value: st.aiKey || '', placeholder: 'API key', onchange: e => setS(['aiKey'], e.target.value.trim()) }),
          h('a', { class: 'btn small', href: AI_SERVICES[prov].keyUrl, target: '_blank', rel: 'noopener' }, 'Get a key')))
        : row('Server address', st.aiProvider === 'openai' ? 'The address up to /v1, for example https://api.example.com/v1.' : 'At home, for example http://truenas.local:11434. For friends, the address of your tunnel (Tailscale Funnel or Cloudflare Tunnel).',
          h('input', { class: 'input', type: 'url', value: st.aiUrl || '', placeholder: st.aiProvider === 'openai' ? 'https://api.example.com/v1' : 'http://truenas.local:11434', onchange: e => setS(['aiUrl'], e.target.value.trim()) })),
      prov === 'navdeck' || AI_SERVICES[prov] ? null : row('Access key', 'Only when the server or service checks a key. Sent as "Authorization: Bearer".', h('input', { class: 'input', type: 'password', autocomplete: 'off', value: st.aiKey || '', placeholder: 'Optional', onchange: e => setS(['aiKey'], e.target.value.trim()) })),
      prov === 'navdeck' ? null : row('Model', 'Leave empty for the usual one' + (AI_SERVICES[prov] ? ` (${AI_SERVICES[prov].model}).` : '.') + ' Check lists the models you can use.',
        h('input', { class: 'input', type: 'text', value: st.aiModel || '', placeholder: AI_SERVICES[prov]?.model || 'llama3.1:8b', onchange: e => setS(['aiModel'], e.target.value.trim()) })),
      row('Check the connection', 'Asks the service which models it has.', h('button', { class: 'btn small', onclick: async e => {
        const b = e.currentTarget; b.disabled = true; b.textContent = 'Checking…';
        try { const m = await testAi({ ...st, aiProvider: prov }); toast(m.length ? 'Models: ' + m.slice(0, 12).join(', ') + (m.length > 12 ? '…' : '') : 'Connected, but no models are listed.', 'good', 'AI service reached'); }
        catch (err) { toast(/fetch|NetworkError|Load failed/.test(err.message) ? 'Not reachable. Check the address' + (st.aiProvider === 'ollama' ? ', and that Ollama allows this app (OLLAMA_ORIGINS=*).' : ' and the internet connection.') : err.message, 'bad', 'AI service'); }
        finally { b.disabled = false; b.textContent = 'Check'; } } }, 'Check')),
    ] },
    { id: 'reports', label: 'Journey logs', rows: [
      row('Journey log colours', 'The PDF and the printable log: dark like the app in dark mode, or always one of them.', seg(['logTheme'], [['app', 'Follow the app'], ['light', 'Always light'], ['dark', 'Always dark']], st.logTheme || 'app')),
      row('Post journey logs to the NAVDECK Discord', S.info.reportsAvailable === false
        ? 'Not available in this version of the app.'
        : 'When you sign and close a flight, its journey log PDF and a short summary are posted automatically to the NAVDECK Discord server. The PDF includes the flight, times, fuel, crew names and signatures.',
        toggle(['sendReports'], st.sendReports !== false, 'Post journey logs to the NAVDECK Discord')),
      row('Live flight updates on Discord', S.info.liveAvailable === false
        ? 'Not set up in this version of the app.'
        : 'Posts short updates to the NAVDECK live channel as you fly: pushed back, airborne, landed (with your landing rate) and on blocks.',
        toggle(['liveUpdates'], st.liveUpdates !== false, 'Live flight updates on Discord')),
      row('Show me on the live map', 'While you fly, other NAVDECK pilots see your aircraft on their live map: your name, flight number, aircraft, route, position, height, speed and heading. Nothing is kept after you land.',
        toggle(['shareLive'], st.shareLive !== false, 'Show me on the live map')),
      row('Tracking log', 'A record of what the automatic tracking saw and did: simulator connection, phases, recorded times, corrections and any errors. Open it and send it if a flight was not tracked properly.',
        h('a', { class: 'btn small', href: '/api/tracking-log', target: '_blank', rel: 'noopener' }, 'Open tracking log')),
      // where the PDFs are saved: the NAVDECK TrueNAS (when this version has it) or the NAVDECK Google Drive
      row(`Save journey logs to the NAVDECK ${S.info.uploadTarget === 'truenas' ? 'TrueNAS' : 'Google Drive'}`, S.info.driveAvailable === false
        ? 'Not set up in this version of the app.'
        : `When you sign and close a flight, its journey log PDF is also saved on the NAVDECK ${S.info.uploadTarget === 'truenas' ? 'TrueNAS server' : 'Google Drive'}, in a folder with your name and the year. Closed safety reports are saved there too.`,
        toggle(['driveUpload'], st.driveUpload !== false, `Save journey logs to the NAVDECK ${S.info.uploadTarget === 'truenas' ? 'TrueNAS' : 'Google Drive'}`)),
      row('Waiting to be sent', 'Logs are kept and retried automatically when the PC is offline.', h('span', { class: 'mono' }, String(S.info.outbox ?? 0))),
    ] },
    { id: 'faults', label: 'Aircraft faults', rows: [
      row('Post aircraft faults to the NAVDECK Discord', 'Faults that come up on the aircraft are posted to the faults channel automatically, and so are faults you report by hand from the Flight page.',
        toggle(['sendFaults'], st.sendFaults !== false, 'Post aircraft faults to the NAVDECK Discord')),
      row('Monitoring', 'Warning lights of Fenix, PMDG 737, FlyByWire A32NX and Aerosoft CRJ are read through FSUIPC7 (install its WASM module), plus the simulator\'s own master warning and caution, engine failures, stall and overspeed. For other add-ons (for example FSLabs), report ECAM / EICAS messages with Report a fault.',
        h('span', { class: 'tag accent' }, S.sim.connected ? (S.sim.faultProfile || 'Starting…') : 'Simulator not connected')),
    ] },
    { id: 'safety', label: 'Safety reports', rows: [
      row('Hard landing limit (fpm)', 'A landing at or above this rate needs a hard landing safety report before the flight can be closed.', text(['hardLandingFpm'], st.hardLandingFpm, '600', 'number')),
      row('Minimum fuel at landing (kg)', 'For airliners (3 times this or more on board at off-blocks), landing with less needs a fuel event safety report before the flight can be closed. Light aircraft such as general aviation only need one when they land below the SimBrief planned final reserve. Always in kg.', text(['minLandingFuelKg'], st.minLandingFuelKg, '1500', 'number')),
      row('Go-arounds', 'Every go-around or touch-and-go needs an unstable approach / go-around safety report before the flight can be closed.', h('span', { class: 'muted' }, 'Always required')),
    ] },
    { id: 'units', label: 'Units', rows: [
      row('Weight and fuel', 'Kilograms or pounds everywhere, including the PDF.', seg(['units', 'weight'], [['kg', 'KG'], ['lb', 'LB']], u.weight)),
      row('Fuel volume', 'Used for uplift.', seg(['units', 'volume'], [['l', 'Litres'], ['usg', 'US gallons']], u.volume)),
      row('Altitude', '', seg(['units', 'alt'], [['ft', 'Feet'], ['m', 'Metres']], u.alt)),
      row('Pressure', '', seg(['units', 'press'], [['hpa', 'hPa'], ['inhg', 'inHg']], u.press)),
    ] },
    { id: 'navlog', label: 'NavLog and fuel', rows: [
      row('SimBrief username', 'Username or pilot ID used by "Load SimBrief plan".', text(['simbriefUser'], st.simbriefUser, 'SimBrief username')),
      row('Tell me about new SimBrief plans', 'Checks SimBrief every few minutes while you are not flying, and offers to load a plan you have just generated.', toggle(['simbriefWatch'], st.simbriefWatch !== false, 'Tell me about new SimBrief plans')),
      row('Automatic fuel checks', 'Records the fuel on board during the flight and reminds you.', toggle(['fuelCheckOn'], st.fuelCheckOn, 'Automatic fuel checks')),
      row('Fuel check interval', '', seg(['fuelCheckMin'], [[30, '30 minutes'], [60, '60 minutes']], st.fuelCheckMin)),
      row('Hide TOC and TOD', 'Hides the SimBrief top of climb and top of descent rows.', toggle(['hideTocTod'], st.hideTocTod, 'Hide TOC and TOD')),
    ] },
    { id: 'occ', label: 'OCC', rows: [
      row('Company messages', 'OCC sends messages as the flight progresses.', toggle(['autoMessages'], st.autoMessages, 'Company messages')),
      row('Own delay codes', 'Offered next to the IATA delay codes.', delaysControl()),
    ] },
    { id: 'vatsim', label: 'VATSIM', rows: [
      row('Your VATSIM CID', 'Highlights your own aircraft in the Live section.', text(['vatsimCid'], st.vatsimCid, 'For example 1234567')),
      row('Friends', 'Tap the star next to a pilot in the Live section to add a friend.', h('span', { class: 'muted' }, `${(st.vatsimFriends || []).length} friend${(st.vatsimFriends || []).length === 1 ? '' : 's'}`)),
      row('Clear friends', '', h('button', { class: 'btn small danger', disabled: !(st.vatsimFriends || []).length, onclick: () => setS(['vatsimFriends'], []) }, 'Clear')),
    ] },
    { id: 'gsx', label: 'GSX', rows: [
      row('GSX remote address', 'IP address of the PC running GSX. 127.0.0.1 is this PC.', text(['gsx', 'host'], st.gsx.host, '127.0.0.1')),
      row('GSX remote port', '', text(['gsx', 'port'], st.gsx.port, '8380', 'number')),
      row('Currency', 'Used for receipts and invoices.', text(['currency'], st.currency, 'EUR')),
      row('Fuel price per kg', 'Used for the automatic fuel receipt.', text(['fuelPrice'], st.fuelPrice, '0.95', 'number')),
    ] },
    { id: 'charges', label: 'Ground charges', rows: [
      row('Automatic receipts', 'Adds a receipt when GSX completes pushback, boarding, deboarding, catering or de-icing, and the airport charges (landing fee, passenger charges, ground handling and navigation charges) when you are on blocks. GSX services need FSUIPC7 with its WASM module.',
        toggle(['autoCharges'], st.autoCharges !== false, 'Add ground service receipts and airport charges automatically')),
      row('Prices by aircraft size', 'Pushback, de-icing, boarding and deboarding prices are for a narrow-body (A320, 737). They are multiplied by 0.5 for turboprops and light aircraft, 0.75 for regional jets, 2 for wide-bodies and 3 for very large aircraft (747, A380); catering by 0.6, 0.8, 2.2 and 2.6. Landing fee, ground handling and navigation charges follow the maximum take-off weight.', h('span', { class: 'muted' }, 'Automatic')),
      ...CHARGE_RATES.map(([k, label, hint, def]) => row(`${label} (${st.currency || 'EUR'})`, hint, text(['charges', k], st.charges?.[k] ?? def, String(def), 'number'))),
    ] },
    { id: 'profiles', label: 'Airline profiles', rows: [
      row('Airline logos', 'Show the logo of the airline you are flying automatically, from the flight number, callsign or SimBrief plan. Logos are loaded from a public airline logo service on the internet. A logo you add in an airline profile below is used instead.',
        toggle(['autoLogos'], st.autoLogos !== false, 'Show airline logos automatically')),
      row('Airline profiles', 'Logo and colour for each airline. Add a logo once: every journey log, the top bar and the Discord post for that airline then use it automatically. The airline is recognised from the SimBrief plan, the flight number or the callsign.', profilesControl()),
    ] },
    { id: 'tabs', label: 'Tabs', rows: [
      row('Tabs and sections', 'Switch tabs off or move them.', tabsControl()),
    ] },
    { id: 'devices', label: 'Tablets', rows: [
      row('Open on an iPad or tablet', 'On the same Wi-Fi, open one of these addresses in Safari, then use Share and "Add to Home Screen".', devicesControl()),
      row('Version', '', h('span', { class: 'mono muted' }, 'NAVDECK EFB ' + (S.info.version || 'web'))),
    ] },
    { id: 'backup', label: 'Backup', rows: [
      row('Back up my logbook', 'Saves every flight, your hours, safety reports, settings, airline profiles and documents in one file. Keep it somewhere safe (OneDrive, Google Drive or a USB stick) so you can get it all back after resetting Windows or on a new PC.' + (st.lastBackup ? ' Last downloaded: ' + new Date(st.lastBackup).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + '.' : ''),
        h('button', { class: 'btn small primary', onclick: e => downloadBackup(e.currentTarget) }, 'Download backup')),
      row('Automatic backups', 'After every closed flight, NAVDECK saves a backup in your Documents folder (NAVDECK EFB Backups) and keeps the newest 10. On most PCs Documents is kept in OneDrive, so the backups survive a Windows reset.',
        h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: e => backupNow(e.currentTarget) }, 'Back up now'), toggle(['autoBackup'], st.autoBackup !== false, 'Automatic backups'))),
      row('Restore from a backup', 'Adds the flights and hours from a backup to this logbook. Flights you already have are skipped, so nothing is counted twice. Choose a backup file, or one of the automatic backups below.',
        h('button', { class: 'btn small', onclick: chooseFile }, 'Choose a backup file…')),
      row('Automatic backups on this PC', '', backupList()),
    ] },
    { id: 'updates', label: 'Updates', rows: [
      row('App updates', 'NAVDECK checks for a new version when it opens and every 30 minutes after, and asks you whether to update now or later. If you do not update, it installs by itself a day after the release, but never during a flight.',
        h('div', { class: 'row' }, h('span', { class: 'mono muted' }, 'You have ' + (S.info.update?.version || S.info.version || '?') + (S.info.update?.build ? ' (build ' + S.info.update.build + ')' : '')),
          h('button', { class: 'btn small', onclick: async e => {
            const b = e.currentTarget; b.disabled = true; b.textContent = 'Checking…';
            try { const u = await api('/api/update/check', { method: 'POST', body: {} }); S.info = { ...S.info, update: u }; emit('update', u);
              if (u.available) showUpdate(); else toast('NAVDECK EFB is up to date.', 'good', 'Updates'); }
            catch (err) { toast(err.message, 'bad', 'Updates'); }
            finally { b.disabled = false; b.textContent = 'Check for updates'; } } }, 'Check for updates'))),
    ] },
  ];
}

export default {
  deps: ['settings', 'flight'],
  render(root) {
    const all = topics().map(t => ({ ...t, rows: t.rows.filter(Boolean) }));
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Search settings', value: query, style: { maxWidth: '320px' } });
    const body = h('div', null);
    const nav = h('nav', null);
    const draw = () => {
      const shown = query
        ? [{ label: 'Results', rows: all.flatMap(t => t.rows.filter(r => (r.title + ' ' + r.hint + ' ' + t.label).toLowerCase().includes(query.toLowerCase()))) }]
        : all.filter(t => t.id === topic);
      nav.replaceChildren(...all.map(t => h('button', { class: !query && t.id === topic ? 'on' : '', onclick: () => { topic = t.id; query = ''; search.value = ''; draw(); } }, t.label)));
      body.replaceChildren(...shown.map(t => h('div', { class: 'card' }, h('h3', null, t.label),
        t.rows.length ? t.rows.map(r => h('div', { class: 'setting' + (r.wide ? ' wide' : '') }, h('div', { class: 'info' }, h('b', null, r.title), r.hint && h('small', null, r.hint)), h('div', { class: 'control' }, r.control)))
          : h('div', { class: 'empty' }, 'No setting matches.'))));
    };
    search.addEventListener('input', () => { query = search.value.trim(); draw(); });
    root.append(h('div', { class: 'page-head' }, h('h2', null, 'Settings'), h('div', { class: 'spacer' }), search), h('div', { class: 'settings' }, nav, body));
    draw();
  },
};
