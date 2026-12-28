// The map under the Live Map. Dark and light come from OpenFreeMap (vector map, no key, no account), drawn by
// MapLibre in NAVDECK's own colours. Satellite is Esri imagery. NAVDECK's bundled coastlines sit underneath all of
// them, so if the map service cannot be reached the pilot still has land, sea and the route instead of a blank page.
const TILES = 'https://tiles.openfreemap.org/';
const CREDIT = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const RETRY_MS = 60000, START_MS = 20000, MAX_FAILS = 4;

export const COLOURS = {
  dark: { land: '#1a222b', sea: '#0d141b', coast: '#3a4855', wood: '#1b2629', built: '#1f2832', river: '#121b24', minor: '#232d37', road: '#2b3742', motorway: '#3a4855',
    border: '#566676', region: '#2d3944', apron: '#232e39', taxiway: '#465462', runway: '#9aa7b3', rail: '#28323c',
    country: '#8b98a5', city: '#b4c0ca', town: '#8794a1', water: '#4c6072', airport: '#d9e0e7', halo: '#10171e' },
  light: { land: '#f1f3f2', sea: '#c6d6e3', coast: '#93a5b5', wood: '#e2ebe1', built: '#e8eaeb', river: '#bfd1df', minor: '#ffffff', road: '#ffffff', motorway: '#d9dde1',
    border: '#8794a1', region: '#c3ccd4', apron: '#e0e4e8', taxiway: '#aeb9c3', runway: '#4a5763', rail: '#d3d8dc',
    country: '#5d6b78', city: '#27323c', town: '#5a6773', water: '#6d8aa3', airport: '#1c252e', halo: '#f7f8f8' },
};
COLOURS.satellite = COLOURS.dark;

