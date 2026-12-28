// App shell: navigation, top bar, themes, airline profiles, notifications and automatic company messages.
import { S, on, loadState, connectEvents, h, api, fmtT, fmtDur, diffMs, now, usingSimClock, fmtW, fmtAlt, num, flightTitle, setF, setS, onError, addNotice, nowIso } from './core.js';
import { airlinesReady, airlineCode, airlineOf, airlineLogoImg, activeProfile } from './airlines.js';
import { nextStep } from './steps.js';
import { chatBubble } from './landing-chat.js';
import { loadLatestSimbrief } from './actions.js';
import { signAndClose } from './actions.js';
import { ALL_TABS, RAIL, IFE_ICON, OCC_TEMPLATES, PAGE_ALIASES, SUB_PAGES } from './data.js';
import { flightProgress } from './progress.js';
import { phaseLabel } from './phase.js';
import { toast, modal, msgScreen } from './widgets.js';
import { updateButton, watchUpdates } from './update.js';
import { offerRestore } from './backup.js';
import { defaultFlap } from './flaps.js';
import { preflight, departure, descent, arrival, phasePageFor } from './tabs/flight.js';
import deck from './tabs/deck.js';
import navlog, { navTimes } from './tabs/navlog.js';
import ops from './tabs/ops.js';
import pilot from './tabs/pilot.js';
import { docs } from './tabs/library.js';
import safety from './tabs/safety.js';
import live from './tabs/live.js';
import scores from './tabs/scores.js';
import report from './tabs/report.js';
import settings from './tabs/settings.js';
import debrief, { DEBRIEF_TAB, debriefVisible } from './tabs/debrief.js';
import dash from './tabs/dash.js';
import map from './tabs/map.js';
import simbrief from './tabs/simbrief.js';
import charts from './tabs/charts.js';
import weather from './tabs/weather.js';
import logbook from './tabs/logbook.js';
import { profileSvg, profileAt } from './strip-profile.js';
import { startTraffic, trafficCount } from './traffic.js';

const TABS = { dash, map, simbrief, charts, weather, logbook, deck, preflight, departure, navlog, descent, arrival, live, scores, ops, safety, docs, report, pilot, settings, debrief };
const view = document.getElementById('view');
const rail = document.getElementById('rail');        // the deck: logo, the four groups and the pages of the open group
const topbar = document.getElementById('topbar');    // the deck: simulator, clock, notifications, day or night, cabin IFE
const fstrip = document.getElementById('fstrip');    // the flight strip along the bottom: the flight, live values and the next step
let current = null, currentId = '', dirty = false;

// ---------------------------------------------------------------- navigation
export function activeTabs() {
  const saved = S.settings.tabs;
  const order = Array.isArray(saved) ? saved.filter(t => ALL_TABS.some(a => a.id === t.id)) : [];
  // pages added in an update go where they belong in the standard order (Pilot first), not at the end
  ALL_TABS.forEach((t, i) => { if (!order.some(x => x.id === t.id)) order.splice(Math.min(i, order.length), 0, { id: t.id, on: true }); });
  return order.map(t => ({ ...ALL_TABS.find(a => a.id === t.id), on: t.on !== false || t.id === 'settings' }));
}

