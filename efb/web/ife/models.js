// 3D aircraft, built from the aircraft type in true proportions: an oval fuselage with a shaped nose, cockpit
// windscreen, cabin windows and doors; wings with a real aerofoil section, a kink, dihedral and the right wingtip
// (sharklet, blended, raked); belly fairing and flap-track fairings; high-bypass turbofans with intake lip, fan,
// spinner, core and exhaust plug on pylons (rear engines for regional jets, propellers for turboprops); fin with
// dorsal fillet, stabiliser (T-tail where fitted); landing gear; navigation lights, beacons and strobes.
// Painted in the airline's colours. Units are metres. x = right wing, y = forward (nose), z = up.
//
// Every vertex carries a material code, read by the shader in map3d.js:
//   0 matte · 1 gloss paint · 2 cockpit glass · 3 bare metal · 5 nav light · 6 beacon · 7 strobe · 8 cabin window

export const MAT = { matte: 0, paint: 1, glass: 2, metal: 3, nav: 5, beacon: 6, strobe: 7, cabin: 8 };

const TYPES = {
  narrow: { len: 38, span: 35, r: 1.98, eng: 2, engR: 1.05, engLen: 4.4, sweep: 25, root: 0.17, tip: 0.24, gearH: 1.55, wheelR: 0.58, mainWheels: 2, tip_: 'sharklet', doors: [0.13, 0.86] },
  narrowLong: { len: 44.5, span: 35.8, r: 1.98, eng: 2, engR: 1.1, engLen: 4.6, sweep: 25, root: 0.15, tip: 0.24, gearH: 1.6, wheelR: 0.6, mainWheels: 2, tip_: 'sharklet', doors: [0.12, 0.38, 0.62, 0.87] },
  wide: { len: 63.7, span: 60.3, r: 2.82, eng: 2, engR: 1.6, engLen: 6.3, sweep: 30, root: 0.165, tip: 0.2, gearH: 2.3, wheelR: 0.66, mainWheels: 4, tip_: 'blended', doors: [0.12, 0.33, 0.62, 0.86] },
  wideLong: { len: 73.9, span: 64.8, r: 3.1, eng: 2, engR: 1.95, engLen: 7.3, sweep: 31.6, root: 0.16, tip: 0.19, gearH: 2.45, wheelR: 0.7, mainWheels: 6, tip_: 'raked', doors: [0.11, 0.3, 0.55, 0.7, 0.87] },
  quad: { len: 70.6, span: 68.4, r: 3.25, eng: 4, engR: 1.45, engLen: 5.6, sweep: 37.5, root: 0.17, tip: 0.2, gearH: 2.6, wheelR: 0.7, mainWheels: 4, tip_: 'blended', doors: [0.1, 0.27, 0.5, 0.7, 0.86] },
  rj: { len: 32.5, span: 23.2, r: 1.35, eng: 2, engR: 0.72, engLen: 3.7, sweep: 26, root: 0.13, tip: 0.27, gearH: 1.05, wheelR: 0.45, mainWheels: 2, tip_: 'blended', tTail: true, rear: true, doors: [0.14, 0.82] },
  ejet: { len: 36.2, span: 28.7, r: 1.55, eng: 2, engR: 0.92, engLen: 3.9, sweep: 23.5, root: 0.15, tip: 0.26, gearH: 1.2, wheelR: 0.5, mainWheels: 2, tip_: 'blended', doors: [0.13, 0.86] },
  prop: { len: 27.2, span: 27.1, r: 1.42, eng: 2, engR: 0.55, engLen: 4.8, sweep: 2, root: 0.095, tip: 0.55, gearH: 0.85, wheelR: 0.45, mainWheels: 2, tip_: 'none', tTail: true, high: true, props: true, blades: 6, doors: [0.14, 0.84] },
  ga: { len: 8.3, span: 11, r: 0.6, eng: 1, engR: 0.42, engLen: 1.6, sweep: 0, root: 0.16, tip: 0.9, gearH: 0.55, wheelR: 0.28, mainWheels: 1, tip_: 'none', high: true, props: true, blades: 2, single: true, doors: [] },
};

export function typeClass(icao) {
  const t = String(icao || '').toUpperCase();
  if (/^(A38|B74|A34|A124|B52)/.test(t)) return 'quad';
  if (/^(B77W|B773|B778|B779|A35K|B78X|A346)/.test(t)) return 'wideLong';
  if (/^(A33|A35|B77|B78|B76|A30|A31[0]|MD11|DC10|L101|IL96)/.test(t)) return 'wide';
  if (/^(A21|B739|B39M|B38M|B738|B753|B752|A321)/.test(t)) return 'narrowLong';
  if (/^(CRJ|C25|GLF|F100|F70|B712|MD8|MD9|DC9|E145|E135|E140|CL60)/.test(t)) return 'rj';
  if (/^(E17|E19|E75|E29|BCS|A22|SU95)/.test(t)) return 'ejet';
  if (/^(AT4|AT7|DH8|SF34|D328|J41|B350|BE20|C208|PC12|SW4)/.test(t)) return 'prop';
  if (/^(C1[5-8]|C2[01]|PA|SR2|DA4|DA2|BE3|M20|TBM|C30)/.test(t)) return 'ga';
  return 'narrow';
}

