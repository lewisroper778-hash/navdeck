// Weather briefing for the flight: METAR and TAF for departure, arrival and alternate, decoded into plain words,
// with the wind on the runway (headwind, crosswind, tailwind) against the aircraft's typical crosswind limit.
// Data from the Aviation Weather Center (aviationweather.gov), fetched by the PC and cached for 10 minutes.
import { S, h, api, num } from './core.js';
import { flapFamily } from './flaps.js';

let cache = { key: '', at: 0, data: null, error: '' };
let loading = null;

const WX = {
  TS: 'thunderstorm', SH: 'showers', FZ: 'freezing', BL: 'blowing', DR: 'drifting', MI: 'shallow', BC: 'patches of', PR: 'partial', VC: 'nearby',
  RA: 'rain', DZ: 'drizzle', SN: 'snow', SG: 'snow grains', PL: 'ice pellets', GR: 'hail', GS: 'small hail', UP: 'precipitation',
  FG: 'fog', BR: 'mist', HZ: 'haze', FU: 'smoke', DU: 'dust', SA: 'sand', VA: 'volcanic ash', SQ: 'squalls', FC: 'funnel cloud', SS: 'sandstorm', DS: 'duststorm', PO: 'dust whirls',
};
const COVER = { FEW: 'few', SCT: 'scattered', BKN: 'broken', OVC: 'overcast', OVX: 'sky obscured', VV: 'vertical visibility' };

export function decodeWx(code) {
  if (!code) return '';
  return code.split(' ').map(w => {
    let m = w, out = [];
    if (m.startsWith('+')) { out.push('heavy'); m = m.slice(1); } else if (m.startsWith('-')) { out.push('light'); m = m.slice(1); }
    for (let i = 0; i < m.length; i += 2) out.push(WX[m.slice(i, i + 2)] || m.slice(i, i + 2));
    return out.join(' ');
  }).join(', ');
}

// Visibility from statute miles to metres (as used outside the US)
export function visibility(v) {
  if (v == null || v === '') return null;
  const sm = typeof v === 'string' ? parseFloat(v.replace('+', '')) : v;
  if (!Number.isFinite(sm)) return null;
  const m = sm * 1609.34;
  return { metres: m, text: m >= 9999 || String(v).includes('+') ? '10 km or more' : m >= 5000 ? `${Math.round(m / 1000)} km` : `${num(Math.round(m / 100) * 100)} m` };
}

export function ceiling(clouds) {
  const c = (clouds || []).filter(x => ['BKN', 'OVC', 'OVX', 'VV'].includes(x.cover) && x.base != null).sort((a, b) => a.base - b.base)[0];
  return c ? c.base : null;
}

// VFR / MVFR / IFR / LIFR from ceiling and visibility
export function category(m) {
  const vis = visibility(m.visib)?.metres ?? 99999, ceil = ceiling(m.clouds) ?? 99999;
  if (ceil < 500 || vis < 1600) return ['LIFR', 'bad'];
  if (ceil < 1000 || vis < 4800) return ['IFR', 'bad'];
  if (ceil <= 3000 || vis <= 8000) return ['MVFR', 'warn'];
  return ['VFR', 'good'];
}

// Wind on a runway: headwind (negative = tailwind) and crosswind, for the steady wind and the gusts
export function runwayWind(rwyHdg, wdir, wspd, wgst) {
  if (wdir === 'VRB' || wdir == null || !wspd) return { head: 0, cross: 0, crossGust: wgst || 0, variable: wdir === 'VRB' && wspd > 0 };
  const a = ((wdir - rwyHdg) * Math.PI) / 180;
  return { head: Math.round(Math.cos(a) * wspd), cross: Math.round(Math.abs(Math.sin(a) * wspd)), crossGust: Math.round(Math.abs(Math.sin(a) * (wgst || wspd))), from: Math.sin(a) >= 0 ? 'right' : 'left' };
}

// The runway to brief: the planned one if the plan has it, otherwise the one with the most headwind.
export function pickRunway(runways, planned, m) {
  if (!runways?.length) return null;
  const want = String(planned || '').toUpperCase().replace(/^RW/, '');
  const p = want && runways.find(r => r.id.toUpperCase() === want);
  if (p) return { ...p, planned: true };
  if (!m || m.wdir === 'VRB' || !m.wspd) return [...runways].sort((a, b) => b.lengthM - a.lengthM)[0];
  return [...runways].sort((a, b) => runwayWind(b.hdg, m.wdir, m.wspd).head - runwayWind(a.hdg, m.wdir, m.wspd).head)[0];
}

function windText(m) {
  if (!m) return '--';
  if (!m.wspd) return 'Calm';
  const dir = m.wdir === 'VRB' ? 'Variable' : String(m.wdir).padStart(3, '0') + '°';
  return `${dir} at ${m.wspd} kt${m.wgst ? `, gusting ${m.wgst}` : ''}`;
}

function cloudText(m) {
  if (!m) return '--';
  if (/CAVOK/.test(m.rawOb || '')) return 'CAVOK: no significant cloud';
  const c = (m.clouds || []).filter(x => x.cover && x.cover !== 'CLR' && x.cover !== 'CAVOK' && x.cover !== 'SKC' && x.cover !== 'NSC');
  if (!c.length) return 'No significant cloud';
  return c.slice(0, 3).map(x => `${COVER[x.cover] || x.cover} ${x.base != null ? num(x.base) + ' ft' : ''}`.trim()).join(', ');
}

