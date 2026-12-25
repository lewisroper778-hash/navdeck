// Backup and restore (Settings > Backup). A backup is one file with every closed flight (so the logbook and the
// hours), the safety reports, the settings and airline profiles, and the documents library. NAVDECK also makes one
// by itself after every closed flight, in Documents\NAVDECK EFB Backups (kept in OneDrive on most PCs), so after a
// Windows reset or on a new PC nothing is lost. On a fresh install with an empty logbook it offers to restore.
import { S, h, api, num, setS } from './core.js';
import { toast, modal } from './widgets.js';

const when = iso => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never');
const what = b => `${num(b.flights ?? 0)} flight${b.flights === 1 ? '' : 's'}, ${num(b.hours ?? 0, 1)} h${b.pilot ? ' · ' + b.pilot : ''}`;

export async function downloadBackup(btn) {
  if (btn) { btn.disabled = true; btn.textContent = 'Making the backup…'; }
  try {
    const res = await fetch('/api/backup');
    if (!res.ok) throw new Error('The backup could not be made.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `NAVDECK EFB backup ${new Date().toISOString().slice(0, 10)}.zip` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    const n = +res.headers.get('X-Navdeck-Flights') || S.history.length;
    toast(`${num(n)} flights saved in your Downloads folder. Keep a copy somewhere safe, like OneDrive, Google Drive or a USB stick.`, 'good', 'Backup saved');
  } catch (e) { toast(e.message, 'bad', 'Backup'); }
  finally { if (btn) { btn.disabled = false; btn.textContent = 'Download backup'; } }
}

// Asks what to restore, then restores. source: { file } for a backup in the backups folder, or { blob } for a chosen file.
export async function restore(source, info) {
  const all = h('input', { type: 'checkbox', checked: true });
  const ok = await modal({
    title: 'Restore a backup',
    body: h('div', null,
      h('p', null, info ? `From ${when(info.created)}: ${what(info)}.` : 'From the file you chose.'),
      h('p', { class: 'muted' }, 'Flights and safety reports are added to your logbook. Flights you already have are skipped, so nothing is counted twice.'),
      h('label', { class: 'row', style: { gap: '10px', alignItems: 'center', marginTop: '10px' } }, all, h('span', null, 'Also restore my settings, airline profiles and documents (these replace the current settings)'))),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Restore', value: true, primary: true }],
  });
  if (!ok) return null;
  const q = `everything=${all.checked ? 1 : 0}` + (source.file ? '&file=' + encodeURIComponent(source.file) : '');
  try {
    const res = await fetch('/api/backup/restore?' + q, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: source.blob || null });
    const r = await res.json().catch(() => ({}));
    if (!res.ok || r.error) throw new Error(r.error || 'The backup could not be restored.');
    const parts = [`${num(r.added)} flight${r.added === 1 ? '' : 's'} added (${num(r.hours, 1)} h)`];
    if (r.skipped) parts.push(`${num(r.skipped)} already in your logbook`);
    if (r.reports) parts.push(`${num(r.reports)} safety report${r.reports === 1 ? '' : 's'}`);
    if (r.settings) parts.push('settings and airline profiles restored');
    if (r.docs) parts.push(`${num(r.docs)} document${r.docs === 1 ? '' : 's'}`);
    toast(parts.join(' · ') + '.', 'good', 'Backup restored');
    return r;
  } catch (e) { toast(e.message, 'bad', 'Restore'); return null; }
}

export function chooseFile() {
  const input = h('input', { type: 'file', accept: '.zip,application/zip', style: { display: 'none' } });
  input.onchange = () => { const f = input.files?.[0]; input.remove(); if (f) restore({ blob: f }); };
  document.body.append(input);
  input.click();
}

// The list of automatic backups, for Settings.
export function backupList() {
  const box = h('div', { class: 'bk-list' }, h('p', { class: 'muted' }, 'Looking for backups…'));
  // loaded when the Backup section is shown (Settings builds every section up front)
  const load = () => api('/api/backup/list').then(d => {
    const list = d.backups || [];
    box.replaceChildren(
      h('p', { class: 'muted' }, 'Folder: ', h('span', { class: 'mono' }, d.folder || 'Documents\\NAVDECK EFB Backups')),
      list.length
        ? h('ul', { class: 'bk-items' }, list.slice(0, 10).map(b => h('li', null,
            h('div', null, h('b', null, when(b.created)), h('small', null, what(b))),
            h('button', { class: 'btn small', onclick: () => restore({ file: b.file }, b) }, 'Restore'))))
        : h('p', { class: 'muted' }, 'No backups yet. One is made each time you close a flight.'));
  }).catch(() => box.replaceChildren(h('p', { class: 'muted' }, 'Backups are made by the NAVDECK app on your PC.')));
  let tries = 0;
  const wait = () => { if (box.isConnected) load(); else if (++tries < 600) setTimeout(wait, 400); };
  setTimeout(wait, 0);
  return box;
}

export async function backupNow(btn) {
  btn.disabled = true; btn.textContent = 'Backing up…';
  try { const m = await api('/api/backup/now', { method: 'POST', body: {} }); toast(`${what(m)} backed up to your Documents folder.`, 'good', 'Backup made'); }
  catch (e) { toast(e.message, 'bad', 'Backup'); }
  finally { btn.disabled = false; btn.textContent = 'Back up now'; }
}

// A fresh install (empty logbook) that finds backups: offer to restore the newest, once per start.
let offered = false;
export async function offerRestore() {
  if (offered || S.history.length || S.settings.restoreDeclined) return;
  offered = true;
  let d;
  try { d = await api('/api/backup/list'); } catch { return; }
  const b = (d.backups || []).find(x => x.flights > 0);
  if (!b) return;
  const go = await modal({
    title: 'Welcome back',
    body: h('div', null,
      h('p', null, `Your logbook is empty, but NAVDECK found a backup from ${when(b.created)}: `, h('b', null, what(b)), '.'),
      h('p', { class: 'muted' }, 'Restore it to get your flights and hours back. You can also do this later in Settings > Backup.')),
    buttons: [{ label: 'Not now', value: false }, { label: 'Restore my logbook', value: true, primary: true }],
  });
  if (go) await restore({ file: b.file }, b);
  else setS(['restoreDeclined'], true);
}
