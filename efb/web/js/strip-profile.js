// The flight's height profile for the strip along the bottom: climb, cruise and descent from the flight plan,
// the part already flown filled in. Drawn as an SVG string sized by the strip (no fixed pixels).
const W = 600, H = 46, TOP = 6;

// Planned height against distance along the route, 0..1 both ways. Without a plan: a standard climb and descent.
export function profilePoints(f) {
  let cum = 0;
  const fixes = (f?.navlog || []).filter(x => Number.isFinite(x.planAlt)).map(x => { cum += Number.isFinite(x.distNm) ? x.distNm : 0; return [cum, x.planAlt]; });
  const top = Math.max(0, ...fixes.map(x => x[1]));
  if (fixes.length >= 3 && cum > 0 && top > 0) return [[0, 0], ...fixes.map(([d, a]) => [d / cum, a / top])];
  return [[0, 0], [0.04, 0.35], [0.14, 1], [0.84, 1], [0.97, 0.3], [1, 0]];
}

export function profileSvg(f, sim, progress = 0) {
  const pts = profilePoints(f).map(([d, a]) => [d * W, H - 2 - Math.max(0, Math.min(1, a)) * (H - 2 - TOP)]);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const x = Math.max(0, Math.min(1, progress)) * W;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="fsg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".28"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient>
    <clipPath id="fsc"><rect x="0" y="0" width="${x.toFixed(1)}" height="${H}"/></clipPath></defs>
    <path d="${line}" fill="none" stroke="var(--faint)" stroke-width="1.2" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
    <g clip-path="url(#fsc)"><path d="${line} L ${W} ${H} L 0 ${H} Z" fill="url(#fsg)"/><path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/></g>
  </svg>`;
}

// How high the profile is at a point along the flight (0..1), for placing the aircraft on the line.
export function profileAt(f, p) {
  const pts = profilePoints(f);
  for (let i = 1; i < pts.length; i++) if (p <= pts[i][0]) { const [a, b] = [pts[i - 1], pts[i]]; return a[1] + (b[1] - a[1]) * ((p - a[0]) / ((b[0] - a[0]) || 1)); }
  return 0;
}
