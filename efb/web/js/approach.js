// Approach analysis: the last 2,000 ft as a picture (height against a 3° glidepath, and speed against the
// approach speed), with the stable-approach gates at 1,000 ft and 500 ft. Used on the Arrival section and in
// the journey log. The data is recorded by the Windows app and saved with the flight as "approach".
import { h } from './core.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// profile rows: [distance to touchdown nm, height ft AGL, IAS kt, vertical speed fpm, 3° height ft]
export function approachSvg(ap, { width = 760, height = 300, print = false } = {}) {
  const rows = (ap?.profile || []).filter(r => r[0] != null && r[1] != null);
  if (rows.length < 3) return '';
  const col = print
    ? { grid: '#d9dde3', text: '#5b6470', ideal: '#8a94a3', line: '#0b5cad', spd: '#b25b00', band: 'rgba(11,92,173,.08)', bad: '#c62828' }
    : (() => {
      const v = (n, d) => { try { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d; } catch { return d; } };
      return { grid: v('--line-soft', 'rgba(255,255,255,.08)'), text: v('--muted', '#9aa3ad'), ideal: v('--muted', '#9aa3ad'), line: v('--accent', '#4fc3f7'), spd: v('--warn', '#ffb74d'), band: 'rgba(127,127,127,.12)', bad: v('--bad', '#ef5350') };
    })();
  const L = 46, R = 46, T = 14, gap = 26;
  const H1 = Math.round((height - T - gap - 24) * 0.62), H2 = height - T - gap - 24 - H1;
  const W = width - L - R;
  const maxD = Math.min(8, Math.max(...rows.map(r => r[0])));
  const x = d => L + W * (1 - Math.min(d, maxD) / maxD);
  const maxH = 2000;
  const y1 = v => T + H1 * (1 - Math.min(v, maxH) / maxH);
  const ias = rows.map(r => r[2]).filter(v => v != null);
  const lo = Math.floor((Math.min(...ias, ap.vapp ?? 999) - 10) / 10) * 10, hi = Math.ceil((Math.max(...ias, ap.vapp ?? 0) + 10) / 10) * 10;
  const top2 = T + H1 + gap;
  const y2 = v => top2 + H2 * (1 - (v - lo) / Math.max(10, hi - lo));
  const path = (pts, f) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${f(p).toFixed(1)}`).join('');

  let s = `<svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Approach profile" style="display:block;font:11px system-ui,sans-serif">`;
  // grid: distance every nm, height every 500 ft
  for (let d = 0; d <= maxD; d++) s += `<line x1="${x(d)}" x2="${x(d)}" y1="${T}" y2="${top2 + H2}" stroke="${col.grid}"/><text x="${x(d)}" y="${height - 6}" text-anchor="middle" fill="${col.text}">${d}</text>`;
  for (let v = 0; v <= maxH; v += 500) s += `<line x1="${L}" x2="${L + W}" y1="${y1(v)}" y2="${y1(v)}" stroke="${col.grid}"/><text x="${L - 6}" y="${y1(v) + 4}" text-anchor="end" fill="${col.text}">${v}</text>`;
  s += `<text x="${L - 6}" y="${height - 6}" text-anchor="end" fill="${col.text}">nm</text>`;
  // 3° glidepath and the flown height
  s += `<path d="M${x(maxD)},${y1(maxD * 318)}L${x(0)},${y1(0)}" stroke="${col.ideal}" stroke-dasharray="5 4" fill="none"/>`;
  s += `<text x="${x(maxD) + 4}" y="${y1(maxD * 318) - 4}" fill="${col.text}">3° glidepath</text>`;
  s += `<path d="${path(rows, r => y1(r[1]))}" stroke="${col.line}" stroke-width="2.2" fill="none"/>`;
  // speed panel with the approach speed band (-5 / +20 kt)
  if (ap.vapp != null) s += `<rect x="${L}" width="${W}" y="${y2(ap.vapp + 20)}" height="${Math.max(0, y2(ap.vapp - 5) - y2(ap.vapp + 20))}" fill="${col.band}"/><line x1="${L}" x2="${L + W}" y1="${y2(ap.vapp)}" y2="${y2(ap.vapp)}" stroke="${col.ideal}" stroke-dasharray="3 3"/><text x="${L + W + 4}" y="${y2(ap.vapp) + 4}" fill="${col.text}">V${ap.vapp}</text>`;
  const sp = rows.filter(r => r[2] != null);
  if (sp.length > 2) s += `<path d="${path(sp, r => y2(r[2]))}" stroke="${col.spd}" stroke-width="2" fill="none"/>`;
  for (let v = lo; v <= hi; v += (hi - lo > 40 ? 20 : 10)) s += `<text x="${L - 6}" y="${y2(v) + 4}" text-anchor="end" fill="${col.text}">${v}</text>`;
  s += `<text x="${L + W}" y="${T + 12}" text-anchor="end" fill="${col.text}">Height ft</text><text x="${L + W}" y="${top2 + 12}" text-anchor="end" fill="${col.text}">Speed kt</text>`;
  // gates
  for (const g of (ap.gates || []).filter(Boolean)) {
    const gx = x(g.distNm), gy = y1(g.ft);
    const c = g.stable ? col.line : col.bad;
    s += `<line x1="${gx}" x2="${gx}" y1="${T}" y2="${top2 + H2}" stroke="${c}" stroke-dasharray="2 3" opacity=".7"/>`;
    s += `<circle cx="${gx}" cy="${gy}" r="5" fill="${c}"/><text x="${gx + 7}" y="${gy - 7}" fill="${c}" font-weight="700">${esc(g.ft)} ft ${g.stable ? 'stable' : 'unstable'}</text>`;
  }
  return s + '</svg>';
}

