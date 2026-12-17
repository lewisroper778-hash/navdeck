// App shell: navigation, top bar, themes, airline profiles, notifications and automatic company messages.
import { S, on, loadState, connectEvents, h, fmtT, now, usingSimClock, fmtW, fmtAlt, num, stageName, flightTitle, setF, setS, onError, addNotice, nowIso } from './core.js';
import { airlinesReady, airlineCode, airlineOf, airlineLogoImg } from './airlines.js';
import { nextStep } from './steps.js';
import { chatBubble } from './landing-chat.js';
import { loadLatestSimbrief } from './actions.js';
import { signAndClose } from './actions.js';
import { ALL_TABS, RAIL, IFE_ICON, OCC_TEMPLATES, PAGE_ALIASES, SUB_PAGES } from './data.js';
import { flightProgress } from './progress.js';
import { toast, modal } from './widgets.js';
import { defaultFlap } from './flaps.js';
import flight from './tabs/flight.js';
import navlog from './tabs/navlog.js';
import ops from './tabs/ops.js';
import pilot from './tabs/pilot.js';
import { docs } from './tabs/library.js';
import safety from './tabs/safety.js';
import live from './tabs/live.js';
import scores from './tabs/scores.js';
import report from './tabs/report.js';
import settings from './tabs/settings.js';
import debrief, { DEBRIEF_TAB, debriefVisible } from './tabs/debrief.js';

const TABS = { flight, navlog, live, scores, ops, safety, docs, report, pilot, settings, debrief };
const view = document.getElementById('view');
const rail = document.getElementById('rail');
const topbar = document.getElementById('topbar');
let current = null, currentId = '', dirty = false;

// ---------------------------------------------------------------- navigation
export function activeTabs() {
  const saved = S.settings.tabs;
  const order = Array.isArray(saved) ? saved.filter(t => ALL_TABS.some(a => a.id === t.id)) : [];
  // pages added in an update go where they belong in the standard order (Pilot first), not at the end
  ALL_TABS.forEach((t, i) => { if (!order.some(x => x.id === t.id)) order.splice(Math.min(i, order.length), 0, { id: t.id, on: true }); });
  return order.map(t => ({ ...ALL_TABS.find(a => a.id === t.id), on: t.on !== false || t.id === 'settings' }));
}

// Sidebar: sections (flight, ground and traffic, library) split by thin dividers, Settings pinned at the bottom.
// Counts show unread OCC messages and open safety reports.
const RAIL_GROUPS = ['flight', 'ground', 'library'];
// Follow the flight: when a new stage starts, show the page that matters for it.
// Off blocks: Flight page. Takeoff: Route (NavLog). Landing: the arrival part of the Flight page. On blocks: Flight page.
// Only on the change itself, so the pilot can still look at any page in between. Can be switched off in Settings.
const STAGE_PAGES = [['in', 'flight'], ['on', 'flight/arrival'], ['off', 'navlog'], ['out', 'flight']];
let seenStages = null;
function followFlight() {
  const f = S.flight, t = f.times || {};
  const now = new Set(STAGE_PAGES.filter(([k]) => t[k]).map(([k]) => f.id + k));
  const before = seenStages;
  seenStages = now;
  if (!before || f.closed || S.settings.followFlight === false) return;       // first load: no jump
  const fresh = STAGE_PAGES.find(([k]) => t[k] && !before.has(f.id + k));
  if (!fresh) return;
  const page = fresh[1];
  if ('#' + page === location.hash || document.querySelector('.modal')) return;
  const el = document.activeElement;
  if (el && /INPUT|TEXTAREA|SELECT/.test(el.tagName)) return;                 // never interrupt typing
  location.hash = page;
}

