/**
 * NAVDECK EFB: saves journey logs and safety reports (PDF) to your Google Drive.
 *
 * 1. Paste the links of your two Drive folders below (open the folder in Google Drive and copy the address bar).
 * 2. Deploy > New deployment > Web app, "Execute as: Me", "Who has access: Anyone".
 * 3. Put the web app link (…/exec) in the GitHub secret EFB_GDRIVE_URL.
 *    Keep that link private, like a Discord webhook: anyone with it could add files to the folders.
 *
 * Journey logs:    <flight reports folder> / <pilot> / <year> / 2026-11-30 BAW428 EGLL-EHAM.pdf
 * Safety reports:  <safety reports folder> / <year> / SR-2026-0001 Bird strike BAW428 EGLL-EHAM.pdf
 * A file saved again with the same name replaces the older copy.
 *
 * Leaderboard (NAVDECK V2): each closed flight's summary is added to the Google Sheet "NAVDECK Leaderboard"
 * (made by this script in the flight reports folder the first time). ?board=1 returns the leaderboard.
 * AI debrief (NAVDECK V2.2): the EFB sends the numbers of a closed flight here and the script asks Groq for a training
 * captain's debrief, so pilots need no key of their own. Make a free key at https://console.groq.com/keys, then in this
 * script: Project Settings (gear) > Script properties > Add script property: GROQ_API_KEY = your key.
 * Optional: GROQ_MODEL (default openai/gpt-oss-120b), AI_DAILY_LIMIT (all pilots, default 300 a day) and
 * AI_PILOT_LIMIT (each pilot, default 20 a day). The key stays in this script; it is never in the app or on GitHub.
 * After pasting a new version: Deploy > Manage deployments > edit (pencil) > Version: New version > Deploy,
 * so the web app link stays the same. Google asks once more for access, now including Sheets.
 */
const FLIGHT_REPORTS_FOLDER = 'PASTE THE LINK OF YOUR FLIGHT REPORTS FOLDER HERE';
const SAFETY_REPORTS_FOLDER = 'PASTE THE LINK OF YOUR SAFETY REPORTS FOLDER HERE';
const MAX_BYTES = 20 * 1024 * 1024;

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.app === 'NAVDECK EFB' && body.kind === 'stats') return saveStats(body.row, lock);
    if (body.app === 'NAVDECK EFB' && body.kind === 'ai') return aiDebrief(body, lock);
    if (body.app !== 'NAVDECK EFB' || !body.pdf) return answer({ ok: false, error: 'not allowed' });
    const bytes = Utilities.base64Decode(body.pdf);
    if (bytes.length > MAX_BYTES || String.fromCharCode.apply(null, bytes.slice(0, 5)) !== '%PDF-') return answer({ ok: false, error: 'not allowed' });

    const parts = String(body.path || '').split('/').map(clean).filter(String);
    let name = parts.pop() || 'Journey log.pdf';
    if (!/\.pdf$/i.test(name)) name += '.pdf';

    lock.waitLock(30000);            // two pilots closing at once must not create the same folder twice
    const safety = body.folder === 'safety';
    let folder = baseFolder(safety ? SAFETY_REPORTS_FOLDER : FLIGHT_REPORTS_FOLDER, safety ? 'NAVDECK Safety reports' : 'NAVDECK Flight reports');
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

// Lets the NAVDECK build check the link works. ?board=1 returns the community leaderboard.
function doGet(e) {
  if (e && e.parameter && e.parameter.board) return answer(leaderboard());
  return answer({ ok: true, service: 'NAVDECK journey logs', leaderboard: true });
}

// ---------------------------------------------------------------- AI debrief
const AI_PROMPT = 'You are an experienced airline training captain debriefing a pilot after a flight in a flight simulator. ' +
  'The user message holds the recorded facts of the flight. Judge it like a training captain: the landing (a touchdown of 60 to 240 fpm ' +
  'is good, over 600 fpm is a hard landing), the approach, fuel management, punctuality and passenger comfort. Be honest but encouraging, ' +
  'and only use the facts given. Answer with JSON only, in this shape: {"score": <whole number 1 to 10>, "verdict": "<three to six words>", ' +
  '"summary": "<two or three sentences>", "good": ["<short point>"], "improve": ["<short point>"]}';