// Map style for the OpenMapTiles layers that OpenFreeMap serves. Runways, taxiways and airport codes stand out.
// skip: airports the route already labels.
export function mapStyle(kind, skip = []) {
  const c = COLOURS[kind] || COLOURS.dark;
  const w = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
  const name = ['coalesce', ['get', 'name_en'], ['get', 'name']];
  const is = (k, ...v) => ['in', ['get', k], ['literal', v]];
  const airports = ['all', ['has', 'icao'], ['any', ['has', 'iata'], ['>=', ['zoom'], 10]], ['!', is('icao', ...skip)]];
  const lines = ['==', ['geometry-type'], 'LineString'], areas = ['==', ['geometry-type'], 'Polygon'];
  const l = (id, type, layer, extra) => ({ id, type, source: 'ofm', 'source-layer': layer, ...extra });
  const text = (id, layer, filter, size, colour, extra = {}) => l(id, 'symbol', layer, { filter, minzoom: extra.min || 0, maxzoom: extra.max || 24,
    layout: { 'text-field': extra.field || name, 'text-font': [extra.font || 'Noto Sans Regular'], 'text-size': size, 'text-max-width': 8, 'text-padding': 6, ...(extra.layout || {}) },
    paint: { 'text-color': colour, 'text-halo-color': c.halo, 'text-halo-width': 1.4, ...(extra.paint || {}) } });
  return {
    version: 8, name: 'NAVDECK ' + kind, glyphs: TILES + 'fonts/{fontstack}/{range}.pbf',
    sources: { ofm: { type: 'vector', url: TILES + 'planet' } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      l('wood', 'fill', 'landcover', { filter: is('class', 'wood', 'grass'), minzoom: 7, paint: { 'fill-color': c.wood, 'fill-opacity': .7 } }),
      l('built', 'fill', 'landuse', { filter: is('class', 'residential', 'suburb', 'industrial', 'commercial'), minzoom: 6, paint: { 'fill-color': c.built } }),
      l('river', 'line', 'waterway', { minzoom: 8, paint: { 'line-color': c.river, 'line-width': w(8, .6, 14, 3) } }),
      l('water', 'fill', 'water', { filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': c.sea, 'fill-outline-color': c.coast } }),
      l('apron', 'fill', 'aeroway', { filter: areas, minzoom: 10, paint: { 'fill-color': c.apron } }),
      l('rail', 'line', 'transportation', { filter: is('class', 'rail'), minzoom: 11, paint: { 'line-color': c.rail, 'line-width': 1 } }),
      l('minor', 'line', 'transportation', { filter: ['all', lines, is('class', 'minor', 'tertiary', 'service')], minzoom: 12, paint: { 'line-color': c.minor, 'line-width': w(12, .5, 16, 5) } }),
      l('road', 'line', 'transportation', { filter: ['all', lines, is('class', 'primary', 'secondary', 'trunk')], minzoom: 8, paint: { 'line-color': c.road, 'line-width': w(8, .5, 16, 9) } }),
      l('motorway', 'line', 'transportation', { filter: ['all', lines, is('class', 'motorway')], minzoom: 6, paint: { 'line-color': c.motorway, 'line-width': w(6, .5, 16, 11) } }),
      l('region', 'line', 'boundary', { filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]], minzoom: 5, paint: { 'line-color': c.region, 'line-width': 1, 'line-dasharray': [3, 2] } }),
      l('border', 'line', 'boundary', { filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1], ['!=', ['get', 'disputed'], 1]], paint: { 'line-color': c.border, 'line-width': w(2, .5, 8, 1.6) } }),
      l('disputed', 'line', 'boundary', { filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1], ['==', ['get', 'disputed'], 1]], paint: { 'line-color': c.border, 'line-width': 1, 'line-dasharray': [2, 2] } }),
      l('taxiway', 'line', 'aeroway', { filter: ['all', lines, is('class', 'taxiway')], minzoom: 11, paint: { 'line-color': c.taxiway, 'line-width': w(11, .5, 14, 2, 17, 12) } }),
      l('runway', 'line', 'aeroway', { filter: ['all', lines, is('class', 'runway')], minzoom: 9, paint: { 'line-color': c.runway, 'line-width': w(9, 1, 12, 3, 14, 8, 17, 46) } }),
      text('runway-name', 'aeroway', ['all', lines, is('class', 'runway'), ['has', 'ref']], w(13, 11, 16, 15), c.airport,
        { min: 12, field: ['get', 'ref'], font: 'Noto Sans Bold', layout: { 'symbol-placement': 'line-center', 'text-offset': [0, -1.3] } }),
      text('sea-name', 'water_name', ['==', ['geometry-type'], 'Point'], w(2, 10, 8, 14), c.water, { font: 'Noto Sans Italic', paint: { 'text-halo-width': 0 } }),
      text('town', 'place', is('class', 'town', 'village'), w(8, 10, 14, 14), c.town, { min: 8 }),
      text('city', 'place', is('class', 'city'), w(4, 10.5, 10, 15), c.city, { min: 4 }),
      text('country', 'place', is('class', 'country'), w(2, 10, 7, 15), c.country, { max: 8, font: 'Noto Sans Bold' }),
      l('airport-dot', 'circle', 'aerodrome_label', { filter: airports, minzoom: 7, maxzoom: 13,
        paint: { 'circle-radius': 3, 'circle-color': c.halo, 'circle-stroke-color': c.airport, 'circle-stroke-width': 1.4 } }),
      text('airport', 'aerodrome_label', airports, w(8, 10.5, 13, 13), c.airport,
        { min: 7, max: 14, field: ['get', 'icao'], font: 'Noto Sans Bold', layout: { 'text-anchor': 'top', 'text-offset': [0, .5] } }),
    ],
  };
}

