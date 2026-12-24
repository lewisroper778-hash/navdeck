// App updates. The Windows app checks the NAVDECK GitHub releases; when a newer version is out, every screen shows
// an Update button on the top bar and a notification. Update now installs it straight away (NAVDECK closes and
// opens again by itself). If nobody has updated a day after the release, it installs by itself when no flight is in
// progress, after a one-minute warning. Updates are never installed between pushback and on blocks.
import { S, h, api, on, fmtT } from './core.js';
import { toast, modal } from './widgets.js';

const upd = () => S.info?.update || {};
const when = iso => { const d = new Date(iso); return d.toLocaleDateString('en-GB', { weekday: 'short' }) + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); };

export async function installNow() {
  try { await api('/api/update/install', { method: 'POST', body: {} }); toast('Downloading the update. NAVDECK closes and opens again by itself.', 'good', 'Updating'); }
  catch (e) { toast(e.message, 'bad', 'Update'); }
}

// What's new: the release notes as simple lines (headings and bullets).
function notesView(text) {
  const lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
  if (!lines.length) return h('p', { class: 'muted' }, 'No notes were published with this update.');
  return h('div', { class: 'upd-notes' }, lines.map(l => /^#+\s/.test(l) ? h('b', null, l.replace(/^#+\s*/, ''))
    : /^[-*]\s/.test(l) ? h('li', null, l.replace(/^[-*]\s*/, '').replace(/\*\*/g, '')) : h('p', null, l.replace(/\*\*/g, ''))));
}

export function showUpdate() {
  const u = upd(), a = u.available;
  if (!a) return;
  const busy = u.status === 'downloading' || u.status === 'installing';
  modal({
    title: 'Update available',
    wide: true,
    body: h('div', { class: 'upd' },
      h('div', { class: 'upd-head' }, h('b', null, a.title || 'NAVDECK EFB ' + a.version),
        h('small', null, `You have ${u.version}${u.build ? ' (build ' + u.build + ')' : ''}. New: ${a.version} (build ${a.build}).`)),
      notesView(a.notes),
      u.status === 'error' || busy ? null : h('p', null, h('b', null, 'Later'), ' keeps the Update button on the top bar, so you can update when it suits you.'),
      h('p', { class: 'muted' }, u.status === 'error' ? u.error
        : busy ? (u.status === 'installing' ? 'Installing. NAVDECK closes and opens again by itself.' : `Downloading… ${u.progress || 0}%`)
        : u.status === 'countdown' ? `Installing by itself at ${fmtT(u.installAt)}z.`
        : `If you don't update, it installs by itself after ${when(a.autoInstall)} when you are not flying. Updates are never installed during a flight.`)),
    buttons: busy ? [{ label: 'Close', value: null }] : [{ label: 'Later', value: null }, { label: 'Update now', value: 'go', primary: true }],
  }).then(v => { if (v === 'go') installNow(); });
}

// The update window opens by itself when a new version is first seen on this screen (normally right after NAVDECK
// opens), with Update now and Later. Never during a flight: then it waits until the flight is on blocks.
const shown = new Set();
const inFlight = () => { const f = S.flight || {}, t = f.times || {}; return !!t.out && !t.in && !f.closed; };
let waiting = null;
function popUp() {
  const a = upd().available;
  if (!a || shown.has(a.tag) || ['downloading', 'installing'].includes(upd().status)) return;
  if (inFlight() || document.querySelector('.modal')) {   // in flight, or another window is open: look again shortly
    clearTimeout(waiting); waiting = setTimeout(popUp, 20000); return;
  }
  shown.add(a.tag);
  showUpdate();
}
export function watchUpdates() {
  on('update', () => setTimeout(popUp, 800));
  on('doc', doc => { if (doc === 'flight' && waiting) popUp(); });
  setTimeout(popUp, 1500);
}

// The top bar button: hidden when up to date.
export function updateButton() {
  const btn = h('button', { class: 'upd-btn', hidden: true, onclick: showUpdate });
  const draw = () => {
    const u = upd();
    btn.hidden = !u.available;
    if (!u.available) return;
    btn.className = 'upd-btn' + (u.status === 'countdown' || u.status === 'error' ? ' urgent' : '');
    btn.textContent = u.status === 'downloading' ? `Updating ${u.progress || 0}%` : u.status === 'installing' ? 'Installing…'
      : u.status === 'countdown' ? 'Updating in 1 min' : 'Update ' + u.available.version;
    btn.title = 'NAVDECK EFB ' + u.available.version + ' is ready to install';
  };
  on('update', draw);
  draw();
  return btn;
}
