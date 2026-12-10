// 2D moving map: satellite imagery with borders and place names, the night side of the Earth, the planned route,
// the track flown and the aircraft in the airline's colours.
import { nightPolygon } from './sun.js';

export function createMap2d(container, theme, opt = {}) {
  const mode = opt.mode || 'world';   // world: the whole route; close: following the aircraft; below: straight down; dest: the destination
  const L = window.L;
  if (!L) { container.insertAdjacentHTML('beforeend', '<div class="map-note">The map is not available on this device.</div>'); return null; }
  const el = document.createElement('div');
  el.className = 'map2d';
  container.append(el);
  const still = mode === 'dest' || mode === 'below';
  const map = L.map(el, { zoomControl: false, attributionControl: true, worldCopyJump: true, dragging: !still, scrollWheelZoom: !still, doubleClickZoom: !still, touchZoom: !still, keyboard: !still })
    .setView(opt.dest || [51.5, 0], mode === 'dest' ? 11 : mode === 'below' ? 10 : mode === 'close' ? 10 : 4);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, attribution: 'Imagery &copy; Esri' }).addTo(map);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16 }).addTo(map);
  const night = L.polygon([], { stroke: false, fillColor: '#020817', fillOpacity: 0.45, interactive: false }).addTo(map);
  const routeLine = L.polyline([], { color: '#ffffff', weight: 3, opacity: .9, dashArray: '1 9', lineCap: 'round' }).addTo(map);
  const trackLine = L.polyline([], { color: theme.accent, weight: 4, opacity: .95 }).addTo(map);
  const ends = L.layerGroup().addTo(map);
  const plane = L.marker([0, 0], { icon: L.divIcon({ className: 'ife-plane', html: planeSvg(theme), iconSize: [54, 54], iconAnchor: [27, 27] }), interactive: false, zIndexOffset: 1000 });
  let follow = mode !== 'world' && mode !== 'dest', lastRoute = '', fitted = false;
  map.on('dragstart', () => { follow = false; container.dispatchEvent(new CustomEvent('follow', { detail: false })); });

  const drawNight = () => night.setLatLngs(nightPolygon(new Date()));
  drawNight();
  const nightTimer = setInterval(drawNight, 60000);

  return {
    update(sim, route, track, deps) {
      const key = route.map(p => p.join()).join('|');
      if (key !== lastRoute) {
        lastRoute = key;
        routeLine.setLatLngs(route);
        ends.clearLayers();
        if (route.length >= 2) for (const [p, label, city] of [[route[0], deps.dep, deps.depCity], [route[route.length - 1], deps.arr, deps.arrCity]])
          L.marker(p, { icon: L.divIcon({ className: 'ife-apt', html: `<i></i><span>${label || ''}<small>${city || ''}</small></span>`, iconSize: null }), interactive: false }).addTo(ends);
      }
      if (!fitted && route.length >= 2 && mode === 'world') {
        fitted = true;
        const pts = sim?.hasPosition ? [...route, [sim.lat, sim.lon]] : route;
        const fit = () => { map.invalidateSize(); map.fitBounds(pts, { padding: [90, 90], maxZoom: 7 }); };
        fit(); setTimeout(fit, 120);
      }
      trackLine.setLatLngs([...track.map(p => [p[0], p[1]]), ...(sim?.hasPosition ? [[sim.lat, sim.lon]] : [])]);
      if (sim?.connected && sim.hasPosition) {
        if (!map.hasLayer(plane)) plane.addTo(map);
        plane.setLatLng([sim.lat, sim.lon]);
        const r = plane.getElement()?.querySelector('svg');
        if (r) r.style.transform = `rotate(${sim.hdg || 0}deg)`;
        if (follow) map.panTo([sim.lat, sim.lon], { animate: mode === 'close', duration: 0.9 });
      }
    },
    follow(v) { follow = v; },
    zoom(d) { map.setZoom(map.getZoom() + d); },
    whole(route) { follow = false; if (route.length >= 2) map.fitBounds(route, { padding: [60, 60] }); },
    resize() { map.invalidateSize(); },
    dispose() { clearInterval(nightTimer); map.remove(); el.remove(); },
  };
}

function planeSvg(t) {
  const L = t.livery;
  return `<svg viewBox="0 0 120 120" width="54" height="54" style="transition:transform .9s linear;filter:drop-shadow(0 3px 4px rgba(0,0,0,.6)) drop-shadow(0 0 6px rgba(255,255,255,.35))">
<path d="M60 6 C64 6 66 15 66 26 L66 50 L114 74 L114 82 L66 70 L65 97 L81 107 L81 112 L60 107 L39 112 L39 107 L55 97 L54 70 L6 82 L6 74 L54 50 L54 26 C54 15 56 6 60 6 Z" fill="#e8edf2" stroke="#3d4955" stroke-width="1.5"/>
<path d="M60 6 C64 6 66 15 66 26 L66 97 L60 106 L54 97 L54 26 C54 15 56 6 60 6 Z" fill="${L.body}" stroke="#3d4955" stroke-width="1"/>
<path d="M55 97 L39 107 L39 112 L60 107 L81 112 L81 107 L65 97 Z" fill="${L.tail}"/>
<rect x="33" y="61" width="8" height="14" rx="3.5" fill="${L.engine}"/><rect x="79" y="61" width="8" height="14" rx="3.5" fill="${L.engine}"/>
<path d="M56.5 13 Q60 9.5 63.5 13 L63.5 19 L56.5 19 Z" fill="#1f2a36"/></svg>`;
}
