// Touch-first widgets: dialogs, toasts, keypad, signature pad and the touchdown plot.
import { h, num, fmtAlt } from './core.js';

// ---------------------------------------------------------------- toast
// The message screen in the side bar, under Settings: short messages (waypoint logged, saved, sent...) go here
// instead of popping up over the page. The newest is at the top; it keeps the last few. On narrow screens (the side
// bar is icons only) and on pages without the side bar, messages pop up in the corner as before.
const MSG_KEEP = 5;
let msgBox = null;
const msgList = [];
export function msgScreen() {
  if (!msgBox) msgBox = h('section', { class: 'msg-screen', 'aria-label': 'Messages', 'aria-live': 'polite' });
  drawMsgs();
  return msgBox;
}
function drawMsgs() {
  if (!msgBox) return;
  const t = iso => new Date(iso).toISOString().slice(11, 16) + 'z';
  msgBox.replaceChildren(h('div', { class: 'msg-head' }, h('span', null, 'Messages'), msgList.length ? h('button', { class: 'msg-clear', title: 'Clear the messages', onclick: () => { msgList.length = 0; drawMsgs(); } }, 'CLR') : null),
    msgList.length ? h('ol', null, msgList.map((m, i) => h('li', { class: 'k-' + m.kind + (i === 0 && Date.now() - m.at < 6000 ? ' fresh' : '') },
      h('div', null, h('b', null, m.title || m.text), h('time', null, t(m.at))), m.title ? h('span', null, m.text) : null)))
      : h('p', { class: 'msg-none' }, 'No messages'));
}
const onScreen = () => msgBox?.isConnected && msgBox.offsetParent !== null && !document.documentElement.classList.contains('rail-closed');

export function toast(text, kind = 'info', title = '') {
  // 3.1: no pop-up messages. Only a problem the pilot must act on (kind 'bad') still shows, briefly.
  if (kind !== 'bad') return;
  if (onScreen()) {
    msgList.unshift({ text, kind, title, at: Date.now() });
    msgList.length = Math.min(msgList.length, MSG_KEEP);
    drawMsgs();
    setTimeout(drawMsgs, 6200);   // the "new" glow fades
    return;
  }
  let host = document.getElementById('toasts');
  if (!host) return;
  const el = h('div', { class: 'toast k-' + kind, role: 'status', onclick: () => el.remove() }, title && h('b', null, title), h('span', null, text));
  while (host.children.length >= 2) host.firstChild.remove();   // keep the screen clear: two at a time
  host.append(el);
  setTimeout(() => el.classList.add('out'), 4200);
  setTimeout(() => el.remove(), 4700);
}

// ---------------------------------------------------------------- modal
export function modal({ title, body, buttons = [{ label: 'Close', value: null }], wide = false, onOpen }) {
  return new Promise(resolve => {
    const close = value => { back.remove(); resolve(value); };
    const footer = h('div', { class: 'modal-foot' }, buttons.map(b =>
      h('button', {
        class: 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : ''),
        onclick: async () => {
          if (b.validate) {
            const result = await b.validate();
            if (result === false) return;
            close(result === undefined ? b.value : result);
          } else close(b.value);
        },
      }, b.label)));
    const box = h('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog' },
      h('div', { class: 'modal-head' }, h('h3', null, title),
        h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => close(null) }, '✕')),
      h('div', { class: 'modal-body' }, body), footer);
    const back = h('div', { class: 'modal-back', onpointerdown: e => { if (e.target === back) close(null); } }, box);
    document.body.append(back);
    if (onOpen) onOpen(box, close);
  });
}
export const confirmBox = (title, text, okLabel = 'Confirm', danger = false) =>
  modal({ title, body: h('p', { class: 'muted' }, text), buttons: [{ label: 'Cancel', value: false }, { label: okLabel, value: true, primary: !danger, danger }] });