// A newer SimBrief plan than the loaded one: offer to load it (checked every 3 minutes while not flying).
let lastPlanOffered = '';
async function checkSimbrief() {
  const f = S.flight, user = S.settings.simbriefUser;
  if (!user || S.settings.simbriefWatch === false || (f.dep && !f.closed && f.times?.out)) return;
  try {
    const p = await api('/api/simbrief/latest?user=' + encodeURIComponent(user));
    if (!p?.id || p.id === f.ofpId || p.id === lastPlanOffered) return;
    if (!f.ofpId && f.dep && !f.closed && f.flightNo === p.flightNo && f.dep === p.dep && f.arr === p.arr) return;   // same plan, loaded before 2.0
    lastPlanOffered = p.id;
    toastAction(`${p.flightNo || 'Flight'} ${p.dep}-${p.arr} is ready in SimBrief.`, 'New SimBrief plan', 'Load it', loadLatestSimbrief);
  } catch { /* SimBrief or the PC offline: try again later */ }
}

// A toast with a button, kept until tapped or closed.
function toastAction(text, title, label, run) {
  document.querySelector('.toast.action')?.remove();
  const box = document.getElementById('toasts') || document.body;
  const el = h('div', { class: 'toast action' }, h('b', null, title), h('span', null, text),
    h('div', { class: 'toast-actions' },
      h('button', { class: 'btn small primary', onclick: e => { e.stopPropagation(); el.remove(); run(); } }, label),
      h('button', { class: 'btn small', onclick: e => { e.stopPropagation(); el.remove(); } }, 'Not now')));
  box.append(el);
}

// Touchdown: a chat message from the cabin about the landing pops up for a few seconds (tap to close).
let seenLanding = null, chatTimer = 0;
function landingChatPop() {
  const f = S.flight;
  const key = f.landing?.rate != null ? f.id + '|' + f.times.on + '|' + f.landing.rate : '';
  const before = seenLanding;
  seenLanding = key;
  if (before === null || !key || key === before || f.closed) return;     // first load or nothing new: no pop-up
  document.querySelector('.chat-pop')?.remove();
  const close = () => { clearTimeout(chatTimer); wrap.classList.add('out'); setTimeout(() => wrap.remove(), 300); };
  const bubble = chatBubble(f, { pop: true, onClose: close });
  if (!bubble) return;
  const wrap = h('div', { class: 'chat-pop' }, bubble);
  document.body.append(wrap);
  clearTimeout(chatTimer);
  chatTimer = setTimeout(close, 14000);
}

// Parked at the gate with the engines shut down: open "Sign and close" once, so finishing the flight is one step.
const parkedPrompted = new Set();
function promptWhenParked() {
  const f = S.flight;
  if (!f.parked || f.closed || parkedPrompted.has(f.id) || document.visibilityState !== 'visible' || document.querySelector('.modal')) return;
  parkedPrompted.add(f.id);
  signAndClose({ auto: true });   // closes by itself when the aircraft parks: no signature
}

// First start: the pilot enters their name once. It is the PIC (captain) on every sector after that.
let askingName = false;
async function askPilotName() {
  // asked once per installation; pilots who already had a name from an older version confirm it once
  if (askingName || S.settings.picConfirmed) return;
  askingName = true;
  const had = (S.settings.picName || '').trim();
  const name = h('input', { class: 'input', type: 'text', autocomplete: 'name', autocapitalize: 'words', placeholder: 'First and last name', maxlength: 60, value: had });
  const err = h('div', { class: 'warn-text', style: { minHeight: '1.2em' } });
  for (;;) {
    const ok = await modal({
      title: 'Welcome to NAVDECK EFB',
      body: h('div', { class: 'stack' },
        h('img', { src: 'img/logo.svg', alt: '', style: { width: '56px', height: '56px' } }),
        h('p', null, (had ? 'Please confirm your name. ' : 'Enter your name. ') + 'It is shown as PIC (captain) on every sector, on your journey logs and safety reports. You can change it later in Settings.'),
        h('label', { class: 'field' }, h('span', null, 'Your name'), name), err),
      buttons: [{ label: 'Save', value: true, primary: true }],
      onOpen: () => setTimeout(() => name.focus(), 50),
    });
    const v = name.value.trim().replace(/\s+/g, ' ');
    if (ok && v.length >= 2) { await setS(['picName'], v); await setS(['picConfirmed'], true); toast(`Welcome, ${v}. You are PIC on every sector.`, 'good'); break; }
    err.textContent = 'Please enter your name to continue.';
    if (S.settings.picConfirmed) break;   // entered on another device meanwhile
  }
  askingName = false;
}