// the parts that differ within a class: Boeing noses and wingtips, the 747 hump, the A380's double deck, 787 tips
function family(icao, cls) {
  const t = String(icao || '').toUpperCase(), f = { boeing: /^B7/.test(t), hump: /^B74/.test(t), double: /^A38/.test(t) };
  f.tip = TYPES[cls].tip_;
  if (/^(B73|B3[89]M|B739)/.test(t)) f.tip = /M$/.test(t) ? 'split' : 'blended';
  if (/^(B78|B748|A35|B77[89])/.test(t)) f.tip = 'raked';
  if (/^(B772|B773|B77W|B77L)/.test(t)) f.tip = 'raked';
  if (/^(A38)/.test(t)) f.tip = 'fence';
  if (/^(A33|A34)/.test(t)) f.tip = 'blended';
  if (/^(B744|B74S)/.test(t)) f.tip = 'blended';
  if (/^(A31[89]|A32|A2[01]N|A20N)/.test(t)) f.tip = 'sharklet';
  return f;
}

const hex = c => {
  if (!c) return [0.9, 0.9, 0.92];
  if (c.startsWith('hsl')) {
    const [h, s, l] = c.match(/[\d.]+/g).map(Number);
    const k = n => (n + h / 30) % 12, a = s / 100 * Math.min(l / 100, 1 - l / 100);
    const f = n => l / 100 - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0), f(8), f(4)];
  }
  const v = parseInt(c.slice(1), 16);
  return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255];
};
const mat = (rgb, code) => [rgb[0], rgb[1], rgb[2], code];
const shade = (rgb, k) => rgb.map(v => Math.max(0, Math.min(1, v * k)));

// ------------------------------------------------------------------ vector helpers
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1]; };

// ------------------------------------------------------------------ mesh builder
function Mesh() {
  const P = [], N = [], C = [], S = [];
  const put = (p, n, m) => { P.push(p[0], p[1], p[2]); N.push(n[0], n[1], n[2]); C.push(m[0], m[1], m[2]); S.push(m[3]); };
  return {
    tri(a, b, c, m, na, nb, nc) {
      const n = unit(cross(sub(b, a), sub(c, a)));
      put(a, na || n, m); put(b, nb || n, m); put(c, nc || n, m);
    },
    quad(a, b, c, d, m, n) { this.tri(a, b, c, m, n, n, n); this.tri(a, c, d, m, n, n, n); },
    done: () => ({ positions: new Float32Array(P), normals: new Float32Array(N), colors: new Float32Array(C), shine: new Float32Array(S), count: P.length / 3 }),
  };
}

// A smooth parametric surface: pos(u, v) over [0,1]², normals from the surface itself (pointing away from
// `inside`), a material per cell from paint(u, v).
function surface(m, nu, nv, pos, paint, inside, wrapV = false) {
  const g = [];
  const at = (u, v) => pos(Math.max(0, Math.min(1, u)), wrapV ? ((v % 1) + 1) % 1 : Math.max(0, Math.min(1, v)));
  const normalAt = (u, v) => {
    for (const e of [0, 0.004, -0.004, 0.012, -0.012]) {
      const uu = Math.max(0, Math.min(1, u + e)), du = 1e-3, dv = 1e-3;
      const pu = sub(at(uu + du, v), at(uu - du, v)), pv = sub(at(uu, v + dv), at(uu, v - dv));
      const n = cross(pu, pv);
      if (Math.hypot(...n) > 1e-12) return unit(n);
    }
    return [0, 0, 1];
  };
  for (let i = 0; i <= nu; i++) {
    const row = [];
    for (let j = 0; j <= nv; j++) { const u = i / nu, v = j / nv; row.push([at(u, v), normalAt(u, v)]); }
    g.push(row);
  }
  // one orientation for the whole surface, decided where the surface is well formed
  const mid = g[Math.round(nu / 2)][Math.round(nv / 4)];
  const flip = dot(mid[1], sub(mid[0], inside(0.5, Math.round(nv / 4) / nv))) < 0 ? -1 : 1;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = g[i][j], b = g[i + 1][j], c = g[i + 1][j + 1], d = g[i][j + 1];
    const mm = paint((i + 0.5) / nu, (j + 0.5) / nv);
    if (!mm) continue;
    const n = x => mul(x[1], flip);
    m.tri(a[0], b[0], c[0], mm, n(a), n(b), n(c));
    m.tri(a[0], c[0], d[0], mm, n(a), n(c), n(d));
  }
}