export function promptText(title, label, value = '', multiline = false) {
  const input = multiline ? h('textarea', { class: 'input', rows: 4 }) : h('input', { class: 'input', type: 'text' });
  input.value = value;
  return modal({
    title, body: h('label', { class: 'field' }, h('span', null, label), input),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Save', primary: true, validate: () => input.value.trim() }],
    onOpen: () => setTimeout(() => input.focus(), 50),
  });
}

// ---------------------------------------------------------------- keypad
// mode 'time' collects HHMM, mode 'number' a number. Resolves to the typed string or null.
export function keypad({ title, mode = 'number', value = '', unit = '', allowClear = true }) {
  return new Promise(resolve => {
    let text = String(value ?? '').replace(mode === 'time' ? /\D/g : /[^\d.]/g, '');
    const display = h('div', { class: 'keypad-display' });
    const show = () => {
      if (mode === 'time') {
        const t = text.padEnd(4, '_');
        display.textContent = t.slice(0, 2) + ':' + t.slice(2, 4) + ' z';
      } else display.textContent = (text === '' ? '0' : text) + (unit ? ' ' + unit : '');
    };
    const press = key => {
      if (key === 'C') text = '';
      else if (key === '⌫') text = text.slice(0, -1);
      else if (key === '.') { if (mode === 'number' && !text.includes('.')) text += '.'; }
      else if (mode === 'time' ? text.length < 4 : text.length < 9) text += key;
      show();
    };
    const done = v => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const ok = () => {
      if (mode === 'time' && text.length !== 4) return;
      done(text);
    };
    const onKey = e => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('⌫');
      else if (e.key === '.') press('.');
      else if (e.key === 'Enter') ok();
      else if (e.key === 'Escape') done(null);
    };
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', mode === 'time' ? 'C' : '.', '0', '⌫'];
    const box = h('div', { class: 'modal keypad' },
      h('div', { class: 'modal-head' }, h('h3', null, title),
        h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => done(null) }, '✕')),
      display,
      h('div', { class: 'keypad-grid' }, keys.map(k => h('button', { class: 'key', onclick: () => press(k) }, k))),
      h('div', { class: 'modal-foot' },
        allowClear && h('button', { class: 'btn', onclick: () => done('') }, 'Clear value'),
        h('button', { class: 'btn primary', onclick: ok }, 'Enter')));
    const back = h('div', { class: 'modal-back', onpointerdown: e => { if (e.target === back) done(null); } }, box);
    document.body.append(back);
    document.addEventListener('keydown', onKey);
    show();
  });
}

// ---------------------------------------------------------------- signature pad (finger, mouse or Apple Pencil)
export function attachInk(canvas, { color = '#10203a', width = 2.4, onChange } = {}) {
  const ctx = canvas.getContext('2d');
  let drawing = false, last = null, dirty = false;
  const pos = e => {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height, p: e.pressure || 0.5 };
  };
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', e => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); e.preventDefault(); });
  canvas.addEventListener('pointermove', e => {
    if (!drawing) return;
    const p = pos(e);
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = width * (canvas.width / canvas.getBoundingClientRect().width) * (e.pointerType === 'pen' ? 0.5 + p.p : 1);
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last = p;
    dirty = true;
  });
  const end = () => { if (drawing) { drawing = false; if (onChange) onChange(); } };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  return {
    clear() { ctx.clearRect(0, 0, canvas.width, canvas.height); dirty = false; if (onChange) onChange(); },
    get dirty() { return dirty; },
  };
}

export function signaturePad({ title, name = '', nameLabel = 'Name', extra = null, okLabel = 'Sign' }) {
  const canvas = h('canvas', { class: 'sig-canvas', width: 900, height: 300 });
  const ink = attachInk(canvas);
  const nameInput = h('input', { class: 'input', type: 'text', value: name, placeholder: nameLabel });
  const warn = h('div', { class: 'warn-text' });
  return modal({
    title, wide: true,
    body: h('div', { class: 'stack' },
      extra,
      h('label', { class: 'field' }, h('span', null, nameLabel), nameInput),
      h('div', { class: 'sig-wrap' }, canvas, h('span', { class: 'sig-hint' }, 'Sign here with your finger or Apple Pencil')),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => ink.clear() }, 'Clear'), warn)),
    buttons: [{ label: 'Cancel', value: null }, {
      label: okLabel, primary: true,
      validate: () => {
        if (!nameInput.value.trim()) { warn.textContent = 'Enter the name first.'; return false; }
        if (!ink.dirty) { warn.textContent = 'Please sign in the box.'; return false; }
        return { name: nameInput.value.trim(), image: canvas.toDataURL('image/png') };
      },
    }],
  });
}