// Sidebar: four groups (Fly, Log, Stats, Settings). Each is a boarding pass; the open group lists its pages under it.
// Counts show unread OCC messages (on Fly) and open safety reports (on Log).
function renderRail() {
  const profile = activeProfile();
  const unread = Object.values(S.flight.occ.messages || {}).filter(m => !m.ack).length;
  const openSafety = Object.values(S.safety?.reports || {}).filter(r => r.status !== 'closed').length;
  const badge = { ops: unread > 0 ? [unread, ''] : null, safety: openSafety > 0 ? [openSafety, 'warn'] : null };
  const railId = SUB_PAGES[currentId] || currentId;
  const here = RAIL.find(g => g.pages.includes(railId))?.id;
  const tabs = activeTabs().filter(t => t.on);
  const isOpen = item => item.id === here || item.id === railId;
  const pass = (item, i, count, href) => h('a', { href, class: 'pass' + (isOpen(item) ? ' active' : ''), title: item.label, 'aria-current': isOpen(item) ? 'page' : null },
    h('span', { class: 'pass-stub' }, h('span', { class: 'ico', html: `<svg viewBox="0 0 24 24"><path d="${item.icon}"/></svg>` })),
    h('span', { class: 'pass-body' },
      h('span', { class: 'pass-code' }, item.code || item.id.slice(0, 3).toUpperCase(), h('i', null, 'GATE ' + String(i + 1).padStart(2, '0'))),
      h('span', { class: 'lbl' }, item.label),
      h('span', { class: 'pass-bar', 'aria-hidden': 'true' })),
    count && h('span', { class: 'dot ' + count[1] }, count[0]));
  const groupBadge = { fly: badge.ops, log: badge.safety };
  // a group appears when at least one of its pages is on (Settings always is)
  const groups = RAIL.map(g => ({ g, on: g.pages.map(id => tabs.find(t => t.id === id)).filter(Boolean) })).filter(x => x.on.length);
  const groupEl = ({ g, on }, i) => {
    const open = g.id === here;
    const sub = open && h('nav', { class: 'rail-sub', 'aria-label': g.label + ' pages' }, on.map(t => h('a', { href: '#' + t.id, class: 'rail-sub-link' + (t.id === railId ? ' active' : ''), 'aria-current': t.id === railId ? 'page' : null },
      t.label, badge[t.id] && h('span', { class: 'rail-sub-count ' + badge[t.id][1] }, String(badge[t.id][0])))));
    return h('div', { class: 'rail-group' }, pass(g, i, groupBadge[g.id], '#' + g.id), sub || null);
  };
  const main = groups.filter(x => x.g.id !== 'settings'), foot = groups.filter(x => x.g.id === 'settings');
  // the landing debrief appears only at the end of a flight (until you go back to the start page), at the top of the main pages
  const debriefPass = debriefVisible(S.flight) ? [{ ...DEBRIEF_TAB, on: true }] : [];
  // the passenger IFE: a space of its own, opens full screen in place of the EFB (with a button back to Pilot)
  const ife = h('a', { href: 'ife.html?from=efb', class: 'pass ife-pass', title: 'Inflight entertainment: opens the passenger screen' },
    h('span', { class: 'pass-stub' }, h('span', { class: 'ico', html: `<svg viewBox="0 0 24 24"><path d="${IFE_ICON}"/></svg>` })),
    h('span', { class: 'pass-body' }, h('span', { class: 'pass-code' }, 'IFE', h('i', null, 'CABIN')), h('span', { class: 'lbl' }, 'Cabin IFE'), h('span', { class: 'pass-bar', 'aria-hidden': 'true' })));
  rail.replaceChildren(
    h('a', { class: 'brand', href: '#pilot', title: profile?.name || airlineOf(S.flight)?.name || 'NAVDECK EFB' },
      airlineLogoImg(S.flight, profile, S.settings, h),
      h('span', { class: 'brand-name' }, (profile?.icao || airlineOf(S.flight)?.icao) || 'NAVDECK')),
    h('div', { class: 'rail-passes' },
      debriefPass.map((t, i) => pass(t, i, null, '#' + t.id)),
      main.map((x, i) => groupEl(x, debriefPass.length + i))),
    h('div', { class: 'rail-ife' }, ife),
    h('div', { class: 'rail-foot' }, foot.map((x, i) => groupEl(x, debriefPass.length + main.length + i))));
}

