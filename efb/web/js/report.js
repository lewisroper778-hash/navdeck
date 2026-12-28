// Journey log: A4 landscape, page by page, laid out like airline flight paperwork.
// Used for the on-screen Journey log, the PDF export and the journey log posted to Discord.
//
//   1  Flight summary         route, block times, key figures, flight details, crew
//   2  Load and fuel          mass and balance, fuel plan against actual, schedule, delays, signatures
//   3+ Navigation log         the waypoints on their own page(s)
//   .  Landing                touchdown, go-arounds, fuel checks
//   .  Occurrences            aircraft faults, safety reports, diversion (only when there are any)
//   .  Ground handling        GSX receipts and airport charges (only when there are any)
//   .  Commander's certification   movement messages and the PIC signature
import { S, h, api, loadState, useFlight, fmtT, fmtDate, fmtDur, fmtW, fmtSignedW, fmtVol, fmtAlt, diffMs, num, wUnit } from './core.js';
import { drawTouchdown, lateralText, rateRating } from './widgets.js';
import { navTimes } from './tabs/navlog.js';
import { loadFigures } from './tabs/loads.js';
import { SPECIAL_CODES } from './data.js';
import { airlinesReady, airlineOf, airlineLogoImg } from './airlines.js';
import { flapsText } from './flaps.js';
import { approachSvg } from './approach.js';
import { passengerScore, economics, onTime, starsText, money, delayText } from './scores.js';

const q = new URLSearchParams(location.search);
// The journey log follows the app: dark when the EFB is in dark mode (Settings can keep it always light or always dark).
let DARK = false;
function pickTheme() {
  const st = S.settings || {};
  const forced = q.get('theme') || (st.logTheme && st.logTheme !== 'app' ? st.logTheme : '');
  let dark = forced ? forced === 'dark' : st.theme !== 'day';
  if (!forced && st.theme === 'auto') { const hr = new Date().getHours(); dark = !(hr >= 7 && hr < 19); }
  DARK = dark;
  document.documentElement.classList.toggle('dark', dark);
}

