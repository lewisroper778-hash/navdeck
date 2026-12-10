// Media for the IFE: your own movies and music (kept on this device, in the browser's storage), web radio, and
// calm sounds made on the device (no downloads): cabin hum, rain, ocean waves and white noise.

// ------------------------------------------------------------------ library (IndexedDB)
const DB = 'navdeck-ife', STORE = 'media';
function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction(STORE, mode); const out = fn(t.objectStore(STORE)); t.oncomplete = () => res(out?.result ?? out); t.onerror = () => rej(t.error); }); };

export const library = {
  async list(kind) { try { const all = await tx('readonly', s => s.getAll()); return (all || []).filter(x => !kind || x.kind === kind).sort((a, b) => b.added - a.added); } catch { return []; } },
  async get(id) { try { return await tx('readonly', s => s.get(id)); } catch { return null; } },
  async remove(id) { try { await tx('readwrite', s => s.delete(id)); } catch { /* fine */ } },
  async add(file) {
    const kind = file.type.startsWith('video') ? 'video' : file.type.startsWith('audio') ? 'audio' : null;
    if (!kind) return null;
    const item = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind, name: file.name.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' '), type: file.type, size: file.size, added: Date.now(), blob: file, poster: null, duration: null };
    if (kind === 'video') Object.assign(item, await posterOf(file));
    await tx('readwrite', s => s.put(item));
    return item;
  },
  async setProgress(id, t) { try { const x = await this.get(id); if (x) { x.at = t; await tx('readwrite', s => s.put(x)); } } catch { /* fine */ } },
};

// a still from a quarter of the way in, for the poster
function posterOf(file) {
  return new Promise(res => {
    const v = document.createElement('video'), url = URL.createObjectURL(file);
    let done = false;
    const finish = (poster, duration) => { if (done) return; done = true; URL.revokeObjectURL(url); res({ poster, duration }); };
    v.muted = true; v.preload = 'metadata'; v.src = url;
    v.onloadedmetadata = () => { v.currentTime = Math.min(60, (v.duration || 4) * 0.25); };
    v.onseeked = () => {
      try { const c = document.createElement('canvas'); c.width = 480; c.height = Math.round(480 * (v.videoHeight / v.videoWidth || 0.5625)); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); finish(c.toDataURL('image/jpeg', 0.72), v.duration); }
      catch { finish(null, v.duration); }
    };
    v.onerror = () => finish(null, null);
    setTimeout(() => finish(null, null), 8000);
  });
}

// ------------------------------------------------------------------ radio
export const RADIOS = [
  ['Groove Salad', 'Ambient and downtempo', 'https://ice1.somafm.com/groovesalad-128-mp3', '#2f6b4f'],
  ['Drone Zone', 'Atmospheric space music', 'https://ice1.somafm.com/dronezone-128-mp3', '#2c3e72'],
  ['Lush', 'Mellow vocals', 'https://ice1.somafm.com/lush-128-mp3', '#7a2f63'],
  ['Secret Agent', 'Lounge and jazz', 'https://ice1.somafm.com/secretagent-128-mp3', '#3a3a3a'],
  ['Indie Pop Rocks', 'Indie and pop', 'https://ice1.somafm.com/indiepop-128-mp3', '#a3412b'],
  ['Radio Paradise', 'Eclectic mix', 'https://stream.radioparadise.com/mp3-128', '#2b5a8a'],
  ['Radio Paradise Mellow', 'Relaxed mix', 'https://stream.radioparadise.com/mellow-128', '#5d6b2b'],
  ['Classical Radio', 'Classical', 'https://live.musopen.org:8085/streamvbr0', '#6b4f2b'],
];

// ------------------------------------------------------------------ calm sounds (Web Audio)
export const CALM = [['hum', 'Cabin hum', 'The steady rumble of a cruising jet, good for sleep'], ['rain', 'Rain', 'Soft rain on the window'], ['waves', 'Ocean waves', 'Waves rolling in and out'], ['white', 'White noise', 'Masks voices and engine noise']];

let ctx = null, node = null;
export function playCalm(kind, volume = 0.6) {
  stopCalm();
  ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
  ctx.resume?.();
  const sr = ctx.sampleRate, len = sr * 4, buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'white') d[i] = w * 0.25;
      else if (kind === 'hum') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2; }                       // brown noise
      else { b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0527; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.06; }   // pink noise
    }
  }
  const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
  const filt = ctx.createBiquadFilter(), gain = ctx.createGain(), master = ctx.createGain();
  filt.type = 'lowpass'; filt.frequency.value = { hum: 420, rain: 6000, waves: 900, white: 12000 }[kind] || 4000;
  master.gain.value = volume;
  src.connect(filt).connect(gain).connect(master).connect(ctx.destination);
  const lfos = [];
  if (kind === 'waves') {      // a slow swell, about every 9 seconds
    gain.gain.value = 0.5;
    const lfo = ctx.createOscillator(), depth = ctx.createGain(); lfo.frequency.value = 0.11; depth.gain.value = 0.45; lfo.connect(depth).connect(gain.gain); lfo.start(); lfos.push(lfo);
    const fl = ctx.createOscillator(), fd = ctx.createGain(); fl.frequency.value = 0.11; fd.gain.value = 500; fl.connect(fd).connect(filt.frequency); fl.start(); lfos.push(fl);
  }
  if (kind === 'hum') {        // a little low tone from the engines, slowly beating
    for (const f of [58, 61.5]) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; g.gain.value = 0.04; o.connect(g).connect(master); o.start(); lfos.push(o); }
  }
  src.start();
  node = { src, master, lfos };
  return node;
}
export function setCalmVolume(v) { if (node) node.master.gain.value = v; }
export function stopCalm() { if (!node) return; try { node.src.stop(); node.lfos.forEach(o => o.stop()); } catch { /* fine */ } node = null; }
