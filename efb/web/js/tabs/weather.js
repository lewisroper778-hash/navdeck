// Weather: the reports for your flight in plain English. Three sources: real world (Aviation Weather Center, with
// forecasts), VATSIM (the reports VATSIM pilots and controllers use) and In the sim (the wind, temperature and
// pressure at your aircraft, read from the simulator). Refresh fetches again now; it also updates every 10 minutes.
import { S, h, api, num, setS } from '../core.js';
import { decodeWx, visibility, category, runwayWind, tafLines, ceiling } from '../weather.js';

const COVER = { FEW: 'Few', SCT: 'Scattered', BKN: 'Broken', OVC: 'Overcast', VV: 'Sky obscured' };
const SOURCES = [['awc', 'Real world'], ['vatsim', 'VATSIM'], ['sim', 'In the sim']];
let data = {}, pick = '', loading = false, error = '', fetchedAt = 0, timer = null, search = '', extra = '';
const source = () => S.settings.wxSource || 'awc';

// A raw METAR (from VATSIM) read into the same shape as the Aviation Weather Center's reports.
export function parseMetar(raw) {
  if (!raw) return null;
  const m = { rawOb: raw, clouds: [] };
  const parts = raw.replace(/=$/, '').split(/\s+/);
  for (const p of parts.slice(1)) {
    if (p === 'RMK' || p === 'TEMPO' || p === 'BECMG' || p === 'NOSIG') break;
    let x;
    if ((x = /^(\d{2})(\d{2})(\d{2})Z$/.exec(p))) { const d = new Date(); d.setUTCDate(+x[1]); d.setUTCHours(+x[2], +x[3], 0, 0); m.obsTime = Math.floor(d.getTime() / 1000); }
    else if ((x = /^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)$/.exec(p))) { const k = x[4] === 'MPS' ? 1.944 : 1; m.wdir = x[1] === 'VRB' ? 'VRB' : +x[1]; m.wspd = Math.round(+x[2] * k); if (x[3]) m.wgst = Math.round(+x[3] * k); }
    else if (p === 'CAVOK') { m.visib = '10+'; }
    else if ((x = /^(\d{4})$/.exec(p)) && m.visib == null) { m.visib = +x[1] >= 9999 ? '10+' : +x[1] / 1609.34; }
    else if ((x = /^(\d+)(?:\/(\d))?SM$/.exec(p))) { m.visib = x[2] ? +x[1] / +x[2] : +x[1]; }
    else if ((x = /^(FEW|SCT|BKN|OVC|VV)(\d{3})/.exec(p))) m.clouds.push({ cover: x[1], base: +x[2] * 100 });
    else if ((x = /^(M?\d{2})\/(M?\d{2})?$/.exec(p))) { const t = v => (v ? (v.startsWith('M') ? -v.slice(1) : +v) : null); m.temp = t(x[1]); m.dewp = t(x[2]); }
    else if ((x = /^Q(\d{4})$/.exec(p))) m.altim = +x[1];
    else if ((x = /^A(\d{4})$/.exec(p))) m.altim = Math.round(+x[1] / 100 * 33.8639);
    else if (/^[-+]?(VC)?(MI|BC|PR|DR|BL|SH|TS|FZ)?(DZ|RA|SN|SG|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|SQ|FC|SS|DS|PO)+$/.test(p)) m.wxString = (m.wxString ? m.wxString + ' ' : '') + p;
  }
  return m;
}

