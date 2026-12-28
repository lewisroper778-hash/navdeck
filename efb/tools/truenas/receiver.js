// NAVDECK receiver: saves NAVDECK EFB journey logs and safety reports on your TrueNAS.
//
// Every NAVDECK EFB sends each signed journey log (and each closed safety report) here as a PDF, with the secret
// key. The receiver checks the key, checks it really is a PDF, and saves it:
//   /data/Journey logs/<pilot>/<year>/2026-12-26 BAW428 EGLL-EHAM.pdf
//   /data/Safety reports/<year>/SR-2026-0001 Bird strike BAW428 EGKK-EGLL.pdf
// It can only add files: nothing can be read, listed, changed or deleted through it.
//
// Live map (NAVDECK EFB 3.1): /live keeps the latest position of each pilot flying, in memory only. Apps POST their
// own position every 15 seconds and GET everyone's. A pilot is forgotten 2 minutes after their last report.
//
// Settings (environment): NAVDECK_KEY (required, at least 24 characters), PORT (8787), DATA_DIR (/data), MAX_MB (40).
// No packages needed: run it with any Node.js 18 or newer.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KEY = String(process.env.NAVDECK_KEY || '');
const PORT = +process.env.PORT || 8787;
const DATA = path.resolve(process.env.DATA_DIR || '/data');
const MAX = (+process.env.MAX_MB || 40) * 1024 * 1024;
const FOLDERS = { flight: 'Journey logs', safety: 'Safety reports' };

if (KEY.length < 24) { console.error('NAVDECK_KEY must be set, at least 24 characters long.'); process.exit(1); }
const keyHash = crypto.createHash('sha256').update(KEY).digest();
const keyOk = header => {
  const m = /^Bearer\s+(.+)$/i.exec(String(header || ''));
  if (!m) return false;
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(m[1].trim()).digest(), keyHash);
};

// a name Windows, Linux and SMB are all happy with; no ".." or hidden names
const clean = s => String(s).replace(/[\u0000-\u001f<>:"|?*\\]/g, '').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 120);

// at most 60 uploads a minute from one address
const hits = new Map();
const tooMany = ip => {
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 60000);
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 60;
};

const send = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const log = (...a) => console.log(new Date().toISOString(), ...a);

function save(body) {
  if (body?.app !== 'NAVDECK EFB') return { code: 403, body: { ok: false, error: 'not allowed' } };
  const top = FOLDERS[body.folder || 'flight'];
  if (!top) return { code: 400, body: { ok: false, error: 'unknown folder' } };
  const parts = String(body.path || '').split('/').map(clean).filter(Boolean);
  if (!parts.length || parts.length > 4) return { code: 400, body: { ok: false, error: 'bad path' } };
  let name = parts.pop();
  if (!/\.pdf$/i.test(name)) name += '.pdf';
  const pdf = Buffer.from(String(body.pdf || ''), 'base64');
  if (pdf.length < 100 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') return { code: 400, body: { ok: false, error: 'not a PDF' } };

  const dir = path.join(DATA, top, ...parts);
  if (!dir.startsWith(DATA + path.sep)) return { code: 400, body: { ok: false, error: 'bad path' } };
  fs.mkdirSync(dir, { recursive: true });
  // never overwrite: a second copy of the same name becomes "… (2).pdf"
  const base = name.replace(/\.pdf$/i, '');
  let file = path.join(dir, name);
  for (let n = 2; fs.existsSync(file); n++) {
    if (fs.readFileSync(file).equals(pdf)) return { code: 200, body: { ok: true, path: path.relative(DATA, file), duplicate: true } };   // sent twice: already here
    file = path.join(dir, `${base} (${n}).pdf`);
  }
  const tmp = file + '.part';
  fs.writeFileSync(tmp, pdf);
  fs.renameSync(tmp, file);
  return { code: 200, body: { ok: true, path: path.relative(DATA, file) } };
}

// ---- the live map: positions in memory, never written to disk
const LIVE_MS = 120000;
const live = new Map();
const num = (v, lo, hi) => (Number.isFinite(+v) && +v >= lo && +v <= hi ? +v : null);
const short = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
function livePut(b) {
  const id = short(b?.id, 32), lat = num(b?.lat, -90, 90), lon = num(b?.lon, -180, 180);
  if (!/^[a-z0-9]{8,32}$/i.test(id) || lat == null || lon == null) return { code: 400, body: { ok: false, error: 'bad position' } };
  if (!live.has(id) && live.size >= 500) return { code: 429, body: { ok: false, error: 'too many pilots' } };
  live.set(id, { id, name: short(b.name, 40), callsign: short(b.callsign, 12), aircraft: short(b.aircraft, 8), dep: short(b.dep, 4), arr: short(b.arr, 4),
    lat, lon, altFt: num(b.altFt, -2000, 70000), gsKt: num(b.gsKt, 0, 2000), hdg: num(b.hdg, 0, 360), onGround: !!b.onGround, time: new Date().toISOString() });
  return { code: 200, body: { ok: true } };
}
function liveList() {
  const now = Date.now();
  for (const [k, p] of live) if (now - Date.parse(p.time) > LIVE_MS) live.delete(k);
  return { ok: true, pilots: [...live.values()] };
}

http.createServer((req, res) => {
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true, app: 'NAVDECK receiver' });
  if (req.url === '/live') {
    if (!keyOk(req.headers.authorization)) return send(res, 401, { ok: false, error: 'not allowed' });
    if (req.method === 'GET') return send(res, 200, liveList());
    if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'not allowed' });
    if (tooMany('live:' + ip)) return send(res, 429, { ok: false, error: 'slow down' });
    let size = 0; const parts = [];
    req.on('data', c => { size += c.length; if (size > 4096) { send(res, 413, { ok: false, error: 'too large' }); req.destroy(); } else parts.push(c); });
    req.on('end', () => { if (res.writableEnded) return; let b; try { b = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return send(res, 400, { ok: false, error: 'bad json' }); } const r = livePut(b); send(res, r.code, r.body); });
    return;
  }
  if (req.method !== 'POST' || (req.url !== '/' && req.url !== '/upload')) return send(res, 404, { ok: false, error: 'not found' });
  if (tooMany(ip)) return send(res, 429, { ok: false, error: 'slow down' });
  if (!keyOk(req.headers.authorization)) { log('refused (wrong key)', ip); return send(res, 401, { ok: false, error: 'not allowed' }); }
  let size = 0; const chunks = [];
  req.on('data', c => { size += c.length; if (size > MAX * 1.4) { send(res, 413, { ok: false, error: 'too large' }); req.destroy(); } else chunks.push(c); });
  req.on('end', () => {
    if (res.writableEnded) return;
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(res, 400, { ok: false, error: 'bad request' }); }
    try {
      const r = save(body);
      if (r.body.ok) log('saved', r.body.path, r.body.duplicate ? '(already there)' : '');
      send(res, r.code, r.body);
    } catch (e) { log('error', e.message); send(res, 500, { ok: false, error: 'could not save' }); }
  });
}).listen(PORT, () => log(`NAVDECK receiver listening on ${PORT}, saving to ${DATA}`));