const add = (tag, props) => new Promise((ok, bad) => { const el = Object.assign(document.createElement(tag), props, { onload: ok, onerror: () => { el.remove(); bad(new Error('not loaded')); } }); document.head.append(el); });
let engine = null;
// MapLibre is about 1 MB, so it is only read when a pilot opens the Live Map
function loadEngine() {
  engine ||= (async () => {
    await Promise.all([add('link', { rel: 'stylesheet', href: 'vendor/maplibre/maplibre-gl.css' }), add('script', { src: 'vendor/maplibre/maplibre-gl.js' })]);
    await add('script', { src: 'vendor/maplibre/leaflet-maplibre-gl.js' });
    // the plugin finishes a zoom on the next frame; the page may have been closed by then
    return L.MaplibreGL.extend({ _transitionEnd(e) { if (this._map) L.Util.requestAnimFrame(() => { if (this._map && this._glMap) this._settle(); }); },
      _settle() {
        const zoom = this._map.getZoom(), center = this._map.getCenter();
        this._resizeContainer();
        L.DomUtil.setTransform(this._glMap._actualCanvas, this._map.latLngToContainerPoint(this._map.getBounds().getNorthWest()), 1);
        this._glMap.once('moveend', () => { if (this._map) this._zoomEnd(); });
        this._glMap.jumpTo({ center, zoom: zoom - 1 });
      } });
  })().catch(e => { engine = null; throw e; });
  return engine;
}

// Puts the chosen map on a Leaflet map. onState gets 'loading', 'ok' or 'down' (NAVDECK's own map is showing).
export function addBasemap(map, kind, onState, skip) {
  let layer = null, gone = false, timer = null, slow = null;
  const drop = () => { clearTimeout(slow); const old = layer; layer = null; if (old) old.remove(); };
  const down = () => { if (gone) return; drop(); onState('down'); clearTimeout(timer); timer = setTimeout(start, RETRY_MS); };
  const back = () => { if (!gone && !layer) { clearTimeout(timer); start(); } };

  function satellite() {
    let fails = 0;
    layer = L.tileLayer(IMAGERY, { attribution: 'Imagery © Esri, Maxar, Earthstar Geographics', maxZoom: 18, maxNativeZoom: 17 });
    layer.on('tileload', () => { fails = 0; onState('ok'); });
    layer.on('tileerror', () => { if (++fails === MAX_FAILS) onState('down'); });   // Leaflet asks again as the map moves
    layer.addTo(map);
  }

  async function vector() {
    const Layer = await loadEngine();
    if (gone) return;
    let fails = 0, good = false;
    const mine = layer = new Layer({ style: mapStyle(kind, skip), attributionControl: { customAttribution: CREDIT }, className: 'lm-gl',
      // easy on the simulator: the low power graphics chip where there is one, no smoothing pass, no fades, no tilt
      canvasContextAttributes: { powerPreference: 'low-power', antialias: false }, fadeDuration: 0, maxPitch: 0,
      pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5), maxTileCacheSize: 60, refreshExpiredTiles: false });
    mine.addTo(map);
    const gl = mine.getMaplibreMap(), box = mine.getContainer();
    const fail = () => setTimeout(() => { if (layer === mine) down(); });
    box.style.opacity = 0;   // NAVDECK's own map stays in view until the first pieces are drawn
    slow = setTimeout(() => { if (!good) fail(); }, START_MS);
    gl.on('sourcedata', e => { if (e.tile && e.tile.state === 'loaded') { fails = 0; good = true; } });
    gl.on('idle', () => { if (good && layer === mine && box.style.opacity !== '1') { clearTimeout(slow); box.style.opacity = 1; onState('ok'); } });
    gl.on('error', e => { if (e.sourceId && (!good || ++fails >= MAX_FAILS)) fail(); });
    gl.on('webglcontextlost', fail);
  }

  async function start() {
    if (gone) return;
    onState('loading');
    try { if (kind === 'satellite') satellite(); else await vector(); } catch { down(); }
  }
  addEventListener('online', back);
  start();
  return { remove() { gone = true; clearTimeout(timer); removeEventListener('online', back); drop(); } };
}