const pad3 = d => String(d).padStart(3, '0');
const windText = m => (!m ? '--' : !m.wspd ? 'Calm' : `From ${m.wdir === 'VRB' ? 'variable directions' : pad3(m.wdir) + '°'} at ${m.wspd} kt${m.wgst ? `, gusting ${m.wgst}` : ''}`);
const short = m => (!m ? 'No report' : !m.wspd ? 'Calm' : `${m.wdir === 'VRB' ? 'Variable' : pad3(m.wdir) + '°'} at ${m.wspd} kt`);
function cloudText(m) {
  if (/CAVOK/.test(m.rawOb || '')) return 'No cloud below 5,000 ft, visibility 10 km or more (CAVOK)';
  const c = (m.clouds || []).filter(x => COVER[x.cover]);
  return c.length ? c.slice(0, 3).map(x => `${COVER[x.cover]} at ${num(x.base)} ft`).join(', ') : 'None of significance';
}
const catLabel = { VFR: ['Visual', 'good'], MVFR: ['Marginal', 'warn'], IFR: ['Instrument', 'bad'], LIFR: ['Low instrument', 'bad'] };
function badge(m) { if (!m) return null; const [c] = category(m); const [t, k] = catLabel[c]; return h('span', { class: 'tag ' + k }, t); }
function ago(sec) {
  if (!sec) return '';
  const min = Math.max(0, Math.round((Date.now() / 1000 - sec) / 60));
  return min < 60 ? `${min} minute${min === 1 ? '' : 's'} ago` : `${Math.floor(min / 60)} h ${min % 60} min ago`;
}

// TAF blocks: "From 06:00Z to 12:00Z" and "At times, 16:00Z to 20:00Z" with each block in plain words.
function tafBlocks(raw) {
  const z = (d, hh) => `${+d}${['th', 'st', 'nd', 'rd'][(+d % 10 > 3 || [11, 12, 13].includes(+d % 100)) ? 0 : +d % 10]} ${hh}:00Z`;
  return tafLines(raw).map((line, i) => {
    let head = i === 0 ? 'Forecast' : line.split(' ')[0];
    const per = /(\d{2})(\d{2})\/(\d{2})(\d{2})/.exec(line), fm = /^FM(\d{2})(\d{2})(\d{2})/.exec(line);
    if (per) head = (/^TEMPO|PROB\d{2} TEMPO/.test(line) ? 'At times, ' : /^BECMG/.test(line) ? 'Becoming, ' : /^PROB(\d{2})/.test(line) ? `${/^PROB(\d{2})/.exec(line)[1]}% chance, ` : 'From ') + `${z(per[1], per[2])} to ${z(per[3], per[4])}`;
    if (fm) head = `From ${z(fm[1], fm[2])}`;
    const m = parseMetar('XXXX ' + line.replace(/^(TAF\s+)?(AMD\s+|COR\s+)?([A-Z]{4}\s+)?(\d{6}Z\s+)?/, '').replace(/\d{4}\/\d{4}|FM\d{6}|TEMPO|BECMG|PROB\d{2}/g, ''));
    const bits = [m.wspd != null && ['Wind', windText(m).replace(/^From /, 'from ')], m.visib != null && ['Visibility', visibility(m.visib)?.text], m.wxString && ['Weather', decodeWx(m.wxString)], m.clouds.length && ['Cloud', cloudText(m).toLowerCase()]].filter(Boolean);
    return h('div', { class: 'wx-fc' }, h('b', null, head), h('div', null, bits.length ? bits.map(([k, v], j) => [j ? ', ' : '', h('span', null, k), ' ', v]) : 'No change'));
  });
}