// Open a page. "page/section" also scrolls to that section; old page names (Times, Landing, OCC...) still work.
function go(hash) {
  let [id, section] = String(hash || '').split('/');
  if (id === 'ife') { location.href = 'ife.html?from=efb'; return; }   // old links to the IFE page
  if (PAGE_ALIASES[id]) {
    const [page, sec] = PAGE_ALIASES[id].split('/');
    id = page; section = section || sec;
    history.replaceState(null, '', '#' + id + (section ? '/' + section : ''));
  }
  const tabs = activeTabs().filter(t => t.on);
  // a group (Fly, Log, Stats, Settings) opens the page you were on in it, or its first page
  const group = RAIL.find(g => g.id === id);
  if (group) {
    const keep = group.pages.includes(currentId) && tabs.some(t => t.id === currentId);
    id = keep ? currentId : (group.pages.find(p => tabs.some(t => t.id === p)) || id);
  }
  const allowed = x => (x === 'debrief' ? debriefVisible(S.flight) :tabs.some(t => t.id === x) || (SUB_PAGES[x] && tabs.some(t => t.id === SUB_PAGES[x])));
  if (!TABS[id] || !allowed(id)) id = tabs[0].id;
  if (id === currentId && current) { scrollToSection(section); renderRail(); return; }
  if (current?.unmount) current.unmount();
  currentId = id;
  current = TABS[id];
  view.replaceChildren();
  view.className = current.flush ? 'flush' : '';
  view.scrollTop = 0;
  if (current.mount) current.mount(view); else current.render(view);
  renderRail();
  if (section) requestAnimationFrame(() => scrollToSection(section, false));
}

