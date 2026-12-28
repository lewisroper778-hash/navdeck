// Charts through ChartFox. ChartFox has no sign-in for other apps, so NAVDECK opens it in its own window: on the
// Windows app that window shares the app's browser profile, so you sign in once and stay signed in; on an iPad it
// opens in a new Safari tab. Each airport of the flight has a button straight to its charts.
import { S, h } from '../core.js';
import { toast } from '../widgets.js';

const BASE = 'https://chartfox.org/';
const inApp = () => !!window.chrome?.webview;

export function openCharts(icao = '') {
  const url = BASE + encodeURIComponent(String(icao).trim().toUpperCase());
  const w = window.open(url, 'navdeck-charts', inApp() ? 'width=1280,height=900' : '');
  if (!w) toast('The charts window was blocked. Allow pop-ups for NAVDECK and try again.', 'warn', 'Charts');
  else w.focus?.();
}

function airport(kind, code, name, rwy) {
  return h('div', { class: 'card ch-apt' },
    h('div', { class: 'sb-apt-top' }, h('span', null, kind), rwy && h('span', { class: 'tag accent' }, 'Runway ' + rwy)),
    h('div', { class: 'sb-apt-mid' }, h('b', null, code)),
    h('small', { class: 'muted' }, name || ''),
    h('div', { class: 'row', style: { marginTop: '16px' } }, h('button', { class: 'btn primary', onclick: () => openCharts(code) }, 'Open charts')));
}

function render(el) {
  const f = S.flight;
  const apts = [['Departure', f.dep, f.depName, f.depRwy], ['Arrival', f.arr, f.arrName, f.arrRwy], ['Alternate', f.altn, f.altnName], f.diversion?.to && ['Diversion', f.diversion.to, '']]
    .filter(a => a && a[1]);
  const box = h('input', { class: 'input ch-search', type: 'search', placeholder: 'Airport code', maxlength: 4, autocapitalize: 'characters',
    onkeydown: e => { if (e.key === 'Enter' && e.target.value.trim().length >= 3) openCharts(e.target.value); } });
  el.replaceChildren(
    h('div', { class: 'page-head' }, h('h2', null, 'Charts'), h('span', { class: 'spacer' }), box,
      h('button', { class: 'btn', onclick: () => box.value.trim().length >= 3 ? openCharts(box.value) : box.focus() }, 'Open'),
      h('p', { class: 'sub' }, 'Airport and approach charts from ChartFox, free for flight simulation.')),
    apts.length ? h('div', { class: 'sb-apts' }, apts.map(a => airport(...a))) : h('div', { class: 'card empty' }, 'Load a flight plan and your airports appear here, or search for any airport above.'),
    h('div', { class: 'card ch-sign' },
      h('div', null, h('h3', null, 'Sign in to ChartFox'),
        h('p', { class: 'muted' }, inApp()
          ? 'ChartFox opens in its own NAVDECK window. Sign in there once with your VATSIM, IVAO or ChartFox account and NAVDECK keeps you signed in.'
          : 'On this device ChartFox opens in a new tab. Sign in there once and the browser keeps you signed in.')),
      h('button', { class: 'btn', onclick: () => openCharts('') }, 'Open ChartFox')));
}

export default { deps: ['flight'], render };