// TAF text with each change group on its own line
export function tafLines(raw) {
  if (!raw) return [];
  return raw.replace(/\s+/g, ' ').replace(/ (FM\d{6}|BECMG|TEMPO|PROB\d{2}(?: TEMPO)?)/g, '\n$1').split('\n').map(x => x.trim()).filter(Boolean);
}

function airportBlock(role, icao, a, planned) {
  const m = a?.metar, t = a?.taf;
  const fam = flapFamily(S.flight.type);
  if (!m && !t) return h('div', { class: 'wx-apt' }, h('div', { class: 'wx-head' }, h('small', null, role), h('b', null, icao)), h('p', { class: 'muted' }, 'No weather report for this airport right now.'));
  const cat = m ? category(m) : null;
  const rwy = pickRunway(a?.runways, planned, m);
  const w = rwy && m ? runwayWind(rwy.hdg, m.wdir, m.wspd, m.wgst) : null;
  const overX = w && w.crossGust > fam.xw;
  const tail = w && w.head < -10;
  const vis = m ? visibility(m.visib) : null;
  const wx = m ? decodeWx(m.wxString) : '';
  const fact = (label, value, cls = '') => h('div', null, h('span', null, label), h('b', { class: cls }, value));
  return h('div', { class: 'wx-apt' },
    h('div', { class: 'wx-head' },
      h('small', null, role), h('b', null, icao),
      cat && h('span', { class: 'tag ' + cat[1] }, cat[0]),
      h('span', { class: 'spacer' }),
      m?.obsTime && h('small', { class: 'muted' }, `Observed ${new Date(m.obsTime * 1000).toISOString().slice(11, 16)}z`)),
    m && h('div', { class: 'wx-facts' },
      fact('Wind', windText(m)),
      fact('Visibility', vis ? vis.text : '--'),
      fact('Cloud', cloudText(m)),
      fact('Weather', wx ? wx[0].toUpperCase() + wx.slice(1) : 'Nothing significant', /thunder|freezing|heavy|hail/.test(wx) ? 'bad' : ''),
      fact('Temperature', m.temp != null ? `${Math.round(m.temp)}°C, dew point ${m.dewp != null ? Math.round(m.dewp) + '°C' : '--'}` : '--'),
      fact('QNH', m.altim != null ? `${Math.round(m.altim)} hPa` : '--')),
    rwy && m && h('div', { class: 'wx-rwy' + (overX ? ' bad' : tail ? ' warn' : '') },
      h('b', null, `Runway ${rwy.id}`), h('small', null, rwy.planned ? 'planned' : 'best for the wind'),
      w.variable ? h('span', null, `Wind variable at ${m.wspd} kt`)
        : h('span', null, `${w.head >= 0 ? 'Headwind ' + w.head : 'Tailwind ' + -w.head} kt  ·  crosswind ${w.cross} kt${m.wgst ? ` (gusts ${w.crossGust})` : ''}${w.cross ? ' from the ' + w.from : ''}`),
      h('span', { class: 'wx-limit' }, overX ? `Above the ${fam.xw} kt typical limit for this aircraft` : tail ? 'Tailwind above 10 kt' : `Within the ${fam.xw} kt typical limit`)),
    m && h('div', { class: 'wx-raw mono' }, m.rawOb),
    t && h('details', { class: 'wx-taf' }, h('summary', null, 'Forecast (TAF)'), h('div', { class: 'wx-raw mono' }, tafLines(t.rawTAF).map(l => h('div', null, l)))));
}

function render(el) {
  const f = S.flight;
  const list = [['Departure', f.dep, f.depRwy], ['Arrival', f.diversion?.to || f.arr, f.diversion ? null : f.arrRwy], ['Alternate', f.altn, null]].filter(x => x[1]);
  el.replaceChildren(
    cache.error && !cache.data ? h('p', { class: 'muted' }, cache.error)
      : !cache.data ? h('p', { class: 'muted' }, 'Getting the latest weather…')
        : h('div', { class: 'wx-grid' }, list.map(([role, icao, rwy]) => airportBlock(role, icao, cache.data.airports?.[icao], rwy))),
    h('div', { class: 'wx-foot' },
      h('small', { class: 'muted' }, cache.data ? `Aviation Weather Center, updated ${new Date(cache.at).toISOString().slice(11, 16)}z. Crosswind limits are typical values for the simulator.` : ''),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn small', onclick: () => refresh(el, true) }, 'Refresh')));
}

async function refresh(el, force = false) {
  const f = S.flight;
  const ids = [f.dep, f.diversion?.to || f.arr, f.altn].filter(Boolean);
  const key = ids.join(',');
  if (!key) return;
  if (!force && cache.key === key && Date.now() - cache.at < 10 * 60000 && cache.data) { render(el); return; }
  if (!loading) {
    loading = api('/api/weather?ids=' + encodeURIComponent(key))
      .then(d => { cache = { key, at: Date.now(), data: d, error: '' }; })
      .catch(e => { cache = { key, at: Date.now(), data: cache.key === key ? cache.data : null, error: e.message || 'The weather is not available right now.' }; })
      .finally(() => { loading = null; });
  }
  render(el);
  await loading;
  const live = document.getElementById('wx-card');
  if (live) render(live.querySelector('.wx-body'));
}

export function weatherCard() {
  const body = h('div', { class: 'wx-body' });
  const card = h('div', { class: 'card c12', id: 'wx-card' }, h('h3', null, 'Weather briefing'), body);
  queueMicrotask(() => refresh(body));
  return card;
}