const cell = (label, value, small, cls = '') => h('div', null, h('span', { class: 'lbl' }, label), h('b', { class: cls }, value ?? '--'), small ? h('small', null, small) : null);
const tbl = (heads, rows, foot) => h('table', null,
  h('thead', null, h('tr', null, heads.map(x => h('th', { class: x.startsWith('#') ? 'num' : '' }, x.replace(/^#/, ''))))),
  h('tbody', null, rows, foot));
const td = (v, cls) => h('td', { class: cls || '' }, v);
const block = (title, ...kids) => h('div', { class: 'blk' }, h('h2', null, title), ...kids);
const z = iso => (iso ? fmtT(iso) + 'z' : '--:--');
const plan = min => (min != null ? fmtDur(min * 60000) : '--');
const toWr = kg => Math.round(Number(fmtW(kg, false).replace(/[^\d.-]/g, '')) / 10) * 10;
const PLANE = '<svg viewBox="0 0 24 24"><path d="M21 12l-7-2-4-7H8l2 7-5 1-2-2H2l1 3-1 3h1l2-2 5 1-2 7h2l4-7z"/></svg>';

function build() {
  const f = S.flight, t = f.times, fu = f.fuel, st = S.settings;
  const airline = airlineOf(f);
  const profile = (st.profiles || []).find(p => p.id === f.profile) || (st.profiles || []).find(p => p.icao && p.icao.toUpperCase() === (airline?.icao || ''));
  if (profile?.color) {
    document.documentElement.style.setProperty('--brand', profile.color);
    const [r, g, b] = [1, 3, 5].map(i => parseInt(profile.color.slice(i, i + 2), 16));
    document.documentElement.style.setProperty('--brand-soft', `rgba(${r}, ${g}, ${b}, .08)`);
  }
  const company = profile?.name || airline?.name || st.company || 'NAVDECK';
  const fno = f.flightNo || f.callsign || '----';
  const date = fmtDate(t.out || t.off || t.std || f.created);
  const arr = f.diversion ? f.diversion.to : (f.arr || '----');
  const pic = f.closed?.name || f.crew.find(c => c.role === 'PIC')?.name || st.picName || '--';
  const sheets = [];

  // one sheet: header with the airline and the flight, the page title, the contents, and the footer
  const sheet = (title, sub, ...content) => {
    const first = !sheets.length;
    const el = h('section', { class: 'sheet', 'data-title': title },
      h('header', { class: 'head' + (first ? ' band' : '') },
        h('div', { class: 'who' }, first ? airlineLogoImg(f, profile, st, h) : airlineLogoImg(f, profile, st, h),
          h('div', { class: 'name' }, h('b', null, company), h('small', null, 'Journey log'))),
        h('div', { class: 'title' }, h('b', null, title), sub && h('small', null, sub)),
        h('div', { class: 'ids' },
          h('div', null, h('span', null, 'Flight'), h('b', null, fno)),
          h('div', null, h('span', null, 'Date'), h('b', null, date || '--')),
          h('div', null, h('span', null, 'Sector'), h('b', null, `${f.dep || '----'}-${arr}`)),
          h('div', null, h('span', null, 'Reg'), h('b', null, f.reg || '--')))),
      h('div', { class: 'body' }, ...content),
      h('footer', { class: 'foot' },
        h('span', null, `NAVDECK EFB  ·  Electronic journey log  ·  Ref JL-${String(f.id || '').slice(0, 8).toUpperCase()}`),
        h('span', { class: 'mid ' + (f.closed ? 'ok' : 'draft') }, f.closed ? 'Signed and closed' : 'Draft, not signed'),
        h('span', { class: 'pg' })));
    // only the first page's logo counts as "the" airline logo (smaller copies on the other pages)
    if (!first) el.querySelector('.head img')?.classList.remove('airline');
    sheets.push(el);
    return el;
  };

  // ------------------------------------------------------------------ 1. flight summary
  const burn = fu.out != null && fu.in != null ? fu.out - fu.in : null;
  const fuelDiff = fu.in != null && fu.planLanding != null ? fu.in - fu.planLanding : null;
  const blockMs = diffMs(t.out, t.in), airMs = diffMs(t.off, t.on);
  const rate = f.landing?.rate;
  const rateCls = rate == null ? '' : rate < 250 ? 'good' : rate < 600 ? 'warn' : 'bad';
  const linked = Object.values(S.safety?.reports || {}).filter(r => r.flight?.id === f.id);
  const faults = f.faults || [];
  sheet('Flight summary', `${f.depName || f.dep || ''}${f.arrName || f.arr ? ' to ' + (f.diversion ? f.diversion.to : f.arrName || f.arr) : ''}`,
    h('div', { class: 'route' },
      h('div', { class: 'apt' }, h('b', null, f.dep || '----'), h('span', null, f.depName || 'Departure')),
      h('div', { class: 'path', html: PLANE }, h('small', null, [f.type, f.cruiseFl, f.distanceNm ? num(f.distanceNm) + ' nm' : ''].filter(Boolean).join('  ·  '))),
      h('div', { class: 'apt to' }, h('b', null, arr), h('span', null, f.diversion ? `Diverted, planned ${f.arr}` : f.arrName || 'Arrival'))),
    h('div', { class: 'cols c64' },
      h('div', { class: 'blk' },
        h('h2', null, 'Block times (UTC)'),
        tbl(['', '#Scheduled', '#Actual', '#Fuel on board', '#Used'], [
          ['Off blocks', t.std, t.out, fu.out], ['Take-off', null, t.off, fu.off], ['Landing', null, t.on, fu.on], ['On blocks', t.sta, t.in, fu.in],
        ].map(([n, sched, act, fob], i) => h('tr', null, td(h('b', null, n)), td(sched ? z(sched) : '', 'num muted'), td(z(act), 'num'), td(fmtW(fob), 'num'),
          td(i && fu.out != null && fob != null ? fmtW(fu.out - fob) : '', 'num muted'))))),
      block('Flight details', h('div', { class: 'form f2' },
        cell('Airline', airline ? `${airline.name}${airline.iata || airline.icao ? ' (' + [airline.iata, airline.icao].filter(Boolean).join(' / ') + ')' : ''}` : company),
        cell('Aircraft', [f.type, f.reg].filter(Boolean).join('  ') || '--'),
        cell('Flaps', flapsText(f) || '--'),
        cell('Alternate', f.altn || '--'),
        cell('Pilot in command', pic),
        cell('Crew', f.crew.length ? `${f.crew.length} on board` : '--', f.crew.filter(c => c.role !== 'PIC').slice(0, 3).map(c => `${c.role} ${c.name}`).join(', '))))),
    h('div', { class: 'kpis' },
      h('div', { class: 'kpi' }, h('span', { class: 'lbl' }, 'Block time'), h('b', null, fmtDur(blockMs)), h('small', null, 'Plan ' + plan(t.planBlockMin))),
      h('div', { class: 'kpi' }, h('span', { class: 'lbl' }, 'Flight time'), h('b', null, fmtDur(airMs)), h('small', null, 'Plan ' + plan(t.planAirMin))),
      h('div', { class: 'kpi' }, h('span', { class: 'lbl' }, 'Fuel burned'), h('b', null, fmtW(burn)), h('small', null, 'Plan trip ' + fmtW(fu.planTrip))),
      h('div', { class: 'kpi ' + (fuelDiff == null ? '' : fuelDiff >= 0 ? 'good' : 'bad') }, h('span', { class: 'lbl' }, 'Arrival fuel vs plan'), h('b', null, fuelDiff == null ? '--' : fmtSignedW(fuelDiff) + ' ' + wUnit()), h('small', null, 'On blocks ' + fmtW(fu.in))),
      h('div', { class: 'kpi ' + rateCls }, h('span', { class: 'lbl' }, 'Landing rate'), h('b', null, rate != null ? num(rate) + ' fpm' : '--'), h('small', null, rateRating(rate) || 'At touchdown'))),
    block('Remarks', h('div', { class: 'flags' },
      h('span', { class: 'flag ' + (f.goArounds.length ? 'warn' : 'good') }, f.goArounds.length ? `${f.goArounds.length} go-around / touch-and-go` : 'No go-arounds'),
      h('span', { class: 'flag ' + (f.diversion ? 'bad' : 'good') }, f.diversion ? 'Diverted to ' + f.diversion.to : 'No diversion'),
      h('span', { class: 'flag ' + (faults.length ? 'warn' : 'good') }, faults.length ? `${faults.length} aircraft fault${faults.length > 1 ? 's' : ''}` : 'No aircraft faults'),
      h('span', { class: 'flag ' + (linked.length ? 'warn' : 'good') }, linked.length ? `${linked.length} safety report${linked.length > 1 ? 's' : ''}` : 'No safety reports'),
      h('span', { class: 'flag ' + (f.occ.delays.length ? 'warn' : 'good') }, f.occ.delays.length ? `Delay ${f.occ.delays.reduce((a, d) => a + d.minutes, 0)} min` : 'No delays'))));

  // ------------------------------------------------------------------ 2. load and fuel
  const g = loadFigures(f), ld = f.load;
  const mass = (label, kg, max) => h('tr', null, td(h('b', null, label)), td(fmtW(kg, false), 'num'), td(max != null ? fmtW(max, false) : '', 'num muted'),
    td(max != null && kg != null ? fmtSignedW(max - kg) : '', 'num ' + (max != null && kg != null ? (max - kg >= 0 ? 'good' : 'bad') : '')));
  const specials = ld ? Object.entries(ld.specials.reduce((a, x) => { a[x.code] = (a[x.code] || 0) + 1; return a; }, {})) : [];
  const sigs = ld ? [['Load sheet', ld.sheetSig], ['LID', ld.lidSig]].filter(x => x[1]) : [];
  const fuelRow = (label, planKg, actKg) => h('tr', null, td(h('b', null, label)), td(fmtW(planKg, false), 'num muted'), td(fmtW(actKg, false), 'num'),
    td(planKg != null && actKg != null ? fmtSignedW(actKg - planKg) : '', 'num'));
  sheet('Load and fuel', `Mass and balance, fuel and schedule  ·  weights in ${wUnit()}`,
    h('div', { class: 'cols c2' },
      h('div', { class: 'blk' },
        h('h2', null, `Load sheet${ld ? ', edition ' + ld.edition : ''}`),
        g ? [tbl(['', `#Actual ${wUnit()}`, '#Maximum', '#Margin'], [
          mass('Zero fuel mass', g.zfw, g.maxZfw), mass('Take-off mass', g.tow, g.maxTow), mass('Landing mass', g.ldw, g.maxLdw), mass('Traffic load', g.payload, null)]),
        h('div', { class: 'form f4', style: { marginTop: '3mm' } },
          cell('Passengers', String(g.pax), g.jump ? `+ ${g.jump} jumpseat` : null), cell('Bags', String(g.bags), fmtW(g.bagKg)),
          cell('Cargo', fmtW(ld.cargo)), cell('Holds', ld.holds ? ld.holds.map(x => `${x.name.replace(/^Hold\s*/i, 'H')} ${num(toWr(x.kg))}`).join('  ') : '--', null, 'wrap')),
        specials.length ? h('p', { class: 'note', style: { margin: '2.5mm 0 0' } }, 'Special handling: ' + specials.map(([c, k]) => `${k} ${c}${SPECIAL_CODES.find(s => s.code === c) ? ' (' + SPECIAL_CODES.find(s => s.code === c).text + ')' : ''}`).join(', ')) : null]
          : h('div', { class: 'none' }, 'No load sheet was issued for this flight.'),
        sigs.length ? h('div', { class: 'sigs', style: { marginTop: '4mm' } }, sigs.map(([name, s]) => h('div', { class: 's' }, h('img', { src: s.image, alt: '' }),
          h('small', { class: 'note' }, `${name}: ${s.name}, ${z(s.time)}${s.auto ? ' (at pushback)' : ''}`)))) : null),
      h('div', { class: 'blk' },
        h('h2', null, 'Fuel'),
        tbl(['', `#Plan ${wUnit()}`, '#Actual', '#Difference'], [
          fuelRow('Block fuel', fu.planRamp, fu.out),
          fuelRow('Take-off fuel', fu.planTakeoff, fu.off),
          fuelRow('Trip fuel', fu.planTrip, fu.off != null && fu.on != null ? fu.off - fu.on : null),
          fuelRow('Landing fuel', fu.planLanding, fu.on),
          h('tr', null, td(h('b', null, 'Uplift')), td('', 'num'), td(fu.uplift != null ? fmtW(fu.uplift, false) : '--', 'num'), td(fu.uplift != null ? fmtVol(fu.uplift) : '', 'num muted')),
          fu.planReserve != null ? h('tr', null, td(h('b', null, 'Final reserve')), td(fmtW(fu.planReserve, false), 'num muted'), td('', 'num'), td('', 'num')) : null]),
        h('h2', { style: { marginTop: '5mm' } }, 'Schedule and slots'),
        h('div', { class: 'form f4' }, cell('STD', z(t.std), null, 'mono'), cell('STA', z(t.sta), null, 'mono'), cell('TSAT', z(t.tsat), null, 'mono'), cell('CTOT', z(t.ctot), null, 'mono')),
        f.occ.delays.length ? [h('h2', { style: { marginTop: '5mm' } }, 'Delays'),
          tbl(['Code', 'Reason', '#Min'], f.occ.delays.slice(0, 5).map(d => h('tr', null, td(h('b', null, d.code + (d.alpha ? ' ' + d.alpha : ''))), td(d.text + (d.remark ? ` (${d.remark})` : '')), td(d.minutes, 'num')))) ] : null)));

  // ------------------------------------------------------------------ 3. navigation log (waypoints on their own pages)
  const times = navTimes(f);
  const fixes = f.navlog.map((x, i) => ({ x, i })).filter(({ x }) => !(st.hideTocTod && (x.type === 'toc' || x.type === 'tod')));
  // every waypoint goes on one sheet first; flow() then spreads it over as many pages as it needs
  [fixes].forEach((rows, n, navPages) => sheet('Navigation log', `${f.dep}-${arr}  ·  fuel in ${wUnit()}`,
    h('div', { class: 'blk' }, rows.length ? tbl(['Fix', 'Airway', '#Altitude', '#Planned', '#Actual', '#Time', '#Plan FOB', '#Actual FOB', '#Fuel vs plan'], rows.map(({ x, i }) => {
      const d = x.fob != null && x.planFob != null ? x.fob - x.planFob : null;
      const late = x.ata && times[i].plan ? Math.round((Date.parse(x.ata) - Date.parse(times[i].plan)) / 60000) : null;
      return h('tr', null, td(h('b', null, x.ident), x.type === 'toc' || x.type === 'tod' ? 'muted' : ''), td(x.via || 'DCT', 'muted'), td(x.alt != null ? fmtAlt(x.alt) : '', 'num muted'),
        td(times[i].plan ? fmtT(times[i].plan) : '--:--', 'num'), td(x.ata ? fmtT(x.ata) : '--:--', 'num'),
        td(late == null ? '' : late === 0 ? 'on time' : (late > 0 ? '+' : '−') + Math.abs(late) + ' min', 'num ' + (late > 2 ? 'warn' : '')),
        td(fmtW(x.planFob, false), 'num muted'), td(fmtW(x.fob, false), 'num'), td(d == null ? '' : fmtSignedW(d), 'num ' + (d == null ? '' : d >= 0 ? 'good' : 'bad')));
    })) : h('div', { class: 'none' }, 'No route was loaded for this flight.'),
    n === navPages.length - 1 && f.route ? h('p', { class: 'note mono tail', style: { marginTop: '3mm' } }, 'Route: ' + f.route) : null)));
  sheets[sheets.length - 1].dataset.flow = '1';

  // ------------------------------------------------------------------ route flown: map of planned against flown, and the height profile
  const track = (f.track || []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const planned = f.navlog.filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon));
  if (track.length >= 2 || planned.length >= 2) {
    const flownNm = track.reduce((a, p, i) => (i ? a + gcNm(track[i - 1], p) : 0), 0);
    const plannedNm = planned.reduce((a, x, i) => (i ? a + gcNm([planned[i - 1].lat, planned[i - 1].lon], [x.lat, x.lon]) : 0), 0);
    const top = track.reduce((a, p) => Math.max(a, p[2] || 0), 0);
    sheet('Route flown', `${f.dep}-${arr}  ·  planned route and the track flown`,
      h('div', { class: 'routemap', html: routeSvg(planned, track, f.dep, arr) }),
      h('div', { class: 'cols c64' },
        block('Height profile', track.length >= 2 ? h('div', { class: 'profile', html: profileSvg(track) }) : h('div', { class: 'none' }, 'No track was recorded for this flight.')),
        block('Track', h('div', { class: 'form f2' },
          cell('Planned distance', plannedNm ? num(Math.round(plannedNm)) + ' nm' : '--'),
          cell('Flown distance', flownNm ? num(Math.round(flownNm)) + ' nm' : '--', flownNm && plannedNm ? `${flownNm >= plannedNm ? '+' : '−'}${num(Math.abs(Math.round(flownNm - plannedNm)))} nm against plan` : null),
          cell('Highest altitude', top ? fmtAlt(top) : '--'),
          cell('Planned cruise', f.cruiseFl || '--')))));
  }

  // ------------------------------------------------------------------ landing
  const l = f.landing;
  const plot = h('canvas', { class: 'plot' });
  sheet('Landing', `${l?.airport || arr}${l?.runway ? ' runway ' + l.runway : ''}`,
    h('div', { class: 'cols c46' },
      h('div', { class: 'blk' },
        h('h2', null, 'Touchdown'),
        h('div', { class: 'form f2' },
          cell('Landing rate', rate != null ? num(rate) + ' fpm' : '--', rateRating(rate), rateCls),
          cell('Time', z(t.on), null, 'mono'),
          cell('Runway', l?.runway ? `${l.airport || arr} ${l.runway}` : '--'),
          cell('From threshold', l?.distFt != null ? fmtAlt(l.distFt) : '--'),
          cell('Centreline', l?.offsetFt != null ? lateralText(l.offsetFt) : '--'),
          cell('Ground speed', l?.gsKt != null ? num(l.gsKt) + ' kt' : '--')),
        h('h2', { style: { marginTop: '5mm' } }, 'Go-arounds and touch-and-goes'),
        f.goArounds.length ? tbl(['Time', 'Event', 'Reason'], f.goArounds.map(ga => h('tr', null, td(z(ga.time), 'mono'),
          td(ga.kind === 'touch-and-go' ? 'Touch-and-go' : ga.raFt != null ? 'Go-around ' + fmtAlt(Math.round(ga.raFt)) + ' AGL' : 'Go-around'),
          td(ga.reason ? ga.reason + (ga.remark ? ` (${ga.remark})` : '') : h('b', { class: 'bad' }, 'Reason not entered')))))
          : h('div', { class: 'none' }, 'None on this flight.')),
      h('div', { class: 'blk' },
        h('h2', null, 'Touchdown plot'),
        l ? plot : h('div', { class: 'none' }, 'No landing recorded.'),
        f.fuelChecks.length ? [h('h2', { style: { marginTop: '5mm' } }, 'Fuel checks'),
          tbl(['Time', `#FOB ${wUnit()}`, '#Plan', '#Vs plan'], f.fuelChecks.slice(-4).map(c => {
            const d = c.plan != null ? c.fob - c.plan : null;
            return h('tr', null, td(z(c.time), 'mono'), td(fmtW(c.fob, false), 'num'), td(fmtW(c.plan, false), 'num muted'), td(d == null ? '' : fmtSignedW(d), 'num ' + (d == null ? '' : d >= 0 ? 'good' : 'bad')));
          }))] : null)));

  // passenger satisfaction: under the ground handling and charges when there are receipts, else with the approach
  const receipts = f.gsx.receipts || [], hasReceipts = receipts.length > 0;
  const paxS = f.scores ? { stars: f.scores.paxStars, factors: f.scores.paxFactors || [] } : passengerScore(f);
  const paxBlock = full => block('Passenger satisfaction',
    h('div', { class: 'stars-print' }, starsText(paxS.stars), h('b', null, ` ${paxS.stars} / 5`), full ? h('small', { class: 'muted', style: { fontSize: '9pt', letterSpacing: '0' } }, `  from ${paxS.factors.length ? paxS.factors.length + ' things the passengers noticed' : 'a smooth, uneventful flight'}`) : null),
    paxS.factors.length
      ? tbl(full ? ['Item', 'What the passengers noticed', '#Effect'] : ['Item', 'Detail'], paxS.factors.slice(0, full ? 20 : 9).map(x => h('tr', null, td(h('b', null, x.label)), td(x.text, x.pts < 0 ? 'bad' : ''),
          full ? td(x.pts == null ? '' : (x.pts > 0 ? '+' : x.pts < 0 ? '−' : '') + num(Math.abs(x.pts), 2).replace(/\.?0+$/, '') + ' ★', 'num ' + (x.pts < 0 ? 'bad' : x.pts > 0 ? 'good' : '')) : null)))
      : h('div', { class: 'none' }, 'Nothing to report: the passengers were happy.'));

  // ------------------------------------------------------------------ approach, passengers and economics (V2.0)
  if (f.approach || f.scores || f.times.in) {
    const ap = f.approach;
    const pax = f.scores ? { stars: f.scores.paxStars, factors: f.scores.paxFactors || [] } : passengerScore(f);
    const ec = f.scores ? { currency: f.scores.currency, revenue: f.scores.revenueLines || [], costs: f.scores.costLines || [], totalRevenue: f.scores.revenue, totalCost: f.scores.cost, profit: f.scores.profit } : economics(f, st);
    const ot = onTime(f);
    const chart = h('div', { class: 'apchart' });
    if (ap) chart.innerHTML = approachSvg(ap, { width: 900, height: 205, print: !DARK });
    sheet('Approach and service', ap ? `${ap.stable ? 'Stable' : 'Unstable'} approach  ·  score ${ap.score}/100  ·  passengers ${pax.stars} of 5` : `Passengers ${pax.stars} of 5`,
      ap ? h('div', { class: 'blk' }, h('h2', null, 'Approach analysis (last 2,000 ft)'), chart,
        h('div', { class: 'form f4', style: { marginTop: '3mm' } },
          ...[0, 1].map(i => { const g = ap.gates?.[i]; return cell(i ? '500 ft gate' : '1,000 ft gate', g ? (g.stable ? 'Stable' : 'Unstable') : 'Not recorded', g && !g.stable ? (g.reasons || []).join(', ') : g ? `${g.ias ?? '--'} kt, ${g.vs != null ? Math.round(g.vs) : '--'} fpm` : null, g?.stable === false ? 'bad' : 'good'); }),
          cell('Approach speed', ap.vapp != null ? ap.vapp + ' kt' : '--', ap.speedRangeKt != null ? `${ap.speedRangeKt} kt spread below 1,000 ft` : null),
          cell('Max sink below 1,000 ft', ap.maxSinkFpm != null ? num(ap.maxSinkFpm) + ' fpm' : '--', ap.avgDevFt != null ? `average ${ap.avgDevFt} ft off the glidepath` : null)))
        : null,
      h('div', { class: hasReceipts ? 'cols c2' : 'cols c3' },
        hasReceipts ? null : paxBlock(false),
        block('Punctuality', h('div', { class: 'form f2' },
          cell('Departure', delayText(ot.depDelayMin), t.std ? 'against STD ' + z(t.std) : 'no STD', ot.depDelayMin > 15 ? 'bad' : ''),
          cell('Arrival', delayText(ot.arrDelayMin), t.sta ? 'against STA ' + z(t.sta) : 'no STA', ot.arrDelayMin > 15 ? 'bad' : ''),
          cell('Delay codes', ot.codes.length ? ot.codes.map(c => `${c.code} (${c.minutes} min)`).join(', ') : 'None'))),
        block('Flight economics', tbl(['Item', `#${ec.currency}`], [
          ...ec.revenue.map(r => h('tr', null, td(r.label), td(money(r.amount, ec.currency), 'num'))),
          ...ec.costs.map(r => h('tr', null, td(r.label), td(money(-r.amount, ec.currency), 'num muted'))),
          h('tr', null, td(h('b', null, ec.profit >= 0 ? 'Profit' : 'Loss')), td(h('b', null, money(ec.profit, ec.currency)), 'num ' + (ec.profit >= 0 ? 'good' : 'bad')))]))));
  }

  // ------------------------------------------------------------------ occurrences (only when there are any)
  const safetyRows = [...f.safety.map(r => [z(r.time), r.category, r.text]),
    ...linked.map(r => [r.number, `${r.typeName}${r.severity ? ' (' + r.severity + ')' : ''}`, `${r.status === 'closed' ? 'Closed' : 'Open'}. ${r.title || r.narrative || ''}`])];
  if (faults.length || safetyRows.length || f.diversion) {
    sheet('Occurrences', 'Aircraft faults, safety reports and diversion',
      f.diversion ? block('Diversion', h('p', { style: { margin: 0 } }, `Diverted from ${f.diversion.from || f.arr || '--'} to ${f.diversion.to} at ${z(f.diversion.time)}. Reason: ${f.diversion.reason}${f.diversion.remark ? ' (' + f.diversion.remark + ')' : ''}. Fuel on board ${fmtW(f.diversion.fob)}.`)) : null,
      h('div', { class: 'cols c2' },
        block('Aircraft faults', faults.length ? tbl(['Time', 'Fault', 'Reported by', 'Phase'], faults.slice(0, 12).map(x => h('tr', null, td(z(x.time), 'mono'),
          td(h('b', null, x.message || x.label), x.system ? h('span', { class: 'muted' }, '  ' + x.system) : null),
          td(x.source === 'pilot' ? (x.reportedBy || 'Flight crew') : 'Plane (automatic)'),
          td([x.phase, x.altFt != null ? num(Math.round(x.altFt)) + ' ft' : ''].filter(Boolean).join(', '), 'muted')))) : h('div', { class: 'none' }, 'No aircraft faults.')),
        block('Safety reports', safetyRows.length ? tbl(['Ref', 'Type', 'Report'], safetyRows.slice(0, 10).map(c => h('tr', null, td(h('b', null, c[0])), td(c[1]), td(c[2])))) : h('div', { class: 'none' }, 'No safety reports.'))));
  }

  // ------------------------------------------------------------------ ground handling (only when there are receipts)
  const rc = receipts;
  if (rc.length) {
    const total = rc.reduce((a, r) => a + (r.amount || 0), 0);
    const cur = st.currency || rc[0]?.currency || '';
    const AIRPORT = ['Landing fee', 'Ground handling', 'Navigation charges', 'Passenger charges'];
    const sum = test => rc.filter(test).reduce((a, r) => a + (r.amount || 0), 0);
    [rc].forEach((rows, n, pages) => sheet('Ground handling and charges', 'GSX receipts and airport charges',
      n === 0 ? h('div', { class: 'kpis lead' },
        h('div', { class: 'kpi' }, h('span', { class: 'lbl' }, 'Fuel'), h('b', null, num(sum(r => r.type === 'Fuel'), 2)), h('small', null, cur)),
        h('div', { class: 'kpi' }, h('span', { class: 'lbl' }, 'Ground services'), h('b', null, num(sum(r => r.type !== 'Fuel' && !AIRPORT.includes(r.type)), 2)), h('small', null, cur)),
        h('div', { class: 'kpi' }, h('span', { class: 'lbl' }, 'Airport and navigation'), h('b', null, num(sum(r => AIRPORT.includes(r.type)), 2)), h('small', null, cur)),
        h('div', { class: 'kpi' }, h('span', { class: 'lbl' }, 'Items'), h('b', null, String(rc.length)), h('small', null, 'receipts and invoices')),
        h('div', { class: 'kpi' }, h('span', { class: 'lbl' }, 'Total'), h('b', null, num(total, 2)), h('small', null, cur))) : null,
      block('GSX receipts and invoices', tbl(['Time', 'Service', 'Details', '#Amount'],
        rows.map(r => h('tr', null, td(z(r.time), 'mono'), td(h('b', null, r.type)), td(r.text), td(`${num(r.amount, 2)} ${r.currency || ''}`, 'num'))),
        n === pages.length - 1 ? h('tr', { class: 'total' }, td(''), td(''), td('Total'), td(`${num(total, 2)} ${cur}`, 'num')) : null)),
      // passenger satisfaction on the same page, after the last receipt
      h('div', { class: 'tail', style: { marginTop: '6mm' } }, paxBlock(true))));
    sheets[sheets.length - 1].dataset.flow = '1';
  }

  // ------------------------------------------------------------------ commander's certification
  sheet("Commander's certification", 'Movement messages and sign-off',
    h('div', { class: 'cols c46' },
      h('div', { class: 'blk' },
        h('h2', null, 'Movement messages'),
        f.movement.length ? f.movement.slice(0, 2).map(m => h('div', { class: 'mvt' }, m.text)) : h('div', { class: 'none' }, 'No movement messages were sent.'),
        h('h2', { style: { marginTop: '5mm' } }, 'Contents of this journey log'),
        h('table', { class: 'contents' }, h('tbody', { id: 'contents' }))),
      block('Pilot in command', h('div', { class: 'cert' },
        h('div', null,
          h('p', null, f.closed
            ? `I certify that this journey log for flight ${fno}, ${f.dep} to ${arr}, is complete and correct. Signed and closed ${fmtDate(f.closed.time)} at ${z(f.closed.time)}.`
            : 'This journey log has not been signed and closed yet. It becomes final when the pilot in command signs it in NAVDECK EFB.'),
          h('div', { class: 'sigline' }, f.closed?.signature ? h('img', { src: f.closed.signature, alt: '' }) : null),
          h('div', { style: { marginTop: '1.5mm' } }, h('b', null, pic), h('span', { class: 'note' }, '   Pilot in command'))),
        h('div', { class: 'seal' + (f.closed ? '' : ' draft') }, f.closed ? `${(airline?.icao || 'NAVDECK')}\nSIGNED\n${fmtT(f.closed.time)}Z` : 'NOT\nSIGNED')))));

  document.getElementById('page').replaceChildren(...sheets);
  pack(sheets);
  flow();
  number();
  fit();
  if (l) drawTouchdown(plot, l, { light: !DARK, ratio: 2 });
}

// Page numbers and the contents list on the last page (parts that share a sheet are listed with it).
function number() {
  const sheets = [...document.querySelectorAll('#page > .sheet')];
  const titles = s => [s.dataset.title, ...[...s.querySelectorAll('.part')].map(p => p.dataset.title)];
  sheets.forEach((s, i) => { s.querySelector('.pg').textContent = `Page ${i + 1} of ${sheets.length}`; });
  document.getElementById('contents')?.replaceChildren(...sheets.flatMap((s, i) => titles(s).map(t => h('tr', null, td(h('b', null, t)), td(String(i + 1), 'num')))));
}
// Long tables (the navigation log, the receipts) carry on over as many pages as they need: rows that do not fit
// move to a continuation page, and every page says "part 2 of 3". It is measured, so it works whatever the fonts,
// the theme or the length of the route. Run again once the fonts have loaded (they can make rows taller).
function flow() {
  let changed = false;
  const title = s => s.dataset.cont || s.dataset.title;
  for (let guard = 0; guard < 80; guard++) {
    const s = [...document.querySelectorAll('#page > .sheet[data-flow]')].find(x => { const b = x.querySelector('.body'); return x.querySelector('tbody')?.rows.length > 1 && b.scrollHeight > b.clientHeight + 1; });
    if (!s) break;
    const body = s.querySelector('.body'), tbody = body.querySelector('tbody');
    let next = s.nextElementSibling;
    if (next?.dataset.cont !== title(s)) {
      // a new continuation page: the same page with an empty table, without the first page's totals
      next = s.cloneNode(true);
      next.dataset.cont = title(s);
      next.querySelectorAll('.lead').forEach(x => x.remove());
      next.querySelector('tbody').replaceChildren();
      s.querySelectorAll('.tail').forEach(x => x.remove());          // what comes after the table goes on the last page
      s.after(next);
    }
    const into = next.querySelector('tbody');
    while (body.scrollHeight > body.clientHeight + 1 && tbody.rows.length > 1) into.prepend(tbody.rows[tbody.rows.length - 1]);
    changed = true;
  }
  // "part 2 of 3" on every page of a table that needed more than one
  for (const first of document.querySelectorAll('#page > .sheet[data-flow]:not([data-cont])')) {
    const parts = [first]; for (let x = first.nextElementSibling; x?.dataset.cont === first.dataset.title; x = x.nextElementSibling) parts.push(x);
    const base = first.dataset.sub ??= first.querySelector('.head .title small')?.textContent || '';
    parts.forEach((p, i) => { const sm = p.querySelector('.head .title small'); if (sm) sm.textContent = parts.length > 1 ? `${base}  ·  part ${i + 1} of ${parts.length}` : base; });
  }
  return changed;
}

// After the fonts and the logo have loaded: a part that no longer fits moves to a sheet of its own.
function relieve() {
  let moved = flow();
  for (const s of [...document.querySelectorAll('#page > .sheet')]) {
    const body = s.querySelector('.body');
    const part = [...body.querySelectorAll(':scope > .part')].pop();
    if (!part || body.scrollHeight <= body.clientHeight + 1) continue;
    const copy = s.cloneNode(true);
    copy.dataset.title = part.dataset.title;
    copy.querySelector('.head .title').replaceChildren(...part.querySelector('.part-head').cloneNode(true).childNodes);
    const cb = copy.querySelector('.body');
    part.querySelector('.part-head').remove();
    cb.replaceChildren(...part.childNodes);
    part.remove();
    s.after(copy);
    moved = true;
  }
  if (moved) number();
}

// A4 portrait has room for two of the shorter pages on one sheet: Load and fuel goes under the Flight summary,
// Approach and service under Landing, and the Commander's certification under the page before it, as long as it fits.
const PAIRS = { 'Load and fuel': ['Flight summary'], 'Approach and service': ['Landing'], "Commander's certification": ['Ground handling and charges', 'Occurrences', 'Approach and service', 'Landing'] };
function pack(sheets) {
  for (let i = 1; i < sheets.length; i++) {
    const s = sheets[i], prev = sheets[i - 1];
    const into = PAIRS[s.dataset.title];
    if (!into || !(into.includes(prev.dataset.title) || [...prev.querySelectorAll('.part')].some(p => into.includes(p.dataset.title)))) continue;
    const body = prev.querySelector('.body');
    const head = s.querySelector('.head .title');
    const part = h('div', { class: 'part tail', 'data-title': s.dataset.title },
      h('div', { class: 'part-head' }, h('b', null, s.dataset.title), head.querySelector('small') && h('small', null, head.querySelector('small').textContent)));
    const kids = [...s.querySelector('.body').childNodes];
    part.append(...kids);
    body.append(part);
    if (body.scrollHeight > body.clientHeight * 0.93) {   // does not fit (with room for the fonts and logo to load): a sheet of its own
      s.querySelector('.body').append(...kids);
      part.remove();
      continue;
    }
    s.remove();
    sheets.splice(i, 1);
    i--;
  }
}

// ------------------------------------------------------------------ a safety report on one page (report.html?safety=<id>)
// Used for the PDF saved to the safety reports folder on Google Drive.
function buildSafety(id) {
  const r = S.safety?.reports?.[id];
  if (!r) throw new Error('Safety report not found.');
  const st = S.settings, fl = r.flight || {};
  const airline = airlineOf({ flightNo: fl.flightNo, callsign: fl.callsign, airline: fl.airline });
  const profile = (st.profiles || []).find(p => p.icao && p.icao.toUpperCase() === (airline?.icao || ''));
  if (profile?.color) document.documentElement.style.setProperty('--brand', profile.color);
  const closed = r.closed;
  const sev = { Low: 'good', Medium: 'warn', High: 'bad' }[r.severity] || '';
  const fields = Object.entries(r.fields || {}).filter(([k, v]) => k !== 'form' && v !== '' && v != null);
  const sheet = h('section', { class: 'sheet', 'data-title': 'Safety report' },
    h('header', { class: 'head band' },
      h('div', { class: 'who' }, airlineLogoImg({ flightNo: fl.flightNo, callsign: fl.callsign }, profile, st, h),
        h('div', { class: 'name' }, h('b', null, profile?.name || airline?.name || st.company || 'NAVDECK'), h('small', null, 'Safety report'))),
      h('div', { class: 'title' }, h('b', null, r.typeName || 'Safety report'), h('small', null, r.title || 'Air safety reporting')),
      h('div', { class: 'ids' },
        h('div', null, h('span', null, 'Report'), h('b', null, r.number || '--')),
        h('div', null, h('span', null, 'Opened'), h('b', null, fmtDate(r.openedAt) || '--')),
        h('div', null, h('span', null, 'Flight'), h('b', null, fl.flightNo || fl.callsign || '--')),
        h('div', null, h('span', null, 'Status'), h('b', null, closed ? 'CLOSED' : 'OPEN')))),
    h('div', { class: 'body' },
      h('div', { class: 'cols c64' },
        h('div', { class: 'blk' },
          h('h2', null, 'Event'),
          h('div', { class: 'form f3' },
            cell('Type', r.typeName || '--', null, 'wrap'),
            cell('Severity', r.severity || '--', null, sev),
            cell('Reported by', r.openedBy || '--', z(r.openedAt)),
            ...fields.map(([k, v]) => cell(r.labels?.[k] || k, String(v), null, 'wrap'))),
          h('h2', { style: { marginTop: '5mm' } }, 'What happened'),
          h('div', { class: 'mvt', style: { fontFamily: 'inherit', fontSize: '9.5pt', background: 'none', minHeight: '30mm' } }, r.narrative || '--')),
        h('div', { class: 'blk' },
          h('h2', null, 'Flight'),
          h('div', { class: 'form f2' },
            cell('Flight', fl.flightNo || fl.callsign || '--'), cell('Sector', `${fl.dep || '----'}-${fl.arr || '----'}`),
            cell('Aircraft', [fl.type, fl.reg].filter(Boolean).join('  ') || '--'), cell('Airline', airline?.name || '--')),
          h('h2', { style: { marginTop: '5mm' } }, 'Outcome and sign-off'),
          closed ? h('div', { class: 'cert', style: { gridTemplateColumns: '1fr auto' } },
            h('div', null,
              h('p', null, h('b', null, closed.outcome || '--'), closed.actions ? h('span', null, '. ' + closed.actions) : null),
              h('div', { class: 'sigline', style: { width: '60mm' } }, closed.signature ? h('img', { src: closed.signature, alt: '' }) : null),
              h('div', { style: { marginTop: '1.5mm' } }, h('b', null, closed.name), h('span', { class: 'note' }, `   Closed ${fmtDate(closed.time)} ${z(closed.time)}`))),
            h('div', { class: 'seal' }, `${r.number}\nCLOSED`))
            : h('div', { class: 'none' }, 'This report is still open.'),
          r.review?.time && [h('h2', { style: { marginTop: '5mm' } }, 'Safety team review'),
            h('p', null, h('b', null, (r.review.status || 'Reviewed') + (r.review.risk ? `, final risk ${r.review.risk}` : '')), h('span', { class: 'note' }, `   ${r.review.by || ''} ${fmtDate(r.review.time)}`)),
            h('p', null, r.review.text)])),
      (r.photos || []).length > 0 && h('div', { class: 'blk' }, h('h2', null, 'Photos'),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '3mm' } }, r.photos.slice(0, 4).map(p => h('img', { src: p.data, alt: '', style: { width: '100%', maxHeight: '60mm', objectFit: 'cover', borderRadius: '2mm' } }))))),
    h('footer', { class: 'foot' },
      h('span', null, `NAVDECK EFB  ·  Safety reporting  ·  ${r.number || ''}`),
      h('span', { class: 'mid ' + (closed ? 'ok' : 'draft') }, closed ? 'Closed' : 'Open'),
      h('span', { class: 'pg' }, 'Page 1 of 1')));
  document.getElementById('page').replaceChildren(sheet);
  document.title = `NAVDECK ${r.number || 'safety report'}`;
  fit();
}

// ------------------------------------------------------------------ map and profile drawing (plain SVG, no map tiles)
function gcNm(a, b) {
  const r = Math.PI / 180;
  const x = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.sqrt(x));
}
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function routeSvg(planned, track, dep, arr) {
  const W = 1000, H = 360, pad = 34;
  const pts = [...planned.map(x => [x.lat, x.lon]), ...track.map(p => [p[0], p[1]])];
  // keep longitudes continuous across the date line
  const ref = pts[0][1];
  const lon = l => { let v = l; while (v - ref > 180) v -= 360; while (v - ref < -180) v += 360; return v; };
  const lats = pts.map(p => p[0]), lons = pts.map(p => lon(p[1]));
  let [minLa, maxLa, minLo, maxLo] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const k = Math.cos(((minLa + maxLa) / 2) * Math.PI / 180) || 1;
  let spanX = Math.max((maxLo - minLo) * k, 0.5), spanY = Math.max(maxLa - minLa, 0.5);
  const scale = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY);
  const cx = (minLo + maxLo) / 2, cy = (minLa + maxLa) / 2;
  const P = (la, lo) => [W / 2 + (lon(lo) - cx) * k * scale, H / 2 - (la - cy) * scale];
  const path = list => list.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  // graticule every 1, 2, 5 or 10 degrees
  const step = [1, 2, 5, 10, 20].find(s => (maxLa - minLa + maxLo - minLo) / s < 14) || 30;
  let grid = '';
  for (let la = Math.ceil((cy - H / 2 / scale) / step) * step; la <= cy + H / 2 / scale; la += step) {
    const y = P(la, cx)[1]; grid += `<line x1="0" x2="${W}" y1="${y}" y2="${y}"/><text x="6" y="${y - 4}">${Math.abs(la)}°${la >= 0 ? 'N' : 'S'}</text>`;
  }
  for (let lo = Math.ceil((cx - W / 2 / scale / k) / step) * step; lo <= cx + W / 2 / scale / k; lo += step) {
    const x = W / 2 + (lo - cx) * k * scale; const l = ((lo + 540) % 360) - 180;
    grid += `<line y1="0" y2="${H}" x1="${x}" x2="${x}"/><text x="${x + 4}" y="${H - 6}">${Math.abs(l)}°${l >= 0 ? 'E' : 'W'}</text>`;
  }
  const plan = planned.map(x => P(x.lat, x.lon));
  const flown = track.map(p => P(p[0], p[1]));
  // label a few waypoints so the map does not get crowded
  const every = Math.max(1, Math.ceil(planned.length / 12));
  const labels = planned.map((x, i) => ({ x, p: plan[i], i })).filter(o => o.i % every === 0 && o.i && o.i < planned.length - 1)
    .map(o => `<circle class="wpt" cx="${o.p[0]}" cy="${o.p[1]}" r="2.6"/><text class="wpt-l" x="${o.p[0] + 5}" y="${o.p[1] - 5}">${esc(o.x.ident)}</text>`).join('');
  const apt = (p, name) => p ? `<circle class="apt" cx="${p[0]}" cy="${p[1]}" r="6"/><text class="apt-l" x="${p[0] + 9}" y="${p[1] + 4}">${esc(name)}</text>` : '';
  const a = plan[0] || flown[0], b = plan[plan.length - 1] || flown[flown.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
    <rect class="sea" width="${W}" height="${H}"/>
    <g class="grat">${grid}</g>
    ${plan.length > 1 ? `<path class="plan" d="${path(plan)}"/>` : ''}
    ${flown.length > 1 ? `<path class="flown" d="${path(flown)}"/>` : ''}
    ${labels}${apt(a, dep)}${apt(b, arr)}
    <g class="legend" transform="translate(${W - 230} 16)"><rect width="214" height="46" rx="6"/>
      <line class="plan" x1="12" x2="44" y1="16" y2="16"/><text x="52" y="20">Planned route</text>
      <line class="flown" x1="12" x2="44" y1="33" y2="33"/><text x="52" y="37">Flown (recorded)</text></g>
  </svg>`;
}

function profileSvg(track) {
  const W = 600, H = 150, pad = 26;
  const dist = [0];
  for (let i = 1; i < track.length; i++) dist.push(dist[i - 1] + gcNm(track[i - 1], track[i]));
  const total = dist[dist.length - 1] || 1, top = Math.max(1000, ...track.map(p => p[2] || 0));
  const X = d => pad + (d / total) * (W - pad - 8), Y = a => H - 18 - ((a || 0) / top) * (H - 40);
  const line = track.map((p, i) => `${i ? 'L' : 'M'}${X(dist[i]).toFixed(1)} ${Y(p[2]).toFixed(1)}`).join(' ');
  const fill = `${line} L${X(total)} ${H - 18} L${X(0)} ${H - 18} Z`;
  const ticks = [0.5, 1].map(f => `<line x1="${pad}" x2="${W - 8}" y1="${Y(top * f)}" y2="${Y(top * f)}"/><text x="2" y="${Y(top * f) + 3}">${Math.round(top * f / 100) * 100 >= 18000 ? 'FL' + Math.round(top * f / 100) : Math.round(top * f / 100) * 100}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}"><g class="grat">${ticks}</g><path class="pfill" d="${fill}"/><path class="pline" d="${line}"/>
    <text class="axis" x="${pad}" y="${H - 4}">0 nm</text><text class="axis" x="${W - 8}" y="${H - 4}" text-anchor="end">${Math.round(total)} nm</text></svg>`;
}

// On screen the pages are scaled down to fit the window; printing always uses the real size.
function fit() {
  const w = document.documentElement.clientWidth;
  document.documentElement.style.setProperty('--fit', String(Math.min(1, (w - 24) / 794)));
}
addEventListener('resize', fit);

async function start() {
  if (q.get('embed')) document.body.classList.add('embed');
  try {
    await Promise.all([loadState(), airlinesReady]);
    pickTheme();
    if (q.get('safety')) buildSafety(q.get('safety'));
    else {
      const id = q.get('id');
      if (id && id !== 'current' && id !== S.flight.id) useFlight(await api('/api/history/' + encodeURIComponent(id)));
      build();
    }
  } catch (e) {
    document.getElementById('page').append(h('p', { style: { padding: '20mm' } }, 'The journey log could not be loaded: ' + e.message));
  }
  if (!q.get('safety')) document.title = `NAVDECK ${S.flight.flightNo || S.flight.callsign || ''} ${S.flight.dep}-${S.flight.arr}`.trim();
  // wait (up to 5 s) for the fonts and the airline logo so they are in the PDF
  await Promise.race([new Promise(r => setTimeout(r, 5000)), Promise.all([document.fonts?.ready, ...[...document.images].map(img => (img.complete ? null : new Promise(r => { img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); })))])]);
  await new Promise(r => setTimeout(r, 50));   // let a failed logo switch to its fallback
  if (!q.get('safety')) relieve();
  window.reportReady = true;
  try { window.chrome?.webview?.postMessage('report-ready'); } catch { /* not in the Windows app */ }
  if (q.get('print')) setTimeout(() => window.print(), 400);
}
start();