export function scrollToSection(section, smooth = true) {
  const el = section && document.getElementById('sec-' + section);
  if (!el) { if (!section) view.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' }); return; }
  const top = el.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop - 64;
  view.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' });
}

function refresh(doc) {
  if (!current) return;
  if (current.deps && !current.deps.includes(doc)) return;
  const focused = document.activeElement;
  if (focused && view.contains(focused) && /^(INPUT|TEXTAREA|SELECT)$/.test(focused.tagName)) { dirty = true; return; }
  dirty = false;
  if (current.update) { current.update(doc); return; }
  const top = view.scrollTop;
  view.replaceChildren();
  current.render(view);
  view.scrollTop = top;
}
view.addEventListener('focusout', () => setTimeout(() => { if (dirty) refresh('flight'); }, 60));

// ---------------------------------------------------------------- theme and airline profile
export function activeProfile() {
  const list = S.settings.profiles || [];
  return list.find(p => p.id === S.flight.profile)
    || list.find(p => p.icao && airlineCode(S.flight) && p.icao.toUpperCase() === airlineCode(S.flight))
    || list.find(p => p.id === S.settings.activeProfile) || null;
}
function applyTheme() {
  const root = document.documentElement;
  let theme = S.settings.theme;
  if (theme === 'auto') { const hr = new Date().getHours(); theme = hr >= 7 && hr < 19 ? 'day' : 'night'; }
  root.dataset.theme = theme === 'day' ? 'day' : 'night';
  const p = activeProfile();
  if (p?.color) {
    root.dataset.profile = p.id;
    root.style.setProperty('--accent', p.color);
    const [r, g, b] = [1, 3, 5].map(i => parseInt(p.color.slice(i, i + 2), 16));
    root.style.setProperty('--accent-ink', (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#04121c' : '#ffffff');
    root.style.setProperty('--accent-dim', `rgba(${r}, ${g}, ${b}, .16)`);
  } else {
    delete root.dataset.profile;
    ['--accent', '--accent-ink', '--accent-dim'].forEach(v => root.style.removeProperty(v));
  }
}

// ---------------------------------------------------------------- top bar
const clockEl = h('div', { class: 'clock' });
const liveEl = h('div', { class: 'live' });
const simChip = h('span', { class: 'chip sim' });
const phaseChip = h('span', { class: 'chip plain stage' });
const bell = h('button', { class: 'icon-btn', 'aria-label': 'Notifications', onclick: showNotices, html: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 1112 0v5l2 2H4zM10 20a2 2 0 004 0"/></svg>' });
const identEl = h('div', { class: 'ident' });
const routeEl = h('div', { class: 'strip' });     // DEP --- plane --- ARR, with how far along the flight is
const nextEl = h('button', { class: 'next-step', type: 'button' });   // the next thing to do, on every page

function buildTopbar() {
  topbar.replaceChildren(h('div', { class: 'tb-flight' }, identEl, phaseChip), routeEl, nextEl, h('div', { class: 'spacer' }), liveEl, simChip, clockEl, bell,
    h('button', {
      class: 'icon-btn', 'aria-label': 'Day or night mode',
      onclick: () => setS(['theme'], document.documentElement.dataset.theme === 'day' ? 'night' : 'day'),
      html: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/></svg>',
    }));
}
function renderStrip() {
  const f = S.flight;
  const p = flightProgress(f);
  const arr = f.diversion?.to || f.arr;
  routeEl.hidden = !f.dep;
  routeEl.title = flightTitle(f) + (f.type ? '  ·  ' + f.type : '') + (f.reg ? '  ·  ' + f.reg : '');
  routeEl.replaceChildren(h('b', null, f.dep || '----'),
    h('span', { class: 'strip-line' }, h('span', { class: 'strip-fill', style: { width: (p * 100).toFixed(1) + '%' } }),
      h('span', { class: 'strip-plane', style: { left: (p * 100).toFixed(1) + '%' }, html: '<svg viewBox="0 0 24 24"><path d="M21 12l-7-2-4-7H8l2 7-5 1-2-2H2l1 3-1 3h1l2-2 5 1-2 7h2l4-7z"/></svg>' })),
    h('b', { class: f.diversion ? 'warn' : '' }, arr || '----'));
}
function renderTopbar() {
  const f = S.flight;
  identEl.textContent = f.callsign || f.flightNo || 'No flight';
  renderStrip();
  phaseChip.textContent = f.closed ? 'Closed' : f.diversion ? 'Diverting to ' + f.diversion.to : stageName(S.sim.stage);
  const next = f.closed ? null : nextStep(f);
  nextEl.hidden = !next;
  if (next) {
    nextEl.replaceChildren(h('small', null, 'Next'), h('b', null, next.title), h('span', { class: 'arrow' }, '›'));
    nextEl.title = next.detail;
    nextEl.onclick = () => (next.action ? next.action.run() : (location.hash = 'flight'));
  }
  renderLive();
}
function renderLive() {
  const s = S.sim;
  simChip.textContent = s.connected ? 'Simulator connected' : s.hostLost ? 'EFB host not reachable' : 'Waiting for simulator';
  simChip.className = 'chip sim ' + (s.connected ? 'c-good' : s.hostLost ? 'c-bad' : 'c-warn');
  const read = (label, value) => h('span', { class: 'readout' }, h('small', null, label), h('b', null, value));
  liveEl.replaceChildren(...(s.connected && s.hasPosition ? [
    read('ALT', fmtAlt(Math.round(s.altFt / 10) * 10)), read('GS', num(s.gsKt) + ' kt'), read('FOB', fmtW(s.fobKg)),
  ] : []));
}
function tickClock() {
  clockEl.replaceChildren(fmtT(now().toISOString(), true) + 'z', usingSimClock() && h('small', null, 'SIM'));
}
function showNotices() {
  bell.querySelector('.dot')?.remove();
  modal({
    title: 'Notifications',
    body: S.notices.length ? h('div', null, S.notices.map(n => h('div', { class: 'notice' },
      h('small', null, fmtT(n.time) + 'z'), h('div', null, h('b', null, n.title || ''), n.title ? '  ' : '', n.text))))
      : h('div', { class: 'empty' }, 'No notifications yet.'),
  });
}

// ---------------------------------------------------------------- automatic company (OCC) messages
const seenMessages = new Set();
let firstPass = true;
function fill(template, f) {
  const specials = (f.load?.specials || []).map(x => x.code);
  const count = {};
  specials.forEach(c => { count[c] = (count[c] || 0) + 1; });
  const map = {
    flightNo: f.flightNo || f.callsign, dep: f.dep, arr: f.arr, blockFuel: fmtW(f.fuel.planRamp),
    ctot: fmtT(f.times.ctot), tsat: fmtT(f.times.tsat), booked: f.load?.booked, seats: f.load?.seats,
    specials: Object.entries(count).map(([c, k]) => k + ' ' + c).join(', ') || 'none',
    edition: f.load?.edition, off: fmtT(f.times.off), on: fmtT(f.times.on), in: fmtT(f.times.in), to: f.diversion?.to,
  };
  return template.replace(/\{(\w+)\}/g, (_, k) => map[k] ?? '--');
}
// Flap settings start at the aircraft's usual setting as soon as the flight is loaded. Marked as automatic
// so they can be told apart; choosing one by hand clears the mark.
function autoFlaps() {
  const f = S.flight;
  if (f.closed || !f.dep) return;
  const set = {};
  if (!f.flaps?.takeoff) set.takeoff = defaultFlap(f.type, 'takeoff');
  if (!f.flaps?.landing) set.landing = defaultFlap(f.type, 'landing');
  if (!Object.keys(set).length) return;
  const next = { ...(f.flaps || {}) };
  for (const [phase, value] of Object.entries(set)) { next[phase] = value; next[phase + 'Auto'] = true; }
  setF(['flaps'], next);
  renderTopbar(); renderRail();   // the next-step chip must not keep saying "Takeoff flaps" after the write
}
function autoMessages() {
  const f = S.flight;
  if (!S.settings.autoMessages || f.closed || !f.dep) return;
  const have = f.occ.messages || {};
  const want = [];
  want.push(['release', OCC_TEMPLATES.release]);
  if (f.times.ctot || f.times.tsat) want.push(['slot-' + (f.times.ctot || '') + (f.times.tsat || ''), OCC_TEMPLATES.slot]);
  if (f.load) want.push(['pax', OCC_TEMPLATES.pax]);
  if (f.load?.final) want.push(['loadsheet-' + f.load.edition, OCC_TEMPLATES.loadsheet]);
  if (f.times.off) want.push(['airborne', OCC_TEMPLATES.airborne]);
  if (f.times.on) want.push(['landed', OCC_TEMPLATES.landed]);
  if (f.times.in) want.push(['blockin', OCC_TEMPLATES.blockin]);
  (f.goArounds || []).forEach((g, i) => want.push(['goaround-' + i, OCC_TEMPLATES.goaround.replace('{time}', fmtT(g.time))]));
  if (f.diversion) want.push(['diversion', OCC_TEMPLATES.diversion]);
  for (const [key, template] of want) {
    if (have[key]) continue;
    setF(['occ', 'messages', key], { id: key, time: nowIso(), from: 'OCC', text: fill(template, f), ack: null });
  }
}
function announceMessages() {
  for (const [key, m] of Object.entries(S.flight.occ.messages || {})) {
    if (seenMessages.has(key)) continue;
    seenMessages.add(key);
    if (!firstPass && !m.ack && m.from !== 'CREW') addNotice({ title: 'Company message', text: m.text, kind: 'info' });
  }
  firstPass = false;
}

// ---------------------------------------------------------------- reminders when flying without the simulator link
let lastReminderSlot = '';
function fuelCheckReminder() {
  const f = S.flight;
  if (!S.settings.fuelCheckOn || !f.times.off || f.times.on || f.closed) return;
  const last = f.lastFuelCheck || f.times.off;
  const due = Date.parse(last) + S.settings.fuelCheckMin * 60000;
  if (now() < due) return;
  const slot = f.id + '|' + last;
  if (slot === lastReminderSlot) return;
  lastReminderSlot = slot;
  addNotice({ title: 'Fuel check due', text: `Record the fuel on board (every ${S.settings.fuelCheckMin} minutes).`, kind: 'warn' });
}

// ---------------------------------------------------------------- start
async function start() {
  onError(msg => toast(msg, 'bad'));
  on('notify', n => {
    toast(n.text, n.kind || 'info', n.title);
    if (!bell.querySelector('.dot')) bell.append(h('span', { class: 'dot' }, '!'));
  });
  for (let attempt = 0; ; attempt++) {
    try { await Promise.all([loadState(), airlinesReady]); break; } catch (e) {
      document.getElementById('boot').textContent = 'Waiting for the NAVDECK EFB host…';
      await new Promise(r => setTimeout(r, 1500));
    }
  }
  document.getElementById('boot').classList.add('hidden');
  buildTopbar();
  applyTheme();
  announceMessages();
  connectEvents();

  on('doc', doc => {
    if (doc === 'settings' || doc === 'flight') { applyTheme(); renderRail(); renderTopbar(); }
    else if (doc === 'safety') { renderRail(); renderTopbar(); }
    if (doc === 'flight' && currentId === 'debrief' && !debriefVisible(S.flight)) location.hash = '#pilot';   // back to the start page, or a new flight: the debrief goes
    if (doc === 'flight') { followFlight(); promptWhenParked(); landingChatPop(); }
    if (doc === 'flight') { autoMessages(); announceMessages(); autoFlaps(); }
    if (doc === 'settings' && !activeTabs().some(t => t.on && t.id === (SUB_PAGES[currentId] || currentId))) { const id = currentId; currentId = ''; go(id); }
    refresh(doc);
  });
  on('sim', sim => { renderLive(); phaseChip.textContent = S.flight.closed ? 'Closed' : S.flight.diversion ? 'Diverting to ' + S.flight.diversion.to : stageName(sim.stage); if (current?.live) current.live(sim); });
  window.addEventListener('hashchange', () => go(location.hash.slice(1)));

  renderTopbar();
  landingChatPop();
  autoMessages();
  autoFlaps();
  go(location.hash.slice(1) || 'pilot');
  askPilotName();
  tickClock();
  setInterval(() => { tickClock(); if (current?.tick) current.tick(); }, 1000);
  setInterval(renderStrip, 15000);
  setInterval(checkSimbrief, 180000);
  setTimeout(checkSimbrief, 8000);
  setInterval(fuelCheckReminder, 20000);
}
start();