// Follow the flight: when a new phase starts, open its page. Pushback and take-off: Departure. Top of climb: Cruise.
// Top of descent: Descent. Landing and on blocks: Arrival. Only on the change itself, so the pilot can still look at
// any page in between. Can be switched off in Settings.
const STAGE_PAGES = [['in', 'arrival'], ['on', 'arrival/landing'], ['tod', 'descent'], ['toc', 'navlog'], ['off', 'departure'], ['out', 'departure']];
const stageAt = (f, k) => (k === 'toc' || k === 'tod' ? (f.navlog || []).find(x => x.type === k)?.ata : f.times?.[k]);
let seenStages = null;
function followFlight() {
  const f = S.flight;
  const now = new Set(STAGE_PAGES.filter(([k]) => stageAt(f, k)).map(([k]) => f.id + k));
  const before = seenStages;
  seenStages = now;
  if (!before || f.closed || S.settings.followFlight === false) return;       // first load: no jump
  const fresh = STAGE_PAGES.find(([k]) => stageAt(f, k) && !before.has(f.id + k));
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
    // 3.1: no pop-up; the Dashboard and SimBrief pages show the offer
    S.newPlan = { id: p.id, text: `${p.flightNo || 'Flight'} ${p.dep}-${p.arr} is ready in SimBrief.` };
    if (current && (currentId === 'dash' || currentId === 'simbrief')) refresh('flight');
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
  return;   // 3.1: no pop-ups (the landing is in the debrief)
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
        h('img', { src: 'img/logo-256.png', alt: '', style: { width: '56px', height: '56px' } }),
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

// The deck along the top: the four groups (Fly, Log, Stats, Settings). The open group shows its pages beside it,
// so every page is one tap away. Counts show unread OCC messages (Fly, Ops) and open safety reports (Log, Safety).
function renderRail() {
  const profile = activeProfile();
  const unread = Object.values(S.flight.occ.messages || {}).filter(m => !m.ack).length;
  const openSafety = Object.values(S.safety?.reports || {}).filter(r => r.status !== 'closed').length;
  const badge = { ops: unread > 0 ? [unread, ''] : null, safety: openSafety > 0 ? [openSafety, 'warn'] : null };
  const groupBadge = { fc: badge.ops, asr: badge.safety };
  const railId = SUB_PAGES[currentId] || currentId;
  const here = RAIL.find(g => g.pages.includes(railId))?.id;
  const tabs = activeTabs().filter(t => t.on);
  // a page of the side bar appears when at least one of its pages is on (Settings always is)
  const groups = RAIL.map(g => ({ g, on: g.pages.map(id => tabs.find(t => t.id === id)).filter(Boolean) })).filter(x => x.on.length);
  const icon = d => h('span', { class: 'ico', html: `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>` });
  const live = trafficCount();
  const tab = (item, href, count, active) => h('a', { href, class: 'deck-tab' + (active ? ' active' : ''), title: item.label, 'aria-current': active ? 'page' : null },
    icon(item.icon), h('span', { class: 'lbl' }, item.label), count && h('span', { class: 'dot ' + count[1] }, count[0]),
    item.id === 'map' && live > 0 && !count && h('span', { class: 'live-n', title: live + ' NAVDECK pilots flying now' }, live + ' live'));
  const group = ({ g, on }) => {
    const open = g.id === here;
    return h('div', { class: 'deck-group' + (open ? ' open' : '') + (g.gap ? ' gap' : '') + (g.foot ? ' foot' : '') },
      tab(g, '#' + g.id, groupBadge[g.id], open),
      open && on.length > 1 && h('nav', { class: 'deck-pages', 'aria-label': g.label + ' pages' }, on.map(t => h('a', {
        href: '#' + t.id, class: 'page-tab' + (t.id === railId ? ' active' : ''), 'aria-current': t.id === railId ? 'page' : null, 'data-code': t.code, title: t.label,
      }, t.label, badge[t.id] && h('span', { class: 'page-count ' + badge[t.id][1] }, String(badge[t.id][0]))))));
  };
  // the landing debrief appears at the end of a flight (until you go back to the start page), under Flight deck
  const debriefTab = debriefVisible(S.flight) && h('div', { class: 'deck-group debrief' + (currentId === 'debrief' ? ' open' : '') }, tab(DEBRIEF_TAB, '#debrief', null, currentId === 'debrief'));
  const main = groups.filter(x => !x.g.foot), foot = groups.filter(x => x.g.foot);
  const at = main.findIndex(x => x.g.id === 'flightdeck') + 1;
  const list = main.map(group);
  if (debriefTab) list.splice(at > 0 ? at : list.length, 0, debriefTab);
  rail.replaceChildren(
    h('a', { class: 'brand', href: '#dash', title: profile?.name || airlineOf(S.flight)?.name || 'NAVDECK EFB' },
      airlineLogoImg(S.flight, profile, S.settings, h),
      h('span', { class: 'brand-name' }, profile?.name ? (profile.icao || 'NAVDECK') : ['NAVDECK ', h('em', null, 'EFB')])),
    h('div', { class: 'deck-tabs' }, list),
    h('div', { class: 'deck-tabs deck-foot' }, foot.map(group)));
}

// The arrow on the side bar's edge closes it (the page gets the whole width) and opens it again. Each screen remembers.
const RAIL_KEY = 'navdeck.railClosed';
function railToggle() {
  let closed = false;
  try { closed = localStorage.getItem(RAIL_KEY) === '1'; } catch { /* storage not available: start open */ }
  const btn = h('button', { class: 'rail-toggle', type: 'button' });
  const set = c => {
    closed = c;
    document.documentElement.classList.toggle('rail-closed', c);
    btn.setAttribute('aria-label', c ? 'Show the side bar' : 'Hide the side bar');
    btn.title = btn.getAttribute('aria-label');
    btn.setAttribute('aria-expanded', String(!c));
    btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${c ? 'M9 5l7 7-7 7' : 'M15 5l-7 7 7 7'}"/></svg>`;
    try { localStorage.setItem(RAIL_KEY, c ? '1' : '0'); } catch { /* not remembered */ }
    setTimeout(() => renderStrip(), 260);   // the flight strip gets wider or narrower
  };
  btn.onclick = () => set(!closed);
  set(closed);
  document.body.append(btn);
}

// Open a page. "page/section" also scrolls to that section; old page names (Times, Landing, OCC...) still work.
function go(hash) {
  let [id, section] = String(hash || '').split('/');
  if (id === 'ife') id = 'dash';   // the cabin IFE is switched off in this release
  if (id === 'flight') {   // the Flight page of 2.1.3 and older links: the page for the phase the flight is in
    id = phasePageFor(S.flight);
    history.replaceState(null, '', '#' + id + (section ? '/' + section : ''));
  }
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
    const first = group.id === 'fc' ? phasePageFor(S.flight) : null;   // Flight Centre: the page for the phase the flight is in
    id = keep ? currentId : (first && tabs.some(t => t.id === first) ? first : (group.pages.find(p => tabs.some(t => t.id === p)) || id));
  }
  const allowed = x => (x === 'debrief' ? debriefVisible(S.flight) :tabs.some(t => t.id === x) || (SUB_PAGES[x] && tabs.some(t => t.id === SUB_PAGES[x])));
  if (!TABS[id] || !allowed(id)) id = tabs.some(t => t.id === 'dash') ? 'dash' : tabs[0].id;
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

// How much of the top of the page is covered by the deck and a section bar stuck under it.
export function coveredTop() {
  const deck = document.getElementById('deck')?.offsetHeight || 0;
  const bar = view.querySelector('.secbar');
  return deck + (bar ? bar.offsetHeight : 0);
}
export function scrollToSection(section, smooth = true) {
  const el = section && document.getElementById('sec-' + section);
  if (!el) { if (!section) view.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' }); return; }
  // the page scrolls under the deck and the section bar: stop the section just below them
  const top = el.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop - coveredTop() - 12;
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
export { activeProfile };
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

// ---------------------------------------------------------------- deck status and the flight strip
const clockEl = h('div', { class: 'clock' });
const simChip = h('span', { class: 'chip sim' });
const bell = h('button', { class: 'icon-btn', 'aria-label': 'Notifications', title: 'Notifications', onclick: showNotices, html: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 1112 0v5l2 2H4zM10 20a2 2 0 004 0"/></svg>' });
const nextEl = h('button', { class: 'next-step', type: 'button' });   // the next thing to do, on every page
const PLANE = '<svg viewBox="0 0 24 24"><path d="M21 12l-7-2-4-7H8l2 7-5 1-2-2H2l1 3-1 3h1l2-2 5 1-2 7h2l4-7z"/></svg>';

function buildTopbar() {
  topbar.replaceChildren(updateButton(), simChip, clockEl,
    h('button', {
      class: 'icon-btn', 'aria-label': 'Day or night mode', title: 'Day or night mode',
      onclick: () => setS(['theme'], document.documentElement.dataset.theme === 'day' ? 'night' : 'day'),
      html: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/></svg>',
    }));
  // 3.1: the cabin IFE is switched off for this release (its button is gone; ife.html says so)
}

// The flight strip: who and where (flight, aircraft, route with how far along it is), the phase, the values that
// matter for it, and the next thing to do. Tapping the flight opens the Flight page.
function stripCells() {
  const f = S.flight, s = S.sim, t = f.times;
  // p is the priority: when the strip is too narrow, the cells with the highest number go first
  const cell = (label, value, p, cls = '') => h('div', { class: 'fs-cell ' + cls, 'data-p': p }, h('small', null, label), h('b', null, value ?? '--'));
  const z = iso => (iso ? fmtT(iso) + 'z' : '--');
  const live = s.connected && s.hasPosition;
  const rate = f.landing?.rate != null ? num(f.landing.rate) + ' fpm' : '--';
  if (f.closed) return [cell('Block', fmtDur(diffMs(t.out, t.in)), 1), cell('Landing', rate, 2), cell('Signed', z(f.closed.time), 3)];
  if (t.in) return [cell('On blocks', z(t.in), 1), cell('Block', fmtDur(diffMs(t.out, t.in)), 2), cell('Landing', rate, 3)];
  if (live && !s.onGround) {
    const times = navTimes(f), dest = times[times.length - 1];
    const vs = Math.round((s.vsFpm || 0) / 50) * 50;
    return [cell('ALT', fmtAlt(Math.round(s.altFt / 10) * 10), 1), cell('GS', num(s.gsKt) + ' kt', 2),
      cell('V/S', (vs > 0 ? '+' : vs < 0 ? '−' : '') + num(Math.abs(vs)), 4, vs > 0 ? 'up' : vs < 0 ? 'down' : ''),
      cell('ETA', z(dest?.est || dest?.plan || t.sta), 3), cell('FOB', fmtW(s.fobKg), 5)];
  }
  if (t.on) return [cell('Landed', z(t.on), 1), cell('Landing', rate, 2), live && cell('GS', num(s.gsKt) + ' kt', 3)];
  if (t.out) return [cell('Off blocks', z(t.out), 1), cell('CTOT', z(t.ctot), 3), cell('FOB', fmtW(live && s.fobKg > 0 ? s.fobKg : f.fuel.out), 2)];
  return [cell('STD', z(t.std), 1), cell('STA', z(t.sta), 2), cell('Block fuel', fmtW(f.fuel.planRamp), 3), cell('Cruise', f.cruiseFl || '--', 4)];
}
// Too narrow for everything: drop the least important cells until the strip fits.
function fitStrip() {
  const cells = [...fstrip.querySelectorAll('[data-p]')].sort((a, b) => b.dataset.p - a.dataset.p);
  for (const c of cells) { if (fstrip.scrollWidth <= fstrip.clientWidth + 1) break; c.hidden = true; }
}
function renderStrip() {
  const f = S.flight;
  if (!f.dep) {
    fstrip.replaceChildren(h('div', { class: 'fs-empty' }, h('b', null, 'No flight loaded'), h('span', null, 'Load your SimBrief plan and the flight is tracked from the gate to the gate.')), h('div', { class: 'spacer' }), nextEl);
    return;
  }
  const p = flightProgress(f);
  const arr = f.diversion?.to || f.arr;
  const live = S.sim.connected && S.sim.hasPosition && !f.closed;
  const z = iso => (iso ? fmtT(iso) + 'Z' : '--');
  const t = f.times, est = navTimes(f).slice(-1)[0];
  fstrip.replaceChildren(
    h('a', { class: 'fs-id' + (live ? ' live' : ''), href: '#flight', title: 'Open Flight Centre' },
      h('b', null, f.callsign || f.flightNo || 'Flight'), h('small', null, [f.type, f.reg].filter(Boolean).join(', ') || 'Aircraft not set')),
    h('a', { class: 'fs-route', href: '#map', title: flightTitle(f) + ': open the live map', 'data-p': 6 },
      h('span', { class: 'fs-end' }, h('b', null, f.dep), h('small', null, z(t.out || t.std))),
      h('span', { class: 'fs-prof', html: profileSvg(f, S.sim, p) }, h('span', { class: 'fs-plane', style: { left: (p * 100).toFixed(1) + '%', bottom: `calc(${(Math.max(0, Math.min(1, profileAt(f, p))) * 80).toFixed(1)}% - 7px)` }, html: PLANE })),
      h('span', { class: 'fs-end' }, h('b', { class: f.diversion ? 'warn' : '' }, arr || '----'), h('small', null, z(t.in || est?.est || t.sta)))),
    h('div', { class: 'fs-cell fs-phase' + (live ? ' live' : '') + (f.closed ? ' closed' : '') }, h('small', null, live ? 'Live' : 'Phase'), h('b', null, phaseLabel(f))),
    stripCells(),
    h('div', { class: 'spacer' }),
    nextEl);
  fitStrip();
}
function renderTopbar() {
  const f = S.flight;
  const next = f.closed ? null : nextStep(f);
  nextEl.hidden = !next;
  if (next) {
    nextEl.replaceChildren(h('small', null, 'Next'), h('b', null, next.title), h('span', { class: 'arrow', 'aria-hidden': 'true' }, '›'));
    nextEl.title = next.detail;
    nextEl.onclick = () => (next.action ? next.action.run() : (location.hash = 'flight'));
  }
  renderStrip();
  renderLive();
}
function renderLive() {
  const s = S.sim;
  simChip.textContent = s.connected ? 'Simulator connected' : s.hostLost ? 'EFB host not reachable' : 'Waiting for simulator';
  simChip.title = simChip.textContent;
  simChip.className = 'chip sim ' + (s.connected ? 'c-good' : s.hostLost ? 'c-bad' : 'c-warn');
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
  railToggle();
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
  // while the EFB is in the background (another window in front, the iPad screen off) nothing is redrawn: it costs the sim nothing
  let lastStrip = 0;
  on('sim', sim => { if (document.hidden) return; renderLive(); if (Date.now() - lastStrip > 2000) { lastStrip = Date.now(); renderStrip(); } if (current?.live) current.live(sim); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { renderStrip(); if (current?.live) current.live(S.sim); } });
  window.addEventListener('hashchange', () => go(location.hash.slice(1)));

  renderTopbar();
  landingChatPop();
  autoMessages();
  autoFlaps();
  go(location.hash.slice(1) || 'dash');
  startTraffic(() => { renderRail(); if (current?.traffic) current.traffic(); });
  offerRestore().finally(askPilotName);   // a fresh install with a backup: restore first (it brings the name back too)
  watchUpdates();
  tickClock();
  setInterval(() => { if (document.hidden) return; tickClock(); if (current?.tick) current.tick(); }, 1000);
  setInterval(renderStrip, 15000);
  window.addEventListener('resize', () => renderStrip());
  setInterval(checkSimbrief, 180000);
  setTimeout(checkSimbrief, 8000);
  setInterval(fuelCheckReminder, 20000);
}
start();