export const gateText = g => (!g ? 'Not recorded' : g.stable ? 'Stable' : 'Unstable: ' + (g.reasons || []).join(', '));

// The Arrival section card.
export function approachCard(f) {
  const ap = f.approach;
  const chart = h('div', { class: 'appr-chart' });
  if (ap) chart.innerHTML = approachSvg(ap);
  const gate = (g, label) => h('div', null, h('span', null, label), h('b', { class: g ? (g.stable ? 'good' : 'bad') : 'muted' }, g ? (g.stable ? 'Stable' : 'Unstable') : '--'),
    h('small', null, g ? [g.ias != null && `${g.ias} kt`, g.vs != null && `${Math.round(g.vs)} fpm`, g.devFt != null && `${g.devFt > 0 ? '+' : ''}${g.devFt} ft on path`].filter(Boolean).join(' · ') + (g.stable ? '' : ` — ${(g.reasons || []).join(', ')}`) : ''));
  return h('div', { class: 'card c12' },
    h('h3', null, 'Approach analysis', h('span', { class: 'spacer' }),
      ap && h('span', { class: 'tag ' + (ap.stable ? 'good' : 'bad') }, ap.stable ? 'Stable approach' : 'Unstable approach'),
      ap && h('span', { class: 'tag accent' }, `Score ${ap.score}/100`)),
    ap ? h('div', { class: 'stack' },
      h('div', { class: 'kv' },
        gate(ap.gates?.[0], '1,000 ft gate'), gate(ap.gates?.[1], '500 ft gate'),
        h('div', null, h('span', null, 'Approach speed'), h('b', { class: 'mono' }, ap.vapp != null ? ap.vapp + ' kt' : '--'), h('small', null, ap.speedRangeKt != null ? `${ap.speedRangeKt} kt spread below 1,000 ft` : '')),
        h('div', null, h('span', null, 'Max sink below 1,000 ft'), h('b', { class: 'mono ' + (ap.maxSinkFpm > 1000 ? 'bad' : '') }, ap.maxSinkFpm != null ? ap.maxSinkFpm + ' fpm' : '--')),
        h('div', null, h('span', null, 'Average glidepath error'), h('b', { class: 'mono' }, ap.avgDevFt != null ? ap.avgDevFt + ' ft' : '--'))),
      chart,
      h('p', { class: 'muted' }, 'Blue: your height against a 3° glidepath to the touchdown point. Orange: indicated airspeed against the approach speed (the shaded band is −5 to +20 kt). Stable means sink rate no more than 1,000 fpm, on speed, on the glidepath and gear down.'))
      : h('div', { class: 'empty' }, 'Recorded automatically below 2,500 ft on the approach and shown here after touchdown.'));
}