// ---------------------------------------------------------------- touchdown plot
export function drawTouchdown(canvas, landing, opts = {}) {
  const css = getComputedStyle(document.documentElement);
  const light = opts.light;
  const col = name => (light ? { '--card': '#ffffff', '--text': '#18202e', '--muted': '#6e7a8c', '--line': '#d6dde6', '--good': '#109664', '--bad': '#d63c3c' }[name]
    : css.getPropertyValue(name).trim());
  const ratio = opts.ratio || Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || opts.width || 800, hgt = canvas.clientHeight || opts.height || 220;
  canvas.width = w * ratio;
  canvas.height = hgt * ratio;
  const g = canvas.getContext('2d');
  g.scale(ratio, ratio);
  g.fillStyle = col('--card');
  g.fillRect(0, 0, w, hgt);
  g.textBaseline = 'top';

  if (!landing || landing.distFt == null || !landing.lengthFt) {
    g.fillStyle = col('--muted');
    g.font = '14px system-ui, Segoe UI, sans-serif';
    g.textAlign = 'center';
    g.fillText(landing ? 'Runway not identified for this landing' : 'Waiting for touchdown…', w / 2, hgt / 2 - 8);
    return;
  }
  // 3.1: drawn like a real runway: threshold bars, the runway number, touchdown zone bars every 500 ft, the aiming
  // point at 1,000 ft, the centreline, and a distance scale with the usual touchdown zone marked in green underneath
  const length = Math.max(1000, landing.lengthFt);
  const dist = Math.max(0, Math.min(length, landing.distFt)), offset = landing.offsetFt || 0, width = Math.max(60, landing.widthFt || 150);
  const shown = Math.min(length, Math.max(5500, dist + 1500));
  const x0 = Math.max(16, w * 0.035), x1 = w - Math.max(16, w * 0.02), sx = (x1 - x0) / shown;
  const band = Math.max(60, Math.min(150, hgt * 0.56)), cy = Math.max(band / 2 + 8, hgt * 0.42), top = cy - band / 2, bottom = cy + band / 2;
  const X = ft => x0 + ft * sx, paint = light ? '#ffffff' : '#e6eaef';
  // surface, fading out where the runway carries on
  const fade = g.createLinearGradient(X(shown * 0.85), 0, x1, 0);
  fade.addColorStop(0, light ? '#4a515c' : '#2a3038'); fade.addColorStop(1, light ? 'rgba(74,81,92,0)' : 'rgba(42,48,56,0)');
  g.fillStyle = light ? '#4a515c' : '#2a3038'; g.fillRect(x0, top, X(shown * 0.85) - x0, band);
  g.fillStyle = fade; g.fillRect(X(shown * 0.85) - 1, top, x1 - X(shown * 0.85), band);
  g.fillStyle = paint;
  g.fillRect(x0, top + 3, X(shown * 0.86) - x0, 2); g.fillRect(x0, bottom - 5, X(shown * 0.86) - x0, 2);   // edge lines
  // threshold: two groups of bars across the runway
  const keyW = Math.max(14, band * 0.26), kx = x0 + 8, keys = 4, kh = (band * 0.38) / keys;
  for (let side = -1; side <= 1; side += 2)
    for (let i = 0; i < keys; i++) {
      const y = side < 0 ? top + 12 + i * kh * 1.25 : bottom - 12 - (i + 1) * kh * 1.25 + kh * 0.25;
      g.fillRect(kx, y, keyW, kh * 0.7);
    }
  // the runway number, along the runway (read from the approach end)
  const numX = kx + keyW + 4;
  g.save(); g.translate(numX + band * 0.13, cy); g.rotate(Math.PI / 2);
  g.font = `800 ${Math.round(band * 0.26)}px "Inter Display", Inter, system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(landing.runway || '').replace(/^0/, ''), 0, 0); g.restore();
  // touchdown zone bars every 500 ft: 3, 3, 2, 2, 1, 1 stripes each side; the aiming point blocks at 1,000 ft
  const stripes = [3, 3, 2, 2, 1, 1], sh = Math.max(2, band * 0.04), barL = Math.max(10, 75 * sx);
  [500, 1000, 1500, 2000, 2500, 3000].forEach((ft, i) => {
    if (ft >= shown * 0.85 || X(ft) - barL / 2 < numX + band * 0.3) return;
    const x = X(ft) - barL / 2;
    if (ft === 1000) { const bh = band * 0.13, bl = Math.max(18, 150 * sx); g.fillRect(X(ft) - bl / 2, cy - band * 0.27 - bh / 2, bl, bh); g.fillRect(X(ft) - bl / 2, cy + band * 0.27 - bh / 2, bl, bh); return; }
    for (let side = -1; side <= 1; side += 2)
      for (let k = 0; k < stripes[i]; k++) g.fillRect(x, cy + side * (band * 0.2 + k * sh * 2.2) - sh / 2, barL, sh);
  });
  // centreline
  g.globalAlpha = 0.85;
  for (let ft = 400; ft < shown * 0.95; ft += 200) g.fillRect(X(ft), cy - 1.5, Math.max(6, 120 * sx), 3);
  g.globalAlpha = 1;
  // where the wheels touched, with a trail along the rollout
  const tx = X(Math.min(dist, shown)), ty = cy + Math.max(-band / 2 + 8, Math.min(band / 2 - 8, (offset / width) * band));
  const trail = g.createLinearGradient(tx, 0, Math.min(x1, tx + w * 0.22), 0);
  trail.addColorStop(0, 'rgba(10,14,20,.85)'); trail.addColorStop(1, 'rgba(10,14,20,0)');
  g.fillStyle = trail; g.fillRect(tx, ty - 4, Math.min(x1, tx + w * 0.22) - tx, 8);
  g.beginPath(); g.arc(tx, ty, 17, 0, Math.PI * 2); g.fillStyle = 'rgba(127,178,255,.22)'; g.fill();
  g.beginPath(); g.arc(tx, ty, 8, 0, Math.PI * 2); g.fillStyle = '#7fb2ff'; g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke();
  // the usual touchdown zone (500 to 3,000 ft) and the distance scale
  const sy = bottom + 18;
  g.fillStyle = col('--good'); g.fillRect(X(500), sy - 2, X(Math.min(3000, shown)) - X(500), 3);
  g.fillStyle = col('--muted'); g.font = '12px Inter, system-ui, Segoe UI, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'top';
  const step = shown > 9000 ? 2000 : 1000;
  for (let ft = 0; ft <= shown * 0.95; ft += step) g.fillText(ft === 0 ? '0' : `${num(ft)} ft`, X(ft), sy + 8);
}
export const lateralText = ft => (ft == null ? '--' : Math.abs(ft) < 0.5 ? 'on centreline' : `${num(Math.abs(ft))} ft ${ft > 0 ? 'right' : 'left'}`);
export const rateRating = fpm => (fpm == null ? '' : fpm < 120 ? 'Butter' : fpm < 250 ? 'Smooth' : fpm < 400 ? 'Normal' : fpm < 600 ? 'Firm' : fpm < 800 ? 'Hard' : 'Very hard');
export const rateClass = fpm => (fpm == null ? '' : fpm < 250 ? 'good' : fpm < 600 ? 'warn' : 'bad');

// A labelled value that opens the keypad when tapped.
export function tapValue(text, onTap, cls = '') {
  return h('button', { class: 'tap ' + cls, onclick: onTap }, text);
}