function aiDebrief(body, lock) {
  const props = PropertiesService.getScriptProperties();
  const key = String(props.getProperty('GROQ_API_KEY') || '').trim();
  const model = String(props.getProperty('GROQ_MODEL') || 'openai/gpt-oss-120b').trim();
  if (body.check) return answer({ ok: !!key, model: model, error: key ? undefined : 'The NAVDECK AI has no key yet (GROQ_API_KEY in Script properties).' });
  if (!key) return answer({ ok: false, error: 'The NAVDECK AI has no key yet.' });
  const facts = String(body.facts || '').slice(0, 12000);
  const prompt = String(body.prompt || '').length > 100 ? String(body.prompt).slice(0, 6000) : AI_PROMPT;
  if (!facts) return answer({ ok: false, error: 'not allowed' });

  // Daily limits, so one pilot (or someone who found the link) cannot use up the free allowance for everyone.
  const day = Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd');
  const pilot = clean(String(body.pilot || 'unknown')).slice(0, 64) || 'unknown';
  lock.waitLock(10000);
  const all = 'ai|' + day, mine = 'ai|' + day + '|' + pilot;
  const usedAll = +props.getProperty(all) || 0, usedMine = +props.getProperty(mine) || 0;
  if (usedAll >= (+props.getProperty('AI_DAILY_LIMIT') || 300) || usedMine >= (+props.getProperty('AI_PILOT_LIMIT') || 20)) {
    lock.releaseLock();
    return answer({ ok: false, error: 'Today\'s AI debriefs have all been used. Try again tomorrow.' });
  }
  props.setProperty(all, String(usedAll + 1));
  props.setProperty(mine, String(usedMine + 1));
  // yesterday's counters are no longer needed
  Object.keys(props.getProperties()).forEach(k => { if (/^ai\|\d{4}-/.test(k) && k.slice(3, 13) !== day) props.deleteProperty(k); });
  lock.releaseLock();

  const ask = m => UrlFetchApp.fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + key },
    payload: JSON.stringify({ model: m, temperature: 0.4, reasoning_effort: 'medium', max_completion_tokens: 3000,
      messages: [{ role: 'system', content: prompt }, { role: 'user', content: facts }] }),
  });
  let used = model, res = ask(model);
  if (res.getResponseCode() === 429) { used = 'openai/gpt-oss-20b'; res = ask(used); }   // first model's allowance used: the second one
  if (res.getResponseCode() !== 200) return answer({ ok: false, error: res.getResponseCode() === 429 ? 'The NAVDECK AI is busy. Try again in a few minutes.' : 'The AI service answered ' + res.getResponseCode() + '.' });
  const out = JSON.parse(res.getContentText());
  return answer({ ok: true, model: out.model || used, text: (out.choices && out.choices[0] && out.choices[0].message && out.choices[0].message.content) || '' });
}

// ---------------------------------------------------------------- leaderboard
const BOARD_COLUMNS = ['id', 'pilot', 'date', 'flightNo', 'dep', 'arr', 'type', 'blockMin', 'airMin', 'rate', 'distanceNm', 'fuelDiffKg', 'goArounds', 'diverted', 'received',
  'paxStars', 'profit', 'currency', 'arrDelayMin', 'approachScore'];    // added in V2.0: kept after 'received' so older sheets still line up

function boardSheet() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('BOARD_ID');
  if (id) {
    try {
      const sh = SpreadsheetApp.openById(id).getSheets()[0];
      if (sh.getLastColumn() < BOARD_COLUMNS.length) sh.getRange(1, 1, 1, BOARD_COLUMNS.length).setValues([BOARD_COLUMNS]);   // new columns
      return sh;
    } catch (ignored) { /* deleted: make a new one */ }
  }
  const ss = SpreadsheetApp.create('NAVDECK Leaderboard');
  try { DriveApp.getFileById(ss.getId()).moveTo(baseFolder(FLIGHT_REPORTS_FOLDER, 'NAVDECK Flight reports')); } catch (ignored) { /* stays in My Drive */ }
  const sh = ss.getSheets()[0];
  sh.setName('Flights');
  sh.appendRow(BOARD_COLUMNS);
  sh.setFrozenRows(1);
  props.setProperty('BOARD_ID', ss.getId());
  return sh;
}

