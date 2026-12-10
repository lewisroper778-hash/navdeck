// Where the sun is, for the day/night effects: the point on Earth where it is overhead, its elevation seen from a
// position, and the outline of the night side for the 2D map. Accurate to well under a degree, plenty for a map.

const rad = Math.PI / 180, deg = 180 / Math.PI;

export function subsolar(date = new Date()) {
  const d = (date.getTime() / 86400000) + 2440587.5 - 2451545.0;      // days since J2000
  const g = (357.529 + 0.98560028 * d) * rad;                           // mean anomaly
  const q = 280.459 + 0.98564736 * d;                                   // mean longitude
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad;  // ecliptic longitude
  const e = (23.439 - 0.00000036 * d) * rad;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;             // hours
  let lon = (ra * deg - gmst * 15) % 360;
  if (lon > 180) lon -= 360; if (lon < -180) lon += 360;
  return { lat: dec * deg, lon };
}

// The sun's elevation in degrees above the horizon at a place (negative: below the horizon).
export function sunElevation(lat, lon, date = new Date()) {
  const s = subsolar(date);
  const p1 = lat * rad, p2 = s.lat * rad, dl = (lon - s.lon) * rad;
  const cosZ = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl);
  return 90 - Math.acos(Math.max(-1, Math.min(1, cosZ))) * deg;
}

// The night side as a polygon (lat/lon pairs) for Leaflet.
export function nightPolygon(date = new Date()) {
  const s = subsolar(date);
  const pts = [];
  const dec = s.lat * rad;
  for (let lon = -180; lon <= 180; lon += 2) {
    const ha = (lon - s.lon) * rad;
    // latitude of the day/night line at this longitude
    const lat = Math.atan(-Math.cos(ha) / Math.tan(dec || 1e-6)) * deg;
    pts.push([lat, lon]);
  }
  const pole = dec > 0 ? -90 : 90;   // the dark pole
  return [[pole, -180], ...pts, [pole, 180]];
}
