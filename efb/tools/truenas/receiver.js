// NAVDECK receiver: saves NAVDECK EFB journey logs and safety reports on your TrueNAS.
//
// Every NAVDECK EFB sends each signed journey log (and each closed safety report) here as a PDF, with the secret
// key. The receiver checks the key, checks it really is a PDF, and saves it:
//   /data/Journey logs/<pilot>/<year>/2026-12-26 BAW428 EGLL-EHAM.pdf
//   /data/Safety reports/<year>/SR-2026-0001 Bird strike BAW428 EGKK-EGLL.pdf
// It can only add files: nothing can be read, listed, changed or deleted through it.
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

http.createServer((req, res) => {
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true, app: 'NAVDECK receiver' });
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