// The compass with the airport's runways and the wind arrow.
function compass(runways, m, planned) {
  // one strip per runway: the end numbered 01-18 (the other end is labelled on the strip)
  const low = runways.filter(r => parseInt(r.id, 10) <= 18);
  const pairs = low.length ? low : runways;
  const cx = 150, cy = 108, R = 80;
  const ticks = Array.from({ length: 36 }, (_, i) => `<line x1="${cx}" y1="${cy - R}" x2="${cx}" y2="${cy - R + (i % 3 ? 5 : 9)}" transform="rotate(${i * 10} ${cx} ${cy})"/>`).join('');
  const off = (i, n) => (i - (n - 1) / 2) * 16;
  const strips = pairs.slice(0, 4).map((r, i, arr) => {
    const hdg = r.hdg ?? parseInt(r.id, 10) * 10, other = (parseInt(r.id, 10) > 18 ? parseInt(r.id, 10) - 18 : parseInt(r.id, 10) + 18);
    const suffix = { L: 'R', R: 'L', C: 'C' }[r.id.slice(-1)] || '';
    const recip = String(other).padStart(2, '0') + suffix;
    const on = [r.id, recip].includes(String(planned || '').toUpperCase());
    const o = off(i, arr.length);
    return `<g transform="rotate(${hdg} ${cx} ${cy})"><rect x="${cx - 3 + o}" y="${cy - 56}" width="6" height="112" rx="1.5" class="wr-strip${on ? ' on' : ''}"/>
      <text x="${cx + o}" y="${cy + 70}" text-anchor="middle" class="wr-id${on ? ' on' : ''}" transform="rotate(${-hdg} ${cx + o} ${cy + 70})">${r.id}</text>
      <text x="${cx + o}" y="${cy - 62}" text-anchor="middle" class="wr-id${on ? ' on' : ''}" transform="rotate(${-hdg} ${cx + o} ${cy - 62})">${recip}</text></g>`;
  }).join('');
  const arrow = m && m.wspd && m.wdir !== 'VRB' ? `<g transform="rotate(${m.wdir} ${cx} ${cy})"><line x1="${cx}" y1="${cy - R + 4}" x2="${cx}" y2="${cy - R + 40}" class="wr-arrow"/><path d="M${cx - 6} ${cy - R + 34} L${cx} ${cy - R + 44} L${cx + 6} ${cy - R + 34}z" class="wr-head"/></g>` : '';
  return `<svg viewBox="0 -2 300 230" class="wr-compass"><circle cx="${cx}" cy="${cy}" r="${R}" class="wr-ring"/><g class="wr-ticks">${ticks}</g>
    <g class="wr-nesw"><text x="${cx}" y="${cy - R - 8}">N</text><text x="${cx + R + 12}" y="${cy + 4}">E</text><text x="${cx}" y="${cy + R + 16}">S</text><text x="${cx - R - 12}" y="${cy + 4}">W</text></g>
    ${strips}${arrow}<text x="${cx}" y="224" text-anchor="middle" class="wr-cap">${m ? 'Wind ' + short(m) : 'No wind report'}</text></svg>`;
}

function runwayTable(runways, m, planned) {
  if (!runways.length) return h('p', { class: 'empty' }, 'No runway data for this airport.');
  const rows = runways.map(r => ({ r, w: m ? runwayWind(r.hdg, m.wdir, m.wspd, m.wgst) : null }));
  const best = m && m.wspd ? [...rows].sort((a, b) => b.w.head - a.w.head)[0]?.r.id : null;
  return h('table', { class: 'tbl wr-tbl' }, h('thead', null, h('tr', null, h('th', null, 'Runway'), h('th', { class: 'r' }, 'Length'), h('th', { class: 'r' }, 'Head'), h('th', { class: 'r' }, 'Cross'))),
    h('tbody', null, rows.map(({ r, w }) => h('tr', { class: r.id === String(planned || '').toUpperCase() ? 'plan' : '' },
      h('td', null, h('b', null, r.id), r.id === String(planned || '').toUpperCase() && h('span', { class: 'tag warn' }, 'Your plan'), r.id === best && h('span', { class: 'tag good' }, 'Into wind')),
      h('td', { class: 'r' }, r.lengthM ? num(r.lengthM * 3.28084) + ' ft' : '--'),
      h('td', { class: 'r' + (w && w.head < 0 ? ' warn' : '') }, !w ? '--' : w.variable ? 'Variable' : w.head < 0 ? `${-w.head} kt tail` : `${w.head} kt`),
      h('td', { class: 'r' }, !w ? '--' : w.cross ? `${w.cross} kt ${w.from}` : '0 kt')))));
}

