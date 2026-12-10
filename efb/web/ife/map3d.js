// 3D moving map, drawn with WebGL: satellite imagery with place names, the planned route and the track flown,
// a 3D aircraft in the airline's colours, a sky and lighting that follow the real position of the sun, and
// several camera angles. No libraries: a small tile renderer of its own.
import { buildAircraft } from './models.js';
import { sunElevation, subsolar } from './sun.js';

const R = 6378137, TAU = Math.PI * 2;
const IMAGERY = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
const LABELS = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`;

export const CAMERAS = [
  ['chase', 'Behind'], ['wide', 'High behind'], ['side', 'Wing'], ['front', 'Head-on'], ['cockpit', 'Forward view'], ['top', 'Overhead'], ['orbit', 'Orbit'],
];

// ------------------------------------------------------------------ small matrix helpers (column-major)
const M = {
  persp(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]; },
  look(e, c, u) {
    const z = norm([e[0] - c[0], e[1] - c[1], e[2] - c[2]]), x = norm(cross(u, z)), y = cross(z, x);
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1];
  },
  mul(a, b) { const o = new Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; },
  // model: scale, then roll (y), pitch (x), heading (z), then move
  model(pos, hdg, pitch, bank, s) {
    const ch = Math.cos(hdg), sh = Math.sin(hdg), cp = Math.cos(pitch), sp = Math.sin(pitch), cb = Math.cos(bank), sb = Math.sin(bank);
    const Rz = [ch, -sh, 0, sh, ch, 0, 0, 0, 1], Rx = [1, 0, 0, 0, cp, sp, 0, -sp, cp], Ry = [cb, 0, -sb, 0, 1, 0, sb, 0, cb];
    const m3 = (a, b) => { const o = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let v = 0; for (let k = 0; k < 3; k++) v += a[k * 3 + j] * b[i * 3 + k]; o[i * 3 + j] = v; } return o; };
    const r = m3(Rz, m3(Rx, Ry));
    return [r[0] * s, r[1] * s, r[2] * s, 0, r[3] * s, r[4] * s, r[5] * s, 0, r[6] * s, r[7] * s, r[8] * s, 0, pos[0], pos[1], pos[2], 1];
  },
};
function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

const merc = (lat, lon) => [R * lon * Math.PI / 180, R * Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, lat)) * Math.PI / 360))];

// ------------------------------------------------------------------ shaders
const VS_TILE = `attribute vec3 p; attribute vec2 uv; uniform mat4 mvp; varying vec2 vUv; varying float vD; uniform vec3 eye;
void main(){ vUv=uv; vD=distance(p,eye); gl_Position=mvp*vec4(p,1.0); }`;
const FS_TILE = `precision mediump float; varying vec2 vUv; varying float vD; uniform sampler2D img; uniform sampler2D lab; uniform float hasImg; uniform float hasLab;
uniform vec3 tint; uniform vec3 fogC; uniform float fogF; uniform vec3 base;
void main(){ vec3 c = hasImg>0.5 ? texture2D(img,vUv).rgb : base; c*=tint;
 if(hasLab>0.5){ vec4 l=texture2D(lab,vUv); c=mix(c,l.rgb,l.a*0.95); }
 float f=1.0-exp(-pow(vD/fogF,2.0)); gl_FragColor=vec4(mix(c,fogC,clamp(f,0.0,1.0)),1.0); }`;
const VS_MESH = `attribute vec3 p; attribute vec3 n; attribute vec3 c; attribute float s; uniform mat4 mvp; uniform mat4 model; uniform vec3 eye;
varying vec3 vN; varying vec3 vC; varying vec3 vV; varying float vS;
void main(){ vec4 w=model*vec4(p,1.0); vN=mat3(model)*n; vC=c; vS=s; vV=eye-w.xyz; gl_Position=mvp*vec4(p,1.0); }`;
// lighting: sun (direct + specular), sky and ground bounce, sky reflections with Fresnel on paint and glass,
// metal tinted reflections; lights that glow, beacons and strobes that flash; cabin windows lit at night
const FS_MESH = `precision mediump float; varying vec3 vN; varying vec3 vC; varying vec3 vV; varying float vS;
uniform vec3 sun; uniform vec3 sunC; uniform vec3 sky; uniform vec3 gnd; uniform float day; uniform float t;
void main(){
 vec3 N=normalize(vN); vec3 V=normalize(vV); if(dot(N,V)<0.0) N=-N;
 float s=vS;
 if(s>4.5 && s<7.5){
   float on=1.0;
   if(s>5.5 && s<6.5) on=step(0.86,fract(t*0.95));
   else if(s>6.5){ float f=fract(t*0.8); on=max(step(f,0.04), step(0.1,f)*step(f,0.14)); }
   gl_FragColor=vec4(mix(vC*0.35, vC*1.6+0.25, on),1.0); return;
 }
 float dif=max(dot(N,sun),0.0);
 vec3 hemi=mix(gnd,sky,clamp(N.z*0.5+0.5,0.0,1.0));
 vec3 H=normalize(sun+V); float nh=max(dot(N,H),0.0);
 vec3 Rf=reflect(-V,N); float rz=Rf.z;
 vec3 env=mix(gnd*0.9, mix(sky*1.15, sky*0.75, clamp(rz,0.0,1.0)), smoothstep(-0.12,0.08,rz));
 float fres=0.04+0.96*pow(1.0-max(dot(N,V),0.0),5.0);
 float ks=0.05, sh=12.0, kr=0.0;
 if(s>0.5 && s<1.5){ ks=0.55; sh=90.0; kr=0.5; }
 else if(s>1.5 && s<2.5){ ks=1.2; sh=260.0; kr=1.0; }
 else if(s>2.5 && s<3.5){ ks=0.9; sh=36.0; kr=0.55; }
 else if(s>7.5){ ks=1.0; sh=200.0; kr=0.8; }
 vec3 col=vC*(hemi*0.62+sunC*dif*0.95);
 col+=sunC*pow(nh,sh)*ks*step(0.0,dot(N,sun));
 if(s>2.5 && s<3.5) col=mix(col, env*vC*1.25, 0.45);
 else col=mix(col, env, clamp(kr*fres + (s>1.5 && s<2.5 ? 0.35 : 0.0) + (s>7.5 ? 0.2 : 0.0),0.0,1.0));
 if(s>7.5) col+=vec3(1.0,0.82,0.55)*0.85*(1.0-day);
 col+=vec3(0.03,0.035,0.05)*(1.0-day);
 col=col/(1.0+col*0.18);
 gl_FragColor=vec4(col,1.0);
}`;
const VS_LINE = `attribute vec3 p; uniform mat4 mvp; void main(){ gl_Position=mvp*vec4(p,1.0); }`;
const FS_LINE = `precision mediump float; uniform vec4 col; void main(){ gl_FragColor=col; }`;

function program(gl, vs, fs) {
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const loc = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(p, i).name; loc[u] = gl.getUniformLocation(p, u); }
  const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
  for (let i = 0; i < na; i++) { const a = gl.getActiveAttrib(p, i).name; loc['a_' + a] = gl.getAttribLocation(p, a); }
  return { p, loc };
}

// ------------------------------------------------------------------ the map
export function createMap3d(container) {
  const canvas = document.createElement('canvas');
  canvas.className = 'map3d-canvas';
  container.append(canvas);
  const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false });
  if (!gl) { container.insertAdjacentHTML('beforeend', '<div class="map-note">3D needs WebGL, which this device does not offer. Use the 2D map.</div>'); return null; }
  const P = { tile: program(gl, VS_TILE, FS_TILE), mesh: program(gl, VS_MESH, FS_MESH), line: program(gl, VS_LINE, FS_LINE) };
  const buf = () => gl.createBuffer();
  const tileBuf = buf(), tileUv = buf(), lineBuf = buf();
  gl.bindBuffer(gl.ARRAY_BUFFER, tileUv);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0]), gl.STATIC_DRAW);

  // ---------------- tiles (satellite + place names), cached
  const cache = new Map(); let inflight = 0; const queue = [];
  function tex(url) {
    let t = cache.get(url);
    if (t) { t.used = performance.now(); return t.ready ? t.tex : null; }
    t = { ready: false, used: performance.now(), tex: null, failed: false };
    cache.set(url, t);
    queue.push(() => {
      inflight++;
      const im = new Image(); im.crossOrigin = 'anonymous';
      im.onload = () => {
        inflight--; if (dead) return;
        t.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        t.ready = true;
      };
      im.onerror = () => { inflight--; t.failed = true; };
      im.src = url;
    });
    if (cache.size > 500) {   // forget the least recently used
      const old = [...cache.entries()].sort((a, b) => a[1].used - b[1].used).slice(0, 120);
      for (const [k, v] of old) { if (v.tex) gl.deleteTexture(v.tex); cache.delete(k); }
    }
    return null;
  }
  function pump() { while (inflight < 8 && queue.length) queue.pop()(); }

  // ---------------- aircraft
  let ships = null, shipKey = '';
  function setAircraft(type, livery) {
    const key = type + JSON.stringify(livery);
    if (key === shipKey) return;
    shipKey = key;
    const mk = (arr) => { const b = buf(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW); return b; };
    const one = (gear) => { const m = buildAircraft(type, livery, { gear }); return { p: mk(m.positions), n: mk(m.normals), c: mk(m.colors), s: mk(m.shine), count: m.count, length: m.length }; };
    if (ships) for (const v of Object.values(ships)) for (const b of [v.p, v.n, v.c, v.s]) gl.deleteBuffer(b);
    ships = { up: one(false), down: one(true) };
  }

  // ---------------- state
  let target = null, shown = null, mode = 'chase', route = [], track = [], dead = false, t0 = performance.now(), orbitA = 0;
  const lerpAngle = (a, b, k) => a + ((((b - a) % 360) + 540) % 360 - 180) * k;

  function update(sim, routePts, trackPts) {
    if (sim?.connected && sim.hasPosition) {
      target = { lat: sim.lat, lon: sim.lon, alt: Math.max(0, sim.altFt || 0) * 0.3048, hdg: sim.hdg || 0, pitch: sim.pitch || 0, bank: sim.bank || 0, ground: !!sim.onGround,
        gear: !!sim.onGround || ((sim.iasKt ?? 999) < 190 && (sim.altFt ?? 99999) < 6000) };
      if (!shown) shown = { ...target };
    }
    route = routePts || []; track = trackPts || [];
  }

  function frame(now) {
    if (dead) return;
    requestAnimationFrame(frame);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!target || !ships) return;
    const ship = target.gear ? ships.down : ships.up;
    const dt = Math.min(0.1, (now - t0) / 1000); t0 = now;
    const k = 1 - Math.exp(-dt * 2.2);
    shown.lat += (target.lat - shown.lat) * k; shown.lon += (target.lon - shown.lon) * k; shown.alt += (target.alt - shown.alt) * k;
    shown.hdg = lerpAngle(shown.hdg, target.hdg, k); shown.pitch += (target.pitch - shown.pitch) * k; shown.bank += (target.bank - shown.bank) * k;

    const [ox, oy] = merc(shown.lat, shown.lon);
    const sc = 1 / Math.cos(shown.lat * Math.PI / 180);         // mercator metres per real metre here
    const alt = shown.alt * sc;
    const hdg = shown.hdg * Math.PI / 180;
    const fwd = [Math.sin(hdg), Math.cos(hdg), 0], right = [Math.cos(hdg), -Math.sin(hdg), 0];
    // the aircraft is drawn larger than life when the camera is far away, as on a real moving map
    const size = ship.length * sc;
    const big = { chase: 1, side: 1, front: 1, cockpit: 1, wide: 6, top: 14, orbit: 3 }[mode];
    const D = size * big;
    const plane = [0, 0, alt];
    let eye, look = plane, up = [0, 0, 1];
    orbitA += dt * 0.15;
    switch (mode) {
      case 'chase': eye = [plane[0] - fwd[0] * D * 1.55 + right[0] * D * 0.35, plane[1] - fwd[1] * D * 1.55 + right[1] * D * 0.35, alt + D * 0.38]; look = [plane[0] + fwd[0] * D * 0.9, plane[1] + fwd[1] * D * 0.9, alt]; break;
      case 'wide': eye = [plane[0] - fwd[0] * D * 3.2, plane[1] - fwd[1] * D * 3.2, alt + D * 2.2]; look = [plane[0] + fwd[0] * D * 1.5, plane[1] + fwd[1] * D * 1.5, alt - D * 0.4]; break;
      case 'side': eye = [plane[0] + right[0] * D * 1.45 - fwd[0] * D * 0.35, plane[1] + right[1] * D * 1.45 - fwd[1] * D * 0.35, alt + D * 0.22]; break;
      case 'front': eye = [plane[0] + fwd[0] * D * 1.5 + right[0] * D * 0.45, plane[1] + fwd[1] * D * 1.5 + right[1] * D * 0.45, alt + D * 0.12]; break;
      case 'cockpit': eye = [plane[0] + fwd[0] * size * 0.62, plane[1] + fwd[1] * size * 0.62, alt + size * 0.06]; look = [plane[0] + fwd[0] * size * 30, plane[1] + fwd[1] * size * 30, alt - size * 3.5]; break;
      case 'top': eye = [plane[0] + 0.01, plane[1] - D * 0.02, alt + D * 7]; up = [0, 1, 0]; break;
      default: eye = [plane[0] + Math.cos(orbitA) * D * 1.7, plane[1] + Math.sin(orbitA) * D * 1.7, alt + D * 0.5];
    }
    const camH = Math.max(50, eye[2]);
    const horizon = Math.sqrt(2 * R * camH / sc) * sc + camH * 2;                 // how far to the horizon
    const proj = M.persp(55 * Math.PI / 180, w / h, Math.max(0.5, D * 0.02), Math.max(horizon * 1.5, 2e4));
    const view = M.look(eye, look, up);
    const vp = M.mul(proj, view);

    // sky and light from the sun
    const elev = sunElevation(shown.lat, shown.lon);
    const day = Math.max(0, Math.min(1, (elev + 6) / 14));
    const dusk = Math.max(0, 1 - Math.abs(elev - 1) / 8);
    const horizonC = [0.08 + 0.55 * day + 0.35 * dusk, 0.12 + 0.62 * day + 0.12 * dusk, 0.25 + 0.68 * day - 0.05 * dusk];
    container.style.setProperty('--sky-top', `rgb(${Math.round(255 * (0.01 + 0.13 * day))},${Math.round(255 * (0.03 + 0.38 * day))},${Math.round(255 * (0.09 + 0.72 * day))})`);
    container.style.setProperty('--sky-hz', `rgb(${horizonC.map(v => Math.round(255 * Math.min(1, v))).join(',')})`);
    const tint = [0.25 + 0.75 * day + 0.1 * dusk, 0.27 + 0.73 * day, 0.42 + 0.58 * day - 0.1 * dusk];

    // ---------------- ground tiles: a detailed patch under the camera, coarser rings out to the horizon
    gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
    const tp = P.tile; gl.useProgram(tp.p);
    gl.uniformMatrix4fv(tp.loc.mvp, false, vp); gl.uniform3fv(tp.loc.eye, eye);
    gl.uniform3fv(tp.loc.tint, tint); gl.uniform3fv(tp.loc.fogC, horizonC.map(v => Math.min(1, v))); gl.uniform1f(tp.loc.fogF, horizon * 0.55);
    gl.uniform3fv(tp.loc.base, [0.09, 0.15, 0.22]);
    gl.uniform1i(tp.loc.img, 0); gl.uniform1i(tp.loc.lab, 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, tileUv); gl.enableVertexAttribArray(tp.loc.a_uv); gl.vertexAttribPointer(tp.loc.a_uv, 2, gl.FLOAT, false, 0, 0);
    const ground = Math.max(80 * sc, Math.hypot(eye[2], 0));
    const zBase = Math.max(3, Math.min(15, Math.round(Math.log2(TAU * R / (ground * 1.1)))));
    const levels = [[zBase - 4, 5], [zBase - 2, 4], [zBase, 4]];
    const camX = ox + eye[0], camY = oy + eye[1];
    for (const [z0, n] of levels) {
      const z = Math.max(1, z0), cnt = 2 ** z, size = TAU * R / cnt;
      const cx = Math.floor((camX + Math.PI * R) / size), cy = Math.floor((Math.PI * R - camY) / size);
      const labels = z === Math.max(1, zBase) && z >= 4;
      for (let dy = -n; dy <= n; dy++) for (let dx = -n; dx <= n; dx++) {
        const tx = ((cx + dx) % cnt + cnt) % cnt, ty = cy + dy;
        if (ty < 0 || ty >= cnt) continue;
        const x0 = (cx + dx) * size - Math.PI * R - ox, y1 = Math.PI * R - ty * size - oy, x1 = x0 + size, y0 = y1 - size;
        const img = tex(IMAGERY(z, tx, ty)), lab = labels ? tex(LABELS(z, tx, ty)) : null;
        gl.bindBuffer(gl.ARRAY_BUFFER, tileBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y0, 0, x1, y1, 0, x0, y1, 0]), gl.STREAM_DRAW);
        gl.enableVertexAttribArray(tp.loc.a_p); gl.vertexAttribPointer(tp.loc.a_p, 3, gl.FLOAT, false, 0, 0);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, img); gl.uniform1f(tp.loc.hasImg, img ? 1 : 0);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, lab); gl.uniform1f(tp.loc.hasLab, lab ? 1 : 0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }
    pump();

    // ---------------- route (blue) and track flown (pink) as ribbons on the ground
    const lp = P.line; gl.useProgram(lp.p); gl.uniformMatrix4fv(lp.loc.mvp, false, vp);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const ribbon = (pts, zLift, col, widthK) => {
      if (pts.length < 2) return;
      const v = [];
      const ll = pts.map(p => { const m = merc(p[0], p[1]); return [m[0] - ox, m[1] - oy, (p[2] != null ? p[2] * 0.3048 * sc : 0) * zLift]; });
      for (let i = 0; i < ll.length - 1; i++) {
        const a = ll[i], b = ll[i + 1];
        const mid = [(a[0] + b[0]) / 2 - eye[0], (a[1] + b[1]) / 2 - eye[1], (a[2] + b[2]) / 2 - eye[2]];
        const wdt = Math.max(size * 0.05, Math.hypot(...mid) * widthK);
        const d = norm([b[0] - a[0], b[1] - a[1], 0]), nx = -d[1] * wdt, ny = d[0] * wdt;
        v.push(a[0] + nx, a[1] + ny, a[2], b[0] + nx, b[1] + ny, b[2], b[0] - nx, b[1] - ny, b[2], a[0] + nx, a[1] + ny, a[2], b[0] - nx, b[1] - ny, b[2], a[0] - nx, a[1] - ny, a[2]);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STREAM_DRAW);
      gl.enableVertexAttribArray(lp.loc.a_p); gl.vertexAttribPointer(lp.loc.a_p, 3, gl.FLOAT, false, 0, 0);
      gl.uniform4fv(lp.loc.col, col); gl.drawArrays(gl.TRIANGLES, 0, v.length / 3);
    };
    ribbon(route.map(p => [p[0], p[1], null]), 0, [0.43, 0.78, 1, 0.85], 0.0016);
    ribbon(track.map(p => [p[0], p[1], p[2]]).concat([[shown.lat, shown.lon, shown.alt / 0.3048]]), 1, [1, 0.37, 0.64, 0.95], 0.0012);
    gl.disable(gl.BLEND);

    // ---------------- the aircraft
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT);
    const mp = P.mesh; gl.useProgram(mp.p);
    const model = M.model(plane, hdg, shown.pitch * Math.PI / 180, shown.bank * Math.PI / 180, sc * big);
    gl.uniformMatrix4fv(mp.loc.mvp, false, M.mul(vp, model)); gl.uniformMatrix4fv(mp.loc.model, false, model);
    // the sun from its real bearing and elevation; at night a dim moonlight from above
    const ss = subsolar(), la1 = shown.lat * Math.PI / 180, la2 = ss.lat * Math.PI / 180, dl = (ss.lon - shown.lon) * Math.PI / 180;
    const az = Math.atan2(Math.sin(dl) * Math.cos(la2), Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dl));
    const el = Math.max(4, elev) * Math.PI / 180;
    const sunV = day > 0.05 ? [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)] : norm([0.3, 0.2, 1]);
    const warm = Math.max(0, Math.min(1, (elev - 1) / 14));
    const sunC = [1, 0.62 + 0.36 * warm, 0.38 + 0.56 * warm].map(v => v * (0.12 + 0.95 * day));
    const skyC = [0.1 + 0.42 * day + 0.1 * dusk, 0.13 + 0.52 * day, 0.22 + 0.62 * day];
    const gndC = [0.05 + 0.24 * day, 0.06 + 0.25 * day, 0.07 + 0.22 * day];
    gl.uniform3fv(mp.loc.sun, sunV); gl.uniform3fv(mp.loc.sunC, sunC); gl.uniform3fv(mp.loc.sky, skyC); gl.uniform3fv(mp.loc.gnd, gndC);
    gl.uniform1f(mp.loc.day, day); gl.uniform1f(mp.loc.t, now / 1000); gl.uniform3fv(mp.loc.eye, eye);
    for (const [b, a, n] of [[ship.p, mp.loc.a_p, 3], [ship.n, mp.loc.a_n, 3], [ship.c, mp.loc.a_c, 3], [ship.s, mp.loc.a_s, 1]]) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, n, gl.FLOAT, false, 0, 0); }
    gl.drawArrays(gl.TRIANGLES, 0, ship.count);
    for (const a of [mp.loc.a_n, mp.loc.a_c, mp.loc.a_s]) gl.disableVertexAttribArray(a);
  }
  requestAnimationFrame(frame);

  return {
    update,
    setAircraft,
    setMode(m) { mode = m; },
    get mode() { return mode; },
    dispose() { dead = true; for (const v of cache.values()) if (v.tex) gl.deleteTexture(v.tex); canvas.remove(); },
  };
}