function saveStats(row, lock) {
  if (!row || !row.id || !row.pilot) return answer({ ok: false, error: 'not allowed' });
  lock.waitLock(30000);
  const sh = boardSheet();
  const id = String(row.id).slice(0, 60);
  if (sh.getLastRow() > 1 && sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext()) return answer({ ok: true, duplicate: true });
  sh.appendRow(BOARD_COLUMNS.map(c => c === 'received' ? new Date().toISOString() : c === 'id' ? id
    : typeof row[c] === 'number' || typeof row[c] === 'boolean' ? row[c] : String(row[c] == null ? '' : row[c]).replace(/[\r\n\t]+/g, ' ').slice(0, 60)));
  CacheService.getScriptCache().remove('board');
  return answer({ ok: true });
}

function leaderboard() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('board');
  if (hit) return JSON.parse(hit);
  const sh = boardSheet();
  const rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, Math.min(BOARD_COLUMNS.length, sh.getLastColumn())).getValues() : [];
  const flights = rows.map(r => Object.fromEntries(BOARD_COLUMNS.map((c, i) => [c, r[i]]))).filter(f => f.pilot);
  const weekAgo = Date.now() - 7 * 86400000;
  const num = v => (v === '' || v == null || isNaN(Number(v)) ? null : Number(v));
  function totals(list) {
    const by = {};
    for (const f of list) {
      const p = (by[f.pilot] = by[f.pilot] || { pilot: f.pilot, sectors: 0, minutes: 0, rates: [], best: null, butter: 0, nm: 0, stars: [], profit: 0, profitCur: '', timed: 0, onTime: 0, appr: [] });
      p.sectors++; p.minutes += num(f.blockMin) || 0; p.nm += num(f.distanceNm) || 0;
      if (num(f.paxStars) != null) p.stars.push(num(f.paxStars));
      if (num(f.profit) != null) { p.profit += num(f.profit); p.profitCur = p.profitCur || String(f.currency || ''); }
      if (num(f.arrDelayMin) != null) { p.timed++; if (num(f.arrDelayMin) <= 15) p.onTime++; }
      if (num(f.approachScore) != null) p.appr.push(num(f.approachScore));
      const r = num(f.rate);
      if (r != null) { p.rates.push(r); if (r < 120) p.butter++; if (!p.best || r < p.best.rate) p.best = { rate: r, flightNo: f.flightNo, arr: f.arr }; }
    }
    return Object.values(by).map(p => ({ pilot: p.pilot, sectors: p.sectors, hours: Math.round(p.minutes / 6) / 10, avgRate: p.rates.length ? Math.round(p.rates.reduce((a, b) => a + b, 0) / p.rates.length) : null,
      best: p.best, butter: p.butter, distanceNm: Math.round(p.nm),
      paxStars: p.stars.length ? Math.round(p.stars.reduce((a, b) => a + b, 0) / p.stars.length * 10) / 10 : null,
      profit: Math.round(p.profit), currency: p.profitCur || 'EUR',
      otp: p.timed ? Math.round(p.onTime / p.timed * 100) : null,
      approach: p.appr.length ? Math.round(p.appr.reduce((a, b) => a + b, 0) / p.appr.length) : null })).sort((a, b) => b.hours - a.hours);
  }
  const when = v => (v instanceof Date ? v.getTime() : Date.parse(v));    // Sheets turns ISO dates into dates
  const week = flights.filter(f => when(f.date) >= weekAgo);
  const smooth = week.filter(f => num(f.rate) != null).sort((a, b) => num(a.rate) - num(b.rate))[0] || null;
  const result = {
    ok: true, updated: new Date().toISOString(), flights: flights.length,
    allTime: totals(flights).slice(0, 50),
    week: totals(week).slice(0, 50),
    weekFlights: week.length,
    smoothest: smooth ? { pilot: smooth.pilot, rate: num(smooth.rate), flightNo: smooth.flightNo, dep: smooth.dep, arr: smooth.arr, type: smooth.type } : null,
  };
  cache.put('board', JSON.stringify(result), 300);
  return result;
}

// The folder from its link or id; if it was not filled in, a folder of that name in My Drive.
function baseFolder(link, fallbackName) {
  const id = (String(link).match(/folders\/([\w-]{10,})/) || String(link).match(/^([\w-]{20,})$/) || [])[1];
  if (id) return DriveApp.getFolderById(id);
  return folderIn(DriveApp.getRootFolder(), fallbackName);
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