function simReport() {
  const s = S.sim;
  if (!s.connected) return null;
  return { rawOb: '', wdir: Number.isFinite(s.windDir) ? Math.round(s.windDir) : null, wspd: Number.isFinite(s.windKt) ? Math.round(s.windKt) : 0, temp: s.oatC, altim: s.qnhHpa, clouds: [], sim: true };
}

function airports() {
  const f = S.flight;
  const list = [['Departure', f.dep, f.depName, f.depRwy], ['Arrival', f.diversion?.to || f.arr, f.diversion ? '' : f.arrName, f.diversion ? null : f.arrRwy], ['Alternate', f.altn, f.altnName, null]].filter(a => a[1]);
  if (extra && !list.some(a => a[1] === extra)) list.push(['Search', extra, '', null]);
  return list;
}

async function load(el, fresh = false) {
  const ids = airports().map(a => a[1]);
  if (!ids.length || source() === 'sim') { render(el); return; }
  loading = true; error = ''; render(el);
  try {
    const d = await api(`/api/weather?ids=${encodeURIComponent(ids.join(','))}${fresh ? '&fresh=1' : ''}${source() === 'vatsim' ? '&source=vatsim' : ''}`);
    data = {};
    for (const [id, a] of Object.entries(d.airports || {})) data[id] = { metar: a.metar || parseMetar(a.raw), taf: a.taf, runways: a.runways || [] };
    fetchedAt = Date.now();
  } catch (e) {
    error = (source() === 'vatsim' ? 'VATSIM weather is not reachable right now.' : 'The Aviation Weather Center is not reachable right now.') + ' Try the other source, or Refresh in a minute.';
  }
  loading = false;
  if (el.isConnected) render(el);
}