// A solid of revolution about an axis: profile [[t, r, material], ...] walked so that the outside is on the left
// (along the axis = outward). sq squashes the section into an oval [sideways, up].
function revolve(m, origin, axis, prof, seg, sq = [1, 1], phase = 0) {
  const a = unit(axis), ref = Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
  const e1 = unit(cross(a, ref)), e2 = unit(cross(e1, a));
  const ring = (t, r, th) => add(add(origin, mul(a, t)), add(mul(e1, Math.cos(th) * r * sq[0]), mul(e2, Math.sin(th) * r * sq[1])));
  const nrm = (i, th) => {
    const p0 = prof[Math.max(0, i - 1)], p1 = prof[Math.min(prof.length - 1, i + 1)];
    const dt = p1[0] - p0[0], dr = p1[1] - p0[1];
    const rad = unit(add(mul(e1, Math.cos(th) / sq[0]), mul(e2, Math.sin(th) / sq[1])));
    return unit(add(mul(a, -dr), mul(rad, dt)));
  };
  for (let i = 0; i < prof.length - 1; i++) {
    const [t0, r0, mm] = prof[i], [t1, r1] = prof[i + 1];
    if (!mm) continue;
    // a hard edge where the profile turns sharply: use the segment's own normal there
    const sdt = t1 - t0, sdr = r1 - r0;
    for (let j = 0; j < seg; j++) {
      const a0 = phase + j / seg * Math.PI * 2, a1 = phase + (j + 1) / seg * Math.PI * 2;
      const own = th => unit(add(mul(a, -sdr), mul(unit(add(mul(e1, Math.cos(th) / sq[0]), mul(e2, Math.sin(th) / sq[1]))), sdt)));
      const n0 = th => (prof[i][3] === 'hard' ? own(th) : nrm(i, th)), n1 = th => (prof[i + 1][3] === 'hard' || prof[i][3] === 'hard' ? own(th) : nrm(i + 1, th));
      m.tri(ring(t0, r0, a0), ring(t1, r1, a0), ring(t1, r1, a1), mm, n0(a0), n1(a0), n1(a1));
      m.tri(ring(t0, r0, a0), ring(t1, r1, a1), ring(t0, r0, a1), mm, n0(a0), n1(a1), n0(a1));
    }
  }
}

const tube = (m, a, b, r, mm, seg = 8) => revolve(m, a, sub(b, a), [[0, r, mm], [Math.hypot(...sub(b, a)), r, mm]], seg);
const ball = (m, c, r, mm, seg = 8) => {
  const prof = [];
  for (let i = 0; i <= 6; i++) { const t = -Math.PI / 2 + i / 6 * Math.PI; prof.push([Math.sin(t) * r, Math.cos(t) * r + 1e-4, mm]); }
  revolve(m, c, [0, 1, 0], prof, seg);
};

// An aerofoil body (wing, winglet, stabiliser, fin, pylon, blade) through a list of stations
// { le: leading edge point, c: chord, t: thickness/chord, up: thickness direction, cd: chord direction }.
function lifting(m, st, paint, opt = {}) {
  const camber = opt.camber || 0, per = opt.per || 3, nv = opt.nv || 22;
  const n = st.length - 1;
  const S = (u) => {
    const f = Math.min(n - 1e-9, u * n), i = Math.floor(f), k = f - i;
    const A = st[i], B = st[i + 1];
    return { le: lerp(A.le, B.le, k), c: A.c + (B.c - A.c) * k, t: A.t + (B.t - A.t) * k, up: unit(lerp(A.up, B.up, k)), cd: unit(lerp(A.cd || [0, -1, 0], B.cd || [0, -1, 0], k)) };
  };
  const shape = (v) => {
    const x = 0.5 * (1 + Math.cos(2 * Math.PI * v)), upper = v < 0.5;
    const yt = 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    const yc = camber * 4 * x * (1 - x);
    return { x, upper, y: (upper ? yt : -yt), yc };
  };
  const pos = (u, v) => {
    const s = S(u), f = shape(v);
    return add(add(s.le, mul(s.cd, f.x * s.c)), mul(s.up, (f.y * s.t + f.yc) * s.c));
  };
  const inside = (u, v) => { const s = S(u), f = shape(v); return add(add(s.le, mul(s.cd, f.x * s.c)), mul(s.up, f.yc * s.c)); };
  surface(m, n * per, nv, pos, (u, v) => { const f = shape(v); return paint(u, f.x, f.upper); }, inside);
  if (opt.cap !== false) {     // close the far end
    const s = S(1), c = add(add(s.le, mul(s.cd, 0.4 * s.c)), mul(s.up, camber * s.c * 0.5));
    const prev = S(1 - 1 / (n * per)), out = unit(sub(s.le, prev.le));
    const mm = paint(1, 0.5, true);
    for (let j = 0; j < nv; j++) m.tri(pos(1, j / nv), pos(1, (j + 1) / nv), c, mm, out, out, out);
  }
}

