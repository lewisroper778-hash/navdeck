/**
 * NAVDECK EFB: saves journey log PDFs to your Google Drive.
 *
 * Paste this into a new project at https://script.google.com, then Deploy > New deployment > Web app,
 * "Execute as: Me" and "Who has access: Anyone". Put the web app link (…/exec) in the GitHub secret EFB_GDRIVE_URL.
 * Keep that link private, like a Discord webhook: anyone with it could add files to the folder.
 *
 * Files are saved as:  NAVDECK Journey logs / <pilot> / <year> / 2026-11-30 BAW428 EGLL-EHAM.pdf
 * A journey log saved again (same name) replaces the older copy.
 */
const ROOT_FOLDER = 'NAVDECK Journey logs';
const MAX_BYTES = 20 * 1024 * 1024;

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.app !== 'NAVDECK EFB' || !body.pdf) return answer({ ok: false, error: 'not allowed' });
    const bytes = Utilities.base64Decode(body.pdf);
    if (bytes.length > MAX_BYTES || String.fromCharCode.apply(null, bytes.slice(0, 5)) !== '%PDF-') return answer({ ok: false, error: 'not allowed' });

    const parts = String(body.path || '').split('/').map(clean).filter(String);
    let name = parts.pop() || 'Journey log.pdf';
    if (!/\.pdf$/i.test(name)) name += '.pdf';

    lock.waitLock(30000);            // two pilots closing at once must not create the same folder twice
    let folder = folderIn(DriveApp.getRootFolder(), ROOT_FOLDER);
    for (const p of parts.slice(0, 3)) folder = folderIn(folder, p);
    const old = folder.getFilesByName(name);
    while (old.hasNext()) old.next().setTrashed(true);
    const file = folder.createFile(Utilities.newBlob(bytes, 'application/pdf', name));
    if (body.description) file.setDescription(String(body.description).slice(0, 500));
    return answer({ ok: true, url: file.getUrl() });
  } catch (err) {
    return answer({ ok: false, error: String(err).slice(0, 200) });
  } finally {
    try { lock.releaseLock(); } catch (ignored) { /* not held */ }
  }
}

// Lets the NAVDECK build check the link works (no data is returned).
function doGet() {
  return answer({ ok: true, service: 'NAVDECK journey logs' });
}

function folderIn(parent, name) {
  const found = parent.getFoldersByName(name);
  return found.hasNext() ? found.next() : parent.createFolder(name);
}

function clean(s) {
  return String(s).replace(/[\\/:*?"<>|#%]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function answer(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