function render(el) {
  const list = airports();
  if (!pick || !list.some(a => a[1] === pick)) pick = list[0]?.[1] || '';
  const src = source();
  const sim = src === 'sim' ? simReport() : null;
  const rep = id => (src === 'sim' ? (S.flight.dep ? sim : null) : data[id]?.metar || null);
  const cur = list.find(a => a[1] === pick);
  const a = pick ? data[pick] : null;
  const m = src === 'sim' ? sim : a?.metar;
  const seg = h('div', { class: 'seg' }, SOURCES.map(([k, l]) => h('button', { class: k === src ? 'on' : '', onclick: () => { setS(['wxSource'], k); S.settings.wxSource = k; data = {}; load(el, true); } }, l)));
  const searchBox = h('input', { class: 'input wx-search', type: 'search', placeholder: 'Airport code', value: search, maxlength: 4,
    onkeydown: e => { if (e.key === 'Enter' && /^[A-Za-z0-9]{4}$/.test(e.target.value.trim())) { search = e.target.value.trim().toUpperCase(); extra = search; pick = search; load(el); } } });
  const updated = fetchedAt ? Math.round((Date.now() - fetchedAt) / 60000) : null;
  el.replaceChildren(
    h('div', { class: 'page-head' }, h('h2', null, 'Weather'), h('span', { class: 'spacer' }), seg,
      h('button', { class: 'btn', disabled: loading, onclick: () => load(el, true) }, loading ? 'Updating…' : 'Refresh'), searchBox,
      h('p', { class: 'sub' }, src === 'sim' ? 'The weather at your aircraft, read from the simulator.' : 'Reports and forecasts for your flight, in plain English.',
        src !== 'sim' && updated != null && h('span', { class: 'wx-upd' }, ` Updated ${updated < 1 ? 'just now' : updated + ' min ago'}.`))),
    error && h('div', { class: 'banner warn' }, error),
    !list.length ? h('div', { class: 'card empty' }, 'Load a flight plan, or type an airport code in the search box.') : [
      h('div', { class: 'wx-apts' }, list.map(([kind, id, name]) => {
        const r = rep(id);
        return h('button', { class: 'card wx-card' + (id === pick ? ' sel' : ''), onclick: () => { pick = id; render(el); } },
          h('div', { class: 'sb-apt-top' }, h('span', null, kind), src !== 'sim' && badge(r)),
          h('div', { class: 'sb-apt-mid' }, h('b', null, id), h('b', { class: 'v' }, r?.temp != null ? Math.round(r.temp) + '°' : '--')),
          h('div', { class: 'wx-cardfoot' }, h('small', { class: 'muted' }, name || ''), h('small', { class: 'muted' }, src === 'sim' ? '' : r ? (ceiling(r.clouds) != null && ceiling(r.clouds) < 3000 ? cloudText(r) : short(r)) : (loading ? 'Loading…' : 'No report'))));
      })),
      src === 'sim' && !S.sim.connected ? h('div', { class: 'card empty' }, 'Connect the simulator to see the weather at your aircraft.') :
      h('div', { class: 'wx-main' },
        h('div', { class: 'card' },
          h('h3', null, src === 'sim' ? 'At your aircraft' : (cur?.[2] || pick), src !== 'sim' && h('small', null, ' now'), h('span', { class: 'spacer' }), src !== 'sim' && m && badge(m).cloneNode(true)),
          !m ? h('p', { class: 'empty' }, loading ? 'Getting the latest report…' : 'No report for this airport right now.') : [
            m.rawOb && h('div', { class: 'wx-raw2' }, m.rawOb),
            h('dl', { class: 'wx-dl' },
              h('dt', null, 'Wind'), h('dd', null, windText(m)),
              !m.sim && [h('dt', null, 'Visibility'), h('dd', null, visibility(m.visib)?.text || '--')],
              m.wxString && [h('dt', null, 'Weather'), h('dd', null, decodeWx(m.wxString).replace(/^./, c => c.toUpperCase()))],
              h('dt', null, 'Temperature'), h('dd', null, m.temp != null ? `${Math.round(m.temp)} °C${m.dewp != null ? `, dew point ${Math.round(m.dewp)} °C` : ''}` : '--'),
              h('dt', null, 'Pressure'), h('dd', null, m.altim != null ? `${Math.round(m.altim)} hPa (${(m.altim * 0.02953).toFixed(2)} inHg)` : '--'),
              !m.sim && [h('dt', null, 'Cloud'), h('dd', null, cloudText(m))]),
            !m.sim && h('p', { class: 'wx-src' }, `${m.obsTime ? 'Observed ' + ago(m.obsTime) + '. ' : ''}Source: ${src === 'vatsim' ? 'VATSIM' : 'Aviation Weather Center'}.`)],
          a?.taf && src === 'awc' && [h('h3', { class: 'wx-fch' }, 'Forecast'), h('div', { class: 'wx-raw2' }, tafLines(a.taf.rawTAF).join(' ')), tafBlocks(a.taf.rawTAF)],
          src === 'vatsim' && h('p', { class: 'wx-src' }, 'VATSIM gives current reports only. Switch to Real world for the forecast.')),
        h('div', { class: 'card' }, h('h3', null, 'Wind on the runways', h('span', { class: 'spacer' }), h('small', null, pick)),
          h('div', { class: 'wr-box', html: compass(a?.runways || [], m, cur?.[3]) }),
          runwayTable(a?.runways || [], m, cur?.[3])))]);
}

export default {
  deps: ['flight'],
  render(el) {
    render(el);
    if (!fetchedAt || Date.now() - fetchedAt > 10 * 60000 || !Object.keys(data).length) load(el);
    clearInterval(timer);
    timer = setInterval(() => { if (el.isConnected) load(el); else clearInterval(timer); }, 10 * 60000);
  },
  live() { if (source() === 'sim') { const el = document.getElementById('view'); if (el && !el.contains(document.activeElement)) render(el); } },
};