// ------------------------------------------------------------------ the aircraft
export function buildAircraft(icao, livery = {}, opt = {}) {
  const cls = typeClass(icao), t = TYPES[cls], fam = family(icao, cls);
  const m = Mesh();
  const C = { body: hex(livery.body), tail: hex(livery.tail), belly: hex(livery.belly), stripe: hex(livery.stripe), eng: hex(livery.engine) };
  const paint = rgb => mat(rgb, MAT.paint);
  const WING = paint([0.74, 0.77, 0.8]), WING_LO = paint([0.62, 0.65, 0.69]), SLAT = mat([0.78, 0.8, 0.82], MAT.metal);
  const METAL = mat([0.72, 0.73, 0.75], MAT.metal), DARKM = mat([0.2, 0.21, 0.23], MAT.metal), BLACK = mat([0.05, 0.055, 0.06], MAT.matte);
  const TYRE = mat([0.06, 0.06, 0.065], MAT.matte), HUB = mat([0.6, 0.62, 0.64], MAT.metal), STRUT = mat([0.8, 0.81, 0.83], MAT.metal);
  const GLASS = mat([0.04, 0.06, 0.09], MAT.glass), CABIN = mat([0.07, 0.09, 0.12], MAT.cabin);
  const L = t.len, R = t.r, nose = L / 2, aft = -L / 2;

  // ---------------- fuselage: profile along the length
  const noseLen = R * (fam.boeing ? 2.9 : 2.55) * (t.props ? 1.1 : 1), tailLen = L * (t.props ? 0.28 : 0.3);
  const sN = noseLen / L, sT = 1 - tailLen / L;
  const prof = (y) => {
    const s = (nose - y) / L;
    let f = 1, zc = 0, topK = 1;
    if (s < sN) {
      const u = Math.max(0, s / sN);
      f = Math.pow(Math.max(0, 1 - (1 - u) ** 2.1), 0.56);
      zc = -R * 0.26 * (1 - u) ** 1.7;
    } else if (s > sT) {
      const u = Math.min(1, (s - sT) / (1 - sT));
      f = 1 - 0.86 * u ** 1.2;
      if (s > 0.985) f *= Math.sqrt(Math.max(0, (1 - s) / 0.015));
      zc = R * (1 - 0.1 * u) - R * f;       // the top line stays almost level, the underside sweeps up
    }
    if (fam.hump) { const k = s < 0.05 ? 0 : s < 0.3 ? Math.min(1, (s - 0.05) / 0.08) : s < 0.4 ? 1 - (s - 0.3) / 0.1 : 0; topK = 1 + 0.36 * Math.sin(Math.min(1, k) * Math.PI / 2) ** 2; }
    const tall = fam.double ? 1.18 : 1.04;
    return { rx: R * f, rt: R * f * tall * topK, rb: R * f * (fam.double ? 1.1 : 0.98), zc };
  };
  const fpt = (y, a, out = 0) => {
    const p = prof(y), s = Math.sin(a), c = Math.cos(a);
    return [(p.rx + out) * c, y, p.zc + (s > 0 ? p.rt + out : p.rb + out) * s];
  };
  const fusePaint = (u, v) => {
    const y = nose - u * L, a = v * Math.PI * 2, s = Math.sin(a);
    if (u > 0.992) return DARKM;                                        // APU exhaust
    if (u < 0.006) return paint(shade(C.body, 0.92));                   // radome tip
    if (s < -0.42) return paint(C.belly);
    if (s > -0.24 && s < -0.11 && u > sN * 0.9 && u < sT + 0.08) return paint(C.stripe);
    return paint(C.body);
  };
  surface(m, Math.round(L * 2.2) + 40, 44, (u, v) => fpt(nose - u * L, v * Math.PI * 2), fusePaint, (u) => [0, nose - u * L, prof(nose - u * L).zc], true);

  // a flat patch lying on the fuselage, between two stations and two angles (decals: windows, doors)
  const patch = (y0, y1, a0, a1, mm, lift = 0.015) => {
    const p = [fpt(y0, a0, lift), fpt(y1, a0, lift), fpt(y1, a1, lift), fpt(y0, a1, lift)];
    const ym = (y0 + y1) / 2, am = (a0 + a1) / 2, pr = prof(ym);
    const n = unit([Math.cos(am) / pr.rx, 0, Math.sin(am) / (Math.sin(am) > 0 ? pr.rt : pr.rb)]);
    m.quad(p[0], p[1], p[2], p[3], mm, n);
  };
  const angAt = (y, z) => { const p = prof(y); return Math.asin(Math.max(-1, Math.min(1, (z - p.zc) / (z > p.zc ? p.rt : p.rb)))); };

  // cockpit windscreen: a continuous band of panes (front, side, rear side) each side, with frames between,
  // the lower edge level and the upper edge falling away towards the back, as on a real airliner
  const quad4 = (c, mm, lift = 0.014) => {
    const p = c.map(([y, a]) => fpt(y, a, lift));
    const n = unit(cross(sub(p[1], p[0]), sub(p[3], p[0]))), ym = (c[0][0] + c[2][0]) / 2, out = sub(fpt(ym, (c[0][1] + c[2][1]) / 2), [0, ym, prof(ym).zc]);
    m.quad(p[0], p[1], p[2], p[3], mm, dot(n, out) < 0 ? mul(n, -1) : n);
  };
  if (!opt.noGlass && !(t.props && t.single)) {
    const yAt = k => nose - noseLen * k;
    const zBot = R * 0.3, deg = Math.PI / 180;
    // [front k, back k, top height at front, top height at back]; the front pane runs up to the centre post
    const panes = [[0.47, 0.68, null, null], [0.7, 0.88, R * 0.7, R * 0.6], [0.9, 1.04, R * 0.58, R * 0.46]];
    for (const [k0, k1, zt0, zt1] of panes) for (const side of [1, -1]) {
      const S = a => (side > 0 ? a : Math.PI - a), steps = 4;
      for (let i = 0; i < steps; i++) {
        const ka = k0 + (k1 - k0) * i / steps, kb = k0 + (k1 - k0) * (i + 1) / steps, ya = yAt(ka), yb = yAt(kb);
        const lo = y => Math.max(angAt(y, prof(y).zc + zBot), zt0 == null ? 46 * deg : -1);
        const hi = (y, k) => (zt0 == null ? 86.5 * deg : angAt(y, prof(y).zc + zt0 + (zt1 - zt0) * (k - k0) / (k1 - k0)));
        const sub_ = 8;      // split across the pane so it follows the curve of the nose
        for (let j = 0; j < sub_; j++) {
          const A = (y, k, f) => lo(y) + (hi(y, k) - lo(y)) * f, f0 = j / sub_, f1 = (j + 1) / sub_;
          quad4([[ya, S(A(ya, ka, f0))], [yb, S(A(yb, kb, f0))], [yb, S(A(yb, kb, f1))], [ya, S(A(ya, ka, f1))]], GLASS);
        }
      }
    }
  } else if (t.props && t.single && !opt.noGlass) {
    for (const side of [1, -1]) { const a = angAt(nose - L * 0.3, R * 0.35), da = 0.35, S = x => (side > 0 ? x : Math.PI - x); quad4([[nose - L * 0.22, S(a - da)], [nose - L * 0.45, S(a - da)], [nose - L * 0.45, S(a + da)], [nose - L * 0.22, S(a + da)]], GLASS); }
  }

  // cabin windows (and an upper-deck row on the A380 and 747), skipping the doors
  const doorsY = (t.doors || []).map(k => nose - k * L);
  const pitch = 0.53, ww = 0.24, wh = 0.34;
  const winRow = (yFrom, yTo, zH) => {
    for (let y = yFrom; y > yTo; y -= pitch) {
      if (doorsY.some(d => Math.abs(d - y) < 1.1)) continue;
      for (const side of [1, -1]) {
        const p = prof(y), a = angAt(y, p.zc + zH), da = wh / 2 / (p.rt || 1);
        const A0 = side > 0 ? a - da : Math.PI - a + da, A1 = side > 0 ? a + da : Math.PI - a - da;
        patch(y + ww / 2, y - ww / 2, A0, A1, CABIN);
      }
    }
  };
  if (!(t.props && t.single)) {
    winRow(nose - noseLen * 1.25, aft + tailLen * 0.95, R * 0.22);
    if (fam.double) winRow(nose - noseLen * 1.4, aft + tailLen * 1.1, R * 0.86);
    if (fam.hump) winRow(nose - L * 0.09, nose - L * 0.29, R * 1.05);
  }

  // passenger doors: a thin outline with a small window
  const dw = 0.85, dh = 1.9;
  for (const yd of doorsY) for (const side of [1, -1]) {
    const p = prof(yd), zMid = p.zc + R * 0.02;
    const aT = angAt(yd, zMid + dh / 2), aB = angAt(yd, zMid - dh / 2), ln = 0.045 / R;
    const S = a => (side > 0 ? a : Math.PI - a);
    const edge = shade(C.body, 0.55), EDGE = paint(edge);
    patch(yd + dw / 2, yd + dw / 2 - 0.05, S(aB), S(aT), EDGE, 0.018);
    patch(yd - dw / 2 + 0.05, yd - dw / 2, S(aB), S(aT), EDGE, 0.018);
    patch(yd + dw / 2, yd - dw / 2, S(aT - ln), S(aT), EDGE, 0.018);
    patch(yd + dw / 2, yd - dw / 2, S(aB), S(aB + ln), EDGE, 0.018);
    const aw = angAt(yd, zMid + R * 0.24), dwin = 0.16 / R;
    patch(yd + 0.1, yd - 0.1, S(aw - dwin), S(aw + dwin), CABIN, 0.02);
  }

  // ---------------- wings
  const half = t.span / 2, tanS = Math.tan(t.sweep * Math.PI / 180);
  const rootC = L * t.root, tipC = rootC * t.tip;
  const wingY = nose - L * (t.high ? 0.4 : t.rear ? 0.53 : 0.44);
  const rootX = t.high ? R * 0.25 : R * 0.6, dih = (t.high ? 1 : 5.5) * Math.PI / 180;
  const wz = t.high ? (prof(wingY).zc + prof(wingY).rt * 0.93) : prof(wingY).zc - R * 0.55;
  const kinkX = t.props ? rootX : rootX + (half - rootX) * 0.34;
  const leY = x => wingY - tanS * (x - rootX), wZ = x => wz + Math.tan(dih) * (x - rootX);
  const chordAt = x => {
    if (x <= kinkX) return rootC - (t.props ? 0 : tanS * (x - rootX));
    const kc = rootC - (t.props ? 0 : tanS * (kinkX - rootX));
    return kc + (tipC - kc) * (x - kinkX) / (half - kinkX);
  };
  const thickAt = x => 0.15 - 0.055 * Math.min(1, (x - rootX) / (half - rootX));
  const UP = [0, 0, 1];
  for (const sg of [1, -1]) {
    const st = [];
    const stn = x => ({ le: [sg * x, leY(x), wZ(x)], c: chordAt(x), t: thickAt(x), up: UP });
    st.push(stn(rootX), stn(kinkX === rootX ? rootX + (half - rootX) * 0.4 : kinkX), stn(rootX + (half - rootX) * 0.7), stn(half));
    const tipLE = st[st.length - 1].le, tc = tipC;
    const tipIndex = st.length - 1;
    // wingtip device
    if (fam.tip === 'sharklet' || fam.tip === 'blended' || fam.tip === 'split') {
      const h = fam.tip === 'sharklet' ? t.span * 0.07 : Math.min(t.span * 0.075, 0.8 + t.span * 0.03), rr = tc * (fam.tip === 'sharklet' ? 0.35 : t.span > 50 ? 0.45 : 0.75);
      for (let k = 1; k <= 4; k++) {
        const th = k / 4 * Math.PI / 2 * 0.92;
        st.push({ le: [tipLE[0] + sg * rr * Math.sin(th), tipLE[1] - tc * 0.12 * k / 4, tipLE[2] + rr * (1 - Math.cos(th))], c: tc * (1 - 0.18 * k / 4), t: 0.1, up: [-sg * Math.sin(th), 0, Math.cos(th)] });
      }
      const last = st[st.length - 1];
      st.push({ le: [last.le[0] + sg * h * 0.12, last.le[1] - h * 0.75, last.le[2] + h], c: tc * 0.32, t: 0.09, up: last.up });
    } else if (fam.tip === 'raked') {
      st.push({ le: [sg * (half + t.span * 0.045), leY(half) - tc * 1.1, wZ(half) + 0.15], c: tc * 0.3, t: 0.08, up: UP });
    } else if (fam.tip === 'fence') {
      // A380: small fence above and below the tip
      lifting(m, [{ le: [sg * half, leY(half) + 0.2, wZ(half) - 0.6], c: tc * 0.9, t: 0.08, up: [sg, 0, 0] }, { le: [sg * half, leY(half) - tc * 0.5, wZ(half) + 1.6], c: tc * 0.35, t: 0.08, up: [sg, 0, 0] }], () => paint(C.tail), { per: 2, nv: 12 });
    }
    const tipU = tipIndex / (st.length - 1);
    lifting(m, st, (u, x, upper) => {
      if (u > tipU + 0.01) return paint(C.tail);
      if (x < 0.07) return SLAT;
      if (!upper) return WING_LO;
      if (x > 0.78 && x < 0.795) return paint([0.45, 0.48, 0.52]);      // flap hinge line
      return WING;
    }, { camber: 0.018, per: 6, nv: 26 });

    // flap-track fairings under the trailing edge
    if (!t.props && !opt.lowDetail) for (const k of (half > 25 ? [0.24, 0.42, 0.6, 0.76] : [0.3, 0.5, 0.7])) {
      const x = rootX + (half - rootX) * k, c = chordAt(x), te = leY(x) - c, z = wZ(x) - c * thickAt(x) * 0.35;
      revolve(m, [sg * x, te - c * 0.35, z], [0, 1, 0], [[-0.0001, 0, WING_LO], [0, c * 0.03, WING_LO], [c * 0.15, c * 0.06, WING_LO], [c * 0.6, c * 0.055, WING_LO], [c * 0.95, 0.0001, WING_LO]], 8, [0.6, 1.2]);
    }
  }

  // belly fairing where the wings meet the fuselage
  if (!t.high) {
    const fy = wingY - rootC * 0.45, fz = prof(fy).zc - R * 0.62, l = rootC * 0.95;
    revolve(m, [0, fy, fz], [0, 1, 0], [[-l, 0.0001, paint(C.belly)], [-l * 0.8, R * 0.42, paint(C.belly)], [-l * 0.3, R * 0.72, paint(C.belly)], [l * 0.35, R * 0.7, paint(C.belly)], [l * 0.8, R * 0.4, paint(C.belly)], [l, 0.0001, paint(C.belly)]], 18, [1, 0.62]);
  } else if (!t.single) {     // sponsons housing the main gear on a high-wing turboprop
    for (const sg of [1, -1]) revolve(m, [sg * R * 0.85, wingY - rootC * 0.5, prof(wingY).zc - R * 0.62], [0, 1, 0], [[-L * 0.1, 0.0001, paint(C.belly)], [-L * 0.07, R * 0.4, paint(C.belly)], [L * 0.05, R * 0.42, paint(C.belly)], [L * 0.09, 0.0001, paint(C.belly)]], 12, [0.8, 1]);
  }

  // ---------------- engines
  const ENG = paint(C.eng), LIP = mat([0.82, 0.84, 0.86], MAT.metal);
  const turbofan = (c, r, l) => {
    // outer cowl from the back, round the intake lip, into the intake, the fan face and the spinner
    const back = -l / 2, front = l / 2;
    revolve(m, c, [0, 1, 0], [
      [back, r * 0.8, ENG], [back + l * 0.25, r * 0.97, ENG], [front - l * 0.38, r, ENG], [front - l * 0.1, r * 0.97, LIP],
      [front - l * 0.02, r * 0.93, LIP], [front, r * 0.86, LIP], [front - l * 0.02, r * 0.8, DARKM], [front - l * 0.14, r * 0.79, DARKM],
      [front - l * 0.15, r * 0.3, BLACK, 'hard'], [front - l * 0.15, r * 0.28, METAL], [front - l * 0.07, r * 0.12, METAL], [front - l * 0.035, 0.0001, METAL],
    ], 26);
    // inside of the fan nozzle, the core cowl and the exhaust plug
    revolve(m, c, [0, 1, 0], [[back + l * 0.3, r * 0.72, BLACK], [back, r * 0.79, BLACK]], 20);
    revolve(m, c, [0, 1, 0], [[back - l * 0.32, 0.0001, DARKM], [back - l * 0.24, r * 0.16, DARKM], [back - l * 0.12, r * 0.32, DARKM], [back - l * 0.12, r * 0.4, METAL, 'hard'], [back + l * 0.05, r * 0.55, METAL], [back + l * 0.3, r * 0.68, METAL]], 20);
  };
  const turboprop = (c, r, l) => {
    revolve(m, c, [0, 1, 0], [[-l / 2, 0.0001, ENG], [-l * 0.42, r * 0.55, ENG], [-l * 0.1, r * 0.95, ENG], [l * 0.3, r, ENG], [l * 0.45, r * 0.8, ENG], [l * 0.5, r * 0.45, METAL], [l * 0.5 + r * 0.9, 0.0001, METAL]], 18, [0.9, 1.15]);
    const hub = add(c, [0, l * 0.5 + r * 0.25, 0]), bl = t.single ? 0.95 : 1.96;
    for (let k = 0; k < t.blades; k++) {
      const a = k / t.blades * Math.PI * 2 + 0.3, dir = [Math.cos(a), 0, Math.sin(a)], tan = [-Math.sin(a), 0, Math.cos(a)];
      const pitchA = 0.45, cd = unit(add(mul([0, -1, 0], Math.cos(pitchA)), mul(tan, Math.sin(pitchA))));
      const up = unit(cross(dir, cd));
      lifting(m, [{ le: add(hub, mul(dir, r * 0.3)), c: 0.32 * (t.single ? 0.5 : 1), t: 0.12, up, cd }, { le: add(hub, mul(dir, bl * 0.6)), c: 0.3 * (t.single ? 0.5 : 1), t: 0.08, up, cd }, { le: add(hub, mul(dir, bl)), c: 0.12, t: 0.06, up, cd }],
        (u) => (u > 0.92 ? paint([0.95, 0.85, 0.2]) : BLACK), { per: 2, nv: 10 });
    }
  };
  const pylonTo = (top, bot, len, yFront) => lifting(m, [{ le: [top[0], yFront, top[2]], c: len, t: 0.12, up: [1, 0, 0] }, { le: [bot[0], yFront - len * 0.1, bot[2]], c: len * 0.8, t: 0.12, up: [1, 0, 0] }], () => paint(C.belly), { per: 2, nv: 12, cap: false });

  const nacelles = [];
  if (t.rear) {
    for (const sg of [1, -1]) {
      const y = aft + L * 0.3, p = prof(y), x = sg * (p.rx + t.engR * 1.35), z = p.zc + p.rt * 0.3;
      nacelles.push([x, y, z]);
      turbofan([x, y, z], t.engR, t.engLen);
      lifting(m, [{ le: [sg * p.rx * 0.6, y + t.engLen * 0.15, z], c: t.engLen * 0.55, t: 0.14, up: UP }, { le: [x - sg * t.engR * 0.6, y + t.engLen * 0.1, z], c: t.engLen * 0.5, t: 0.12, up: UP }], () => paint(C.belly), { per: 2, nv: 12, cap: false });
    }
  } else if (t.single) {
    turboprop([0, nose - 0.2, prof(nose - 0.5).zc], R * 0.75, 1.0);
  } else {
    const xs = t.eng === 4 ? [0.36, 0.64] : [t.props ? 0.3 : 0.33];
    for (const k of xs) for (const sg of [1, -1]) {
      const x = rootX + (half - rootX) * k - (t.props ? 0 : 0), xx = half * k, le = leY(xx), wzz = wZ(xx);
      if (t.props) {
        const c = [sg * xx, le - chordAt(xx) * 0.5 + t.engLen * 0.18, wzz - t.engR * 0.35];
        turboprop(c, t.engR, t.engLen);
      } else {
        const l = t.engLen, r = t.engR, front = le + l * (t.eng === 4 ? 0.5 : 0.58), c = [sg * xx, front - l / 2, wzz - r * 1.12];
        nacelles.push(c);
        turbofan(c, r, l);
        pylonTo([sg * xx, 0, c[2] + r * 0.85], [sg * xx, 0, wzz - chordAt(xx) * 0.03], l * 0.95, front - l * 0.08);
      }
      void x;
    }
  }

  // ---------------- tail
  const finY = aft + L * (t.props ? 0.23 : 0.235), finC = L * (t.props ? 0.15 : 0.165), finH = R * (t.props ? 2.4 : t.rear ? 2.5 : fam.double ? 2.9 : 2.75);
  const finSw = Math.tan((t.props ? 32 : 40) * Math.PI / 180);
  const topZ = y => prof(y).zc + prof(y).rt;
  const finTipLE = [0, finY - finH * finSw, topZ(finY - finC * 0.4) + finH];
  const finSt = [
    { le: [0, finY + finC * 0.45, topZ(finY + finC * 0.45) - R * 0.12], c: finC * 1.4, t: 0.06, up: [1, 0, 0] },           // dorsal fillet
    { le: [0, finY - finH * 0.12 * finSw, topZ(finY) + finH * 0.12], c: finC * 0.98, t: 0.12, up: [1, 0, 0] },
    { le: finTipLE, c: finC * (t.tTail ? 0.62 : 0.36), t: 0.1, up: [1, 0, 0] },
  ];
  lifting(m, finSt, (u, x) => {
    if (u > 0.55 && u < 0.62) return paint(C.stripe);
    if (x > 0.72 && x < 0.735) return paint(shade(C.tail, 0.7));         // rudder hinge line
    return paint(C.tail);
  }, { per: 5, nv: 22 });
  // stabiliser
  const hsHalf = t.span * (t.tTail ? 0.2 : fam.double ? 0.22 : 0.18), hsC = L * (t.tTail ? 0.075 : 0.1), hsSw = Math.tan((t.props ? 8 : 32) * Math.PI / 180);
  const hsY = t.tTail ? finTipLE[1] - 0.2 : aft + L * 0.135, hsZ = t.tTail ? finTipLE[2] - finC * 0.04 : prof(hsY).zc + R * 0.05;
  for (const sg of [1, -1]) {
    const x0 = t.tTail ? 0 : prof(hsY).rx * 0.5;
    lifting(m, [{ le: [sg * x0, hsY, hsZ], c: hsC, t: 0.11, up: UP }, { le: [sg * hsHalf, hsY - hsSw * (hsHalf - x0), hsZ + (hsHalf - x0) * (t.tTail ? 0.02 : 0.1)], c: hsC * 0.38, t: 0.09, up: UP }],
      (u, x) => (x < 0.06 ? SLAT : (x > 0.7 && x < 0.715) ? paint([0.45, 0.48, 0.52]) : paint(t.tTail ? C.tail : [0.74, 0.77, 0.8])), { per: 6, nv: 20 });
  }

  // ---------------- landing gear
  if (opt.gear || t.single) {
    const gZ = prof(0).zc - R - t.gearH, wr = t.wheelR, ww2 = wr * 0.7;
    const wheel = (c) => revolve(m, c, [1, 0, 0], [[-ww2 / 2, wr * 0.45, HUB], [-ww2 / 2, wr * 0.85, TYRE], [-ww2 * 0.4, wr, TYRE], [ww2 * 0.4, wr, TYRE], [ww2 / 2, wr * 0.85, TYRE], [ww2 / 2, wr * 0.45, HUB], [ww2 / 2 - 0.02, 0.0001, HUB]], 16);
    const sr = Math.max(0.06, R * 0.06);
    // nose gear
    const ny = nose - L * (t.single ? 0.08 : 0.12), nr = wr * 0.68;
    const nTop = [0, ny, prof(ny).zc - prof(ny).rb * 0.9], nAx = [0, ny - 0.1, gZ + nr];
    tube(m, nTop, nAx, sr * 0.9, STRUT);
    for (const sx of [1, -1]) revolve(m, [sx * nr * 0.45, nAx[1], nAx[2]], [1, 0, 0], [[-nr * 0.2, nr * 0.45, HUB], [-nr * 0.2, nr * 0.85, TYRE], [-nr * 0.15, nr, TYRE], [nr * 0.15, nr, TYRE], [nr * 0.2, nr * 0.85, TYRE], [nr * 0.2, nr * 0.45, HUB], [nr * 0.18, 0.0001, HUB]], 14);
    tube(m, [-nr * 0.5, nAx[1], nAx[2]], [nr * 0.5, nAx[1], nAx[2]], sr * 0.5, STRUT, 6);
    // main gear
    const legs = t.eng === 4 ? [0.85, 2.4] : [1];
    for (const k of legs) for (const sg of [1, -1]) {
      const x = t.high ? R * 0.95 : Math.min(half * 0.3, R * 1.85 * k), y = t.high ? wingY - rootC * 0.55 : (k > 1 ? leY(x) - chordAt(x) * 0.7 : leY(x) - chordAt(x) * 0.78 - (k < 1 ? R : 0));
      const top = t.high ? [sg * x, y, prof(y).zc - R * 0.6] : [sg * x, y, wZ(x) - 0.2], ax = [sg * x, y - 0.15, gZ + wr];
      tube(m, top, ax, sr * 1.3, STRUT);
      if (t.mainWheels <= 2) {
        for (const sx of (t.mainWheels === 1 ? [0] : [-1, 1])) wheel([sg * x + sx * wr * 0.62, ax[1], ax[2]]);
        tube(m, [sg * x - wr * 0.62, ax[1], ax[2]], [sg * x + wr * 0.62, ax[1], ax[2]], sr * 0.6, STRUT, 6);
      } else {
        const rows = t.mainWheels / 2, sp = wr * 2.25;
        tube(m, [sg * x, ax[1] + sp * (rows - 1) / 2 + wr * 0.4, ax[2]], [sg * x, ax[1] - sp * (rows - 1) / 2 - wr * 0.4, ax[2]], sr * 0.9, STRUT, 8);
        for (let r = 0; r < rows; r++) for (const sx of [-1, 1]) wheel([sg * x + sx * wr * 0.62, ax[1] + sp * ((rows - 1) / 2 - r), ax[2]]);
      }
    }
  }

  // ---------------- lights: red left, green right, white tail; red beacons top and bottom; white strobes
  const tipL = [-half, leY(half) - tipC * 0.3, wZ(half)], tipR = [half, leY(half) - tipC * 0.3, wZ(half)], lr = Math.max(0.12, R * 0.09);
  ball(m, add(tipL, [-0.05, 0.25, 0]), lr, mat([1, 0.12, 0.1], MAT.nav));
  ball(m, add(tipR, [0.05, 0.25, 0]), lr, mat([0.1, 1, 0.35], MAT.nav));
  ball(m, add(tipL, [-0.05, -tipC * 0.5, 0]), lr * 0.9, mat([1, 1, 1], MAT.strobe));
  ball(m, add(tipR, [0.05, -tipC * 0.5, 0]), lr * 0.9, mat([1, 1, 1], MAT.strobe));
  ball(m, [0, aft + 0.25, prof(aft + 0.25).zc], lr * 0.8, mat([1, 1, 1], MAT.strobe));
  const by = wingY - rootC * 0.4;
  ball(m, [0, by, prof(by).zc + prof(by).rt + lr * 0.4], lr * 1.1, mat([1, 0.1, 0.05], MAT.beacon));
  ball(m, [0, by + rootC * 0.6, prof(by).zc - prof(by).rb - lr * 0.4 - (t.high ? 0 : R * 0.2)], lr * 1.1, mat([1, 0.1, 0.05], MAT.beacon));

  return { ...m.done(), length: L, span: t.span, gearH: t.gearH + R };
}
