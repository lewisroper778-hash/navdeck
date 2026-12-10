// Major cities of the world, for "Below you", the destination screen and local times when the flight plan has no
// time zone. [name, country, lat, lon, standard UTC offset in hours]. Summer time is added for the northern
// countries that use it (see localOffset).

export const CITIES = [
  ['London', 'United Kingdom', 51.51, -0.13, 0], ['Manchester', 'United Kingdom', 53.48, -2.24, 0], ['Birmingham', 'United Kingdom', 52.49, -1.89, 0],
  ['Glasgow', 'United Kingdom', 55.86, -4.25, 0], ['Edinburgh', 'United Kingdom', 55.95, -3.19, 0], ['Belfast', 'United Kingdom', 54.6, -5.93, 0],
  ['Bristol', 'United Kingdom', 51.45, -2.59, 0], ['Newcastle', 'United Kingdom', 54.98, -1.61, 0], ['Leeds', 'United Kingdom', 53.8, -1.55, 0],
  ['Liverpool', 'United Kingdom', 53.41, -2.98, 0], ['Aberdeen', 'United Kingdom', 57.15, -2.09, 0], ['Cardiff', 'United Kingdom', 51.48, -3.18, 0],
  ['Dublin', 'Ireland', 53.35, -6.26, 0], ['Cork', 'Ireland', 51.9, -8.47, 0], ['Reykjavik', 'Iceland', 64.15, -21.94, 0],
  ['Paris', 'France', 48.86, 2.35, 1], ['Lyon', 'France', 45.76, 4.84, 1], ['Marseille', 'France', 43.3, 5.37, 1], ['Nice', 'France', 43.7, 7.27, 1],
  ['Toulouse', 'France', 43.6, 1.44, 1], ['Bordeaux', 'France', 44.84, -0.58, 1], ['Brussels', 'Belgium', 50.85, 4.35, 1], ['Amsterdam', 'Netherlands', 52.37, 4.9, 1],
  ['Rotterdam', 'Netherlands', 51.92, 4.48, 1], ['Luxembourg', 'Luxembourg', 49.61, 6.13, 1], ['Berlin', 'Germany', 52.52, 13.4, 1], ['Hamburg', 'Germany', 53.55, 9.99, 1],
  ['Munich', 'Germany', 48.14, 11.58, 1], ['Frankfurt', 'Germany', 50.11, 8.68, 1], ['Cologne', 'Germany', 50.94, 6.96, 1], ['Düsseldorf', 'Germany', 51.23, 6.78, 1],
  ['Stuttgart', 'Germany', 48.78, 9.18, 1], ['Zurich', 'Switzerland', 47.38, 8.54, 1], ['Geneva', 'Switzerland', 46.2, 6.14, 1], ['Vienna', 'Austria', 48.21, 16.37, 1],
  ['Prague', 'Czechia', 50.08, 14.44, 1], ['Warsaw', 'Poland', 52.23, 21.01, 1], ['Kraków', 'Poland', 50.06, 19.94, 1], ['Budapest', 'Hungary', 47.5, 19.04, 1],
  ['Copenhagen', 'Denmark', 55.68, 12.57, 1], ['Oslo', 'Norway', 59.91, 10.75, 1], ['Bergen', 'Norway', 60.39, 5.32, 1], ['Stockholm', 'Sweden', 59.33, 18.07, 1],
  ['Gothenburg', 'Sweden', 57.71, 11.97, 1], ['Helsinki', 'Finland', 60.17, 24.94, 2], ['Tallinn', 'Estonia', 59.44, 24.75, 2], ['Riga', 'Latvia', 56.95, 24.11, 2],
  ['Vilnius', 'Lithuania', 54.69, 25.28, 2], ['Madrid', 'Spain', 40.42, -3.7, 1], ['Barcelona', 'Spain', 41.39, 2.17, 1], ['Valencia', 'Spain', 39.47, -0.38, 1],
  ['Málaga', 'Spain', 36.72, -4.42, 1], ['Palma', 'Spain', 39.57, 2.65, 1], ['Seville', 'Spain', 37.39, -5.98, 1], ['Bilbao', 'Spain', 43.26, -2.93, 1],
  ['Las Palmas', 'Spain', 28.12, -15.44, 0], ['Santa Cruz de Tenerife', 'Spain', 28.46, -16.25, 0], ['Lisbon', 'Portugal', 38.72, -9.14, 0], ['Porto', 'Portugal', 41.15, -8.61, 0],
  ['Faro', 'Portugal', 37.02, -7.93, 0], ['Funchal', 'Portugal', 32.65, -16.91, 0], ['Rome', 'Italy', 41.9, 12.5, 1], ['Milan', 'Italy', 45.46, 9.19, 1], ['Venice', 'Italy', 45.44, 12.32, 1],
  ['Naples', 'Italy', 40.85, 14.27, 1], ['Florence', 'Italy', 43.77, 11.26, 1], ['Turin', 'Italy', 45.07, 7.69, 1], ['Palermo', 'Italy', 38.12, 13.36, 1], ['Catania', 'Italy', 37.5, 15.09, 1],
  ['Bologna', 'Italy', 44.49, 11.34, 1], ['Valletta', 'Malta', 35.9, 14.51, 1], ['Athens', 'Greece', 37.98, 23.73, 2], ['Thessaloniki', 'Greece', 40.64, 22.94, 2],
  ['Heraklion', 'Greece', 35.34, 25.13, 2], ['Rhodes', 'Greece', 36.43, 28.22, 2], ['Larnaca', 'Cyprus', 34.92, 33.63, 2], ['Istanbul', 'Türkiye', 41.01, 28.98, 3, true],
  ['Ankara', 'Türkiye', 39.93, 32.86, 3, true], ['Antalya', 'Türkiye', 36.9, 30.7, 3, true], ['Izmir', 'Türkiye', 38.42, 27.14, 3, true], ['Dalaman', 'Türkiye', 36.77, 28.8, 3, true],
  ['Sofia', 'Bulgaria', 42.7, 23.32, 2], ['Bucharest', 'Romania', 44.43, 26.1, 2], ['Belgrade', 'Serbia', 44.79, 20.45, 1], ['Zagreb', 'Croatia', 45.81, 15.98, 1],
  ['Split', 'Croatia', 43.51, 16.44, 1], ['Dubrovnik', 'Croatia', 42.65, 18.09, 1], ['Ljubljana', 'Slovenia', 46.06, 14.51, 1], ['Sarajevo', 'Bosnia and Herzegovina', 43.86, 18.41, 1],
  ['Tirana', 'Albania', 41.33, 19.82, 1], ['Skopje', 'North Macedonia', 42, 21.43, 1], ['Kyiv', 'Ukraine', 50.45, 30.52, 2], ['Minsk', 'Belarus', 53.9, 27.56, 3, true],
  ['Moscow', 'Russia', 55.76, 37.62, 3, true], ['Saint Petersburg', 'Russia', 59.93, 30.36, 3, true], ['Tbilisi', 'Georgia', 41.72, 44.79, 4, true], ['Yerevan', 'Armenia', 40.18, 44.51, 4, true],
  ['Baku', 'Azerbaijan', 40.41, 49.87, 4, true], ['Tel Aviv', 'Israel', 32.09, 34.78, 2], ['Amman', 'Jordan', 31.95, 35.93, 3, true], ['Beirut', 'Lebanon', 33.89, 35.5, 2],
  ['Cairo', 'Egypt', 30.04, 31.24, 2], ['Sharm el-Sheikh', 'Egypt', 27.92, 34.33, 2], ['Hurghada', 'Egypt', 27.26, 33.81, 2], ['Riyadh', 'Saudi Arabia', 24.71, 46.68, 3, true],
  ['Jeddah', 'Saudi Arabia', 21.49, 39.19, 3, true], ['Dubai', 'United Arab Emirates', 25.2, 55.27, 4, true], ['Abu Dhabi', 'United Arab Emirates', 24.45, 54.38, 4, true],
  ['Doha', 'Qatar', 25.29, 51.53, 3, true], ['Kuwait City', 'Kuwait', 29.38, 47.99, 3, true], ['Manama', 'Bahrain', 26.23, 50.59, 3, true], ['Muscat', 'Oman', 23.59, 58.41, 4, true],
  ['Tehran', 'Iran', 35.69, 51.39, 3.5, true], ['Baghdad', 'Iraq', 33.31, 44.36, 3, true], ['Karachi', 'Pakistan', 24.86, 67.01, 5, true], ['Lahore', 'Pakistan', 31.55, 74.34, 5, true],
  ['Islamabad', 'Pakistan', 33.68, 73.05, 5, true], ['Delhi', 'India', 28.61, 77.21, 5.5, true], ['Mumbai', 'India', 19.08, 72.88, 5.5, true], ['Bengaluru', 'India', 12.97, 77.59, 5.5, true],
  ['Chennai', 'India', 13.08, 80.27, 5.5, true], ['Kolkata', 'India', 22.57, 88.36, 5.5, true], ['Hyderabad', 'India', 17.39, 78.49, 5.5, true], ['Colombo', 'Sri Lanka', 6.93, 79.86, 5.5, true],
  ['Malé', 'Maldives', 4.18, 73.51, 5, true], ['Kathmandu', 'Nepal', 27.72, 85.32, 5.75, true], ['Dhaka', 'Bangladesh', 23.81, 90.41, 6, true], ['Tashkent', 'Uzbekistan', 41.3, 69.24, 5, true],
  ['Almaty', 'Kazakhstan', 43.24, 76.89, 5, true], ['Astana', 'Kazakhstan', 51.17, 71.45, 5, true], ['Bangkok', 'Thailand', 13.76, 100.5, 7, true], ['Phuket', 'Thailand', 7.88, 98.39, 7, true],
  ['Hanoi', 'Vietnam', 21.03, 105.85, 7, true], ['Ho Chi Minh City', 'Vietnam', 10.82, 106.63, 7, true], ['Kuala Lumpur', 'Malaysia', 3.14, 101.69, 8, true], ['Singapore', 'Singapore', 1.35, 103.82, 8, true],
  ['Jakarta', 'Indonesia', -6.21, 106.85, 7, true], ['Denpasar', 'Indonesia', -8.65, 115.22, 8, true], ['Manila', 'Philippines', 14.6, 120.98, 8, true], ['Hong Kong', 'China', 22.32, 114.17, 8, true],
  ['Taipei', 'Taiwan', 25.03, 121.57, 8, true], ['Shanghai', 'China', 31.23, 121.47, 8, true], ['Beijing', 'China', 39.9, 116.41, 8, true], ['Guangzhou', 'China', 23.13, 113.26, 8, true],
  ['Chengdu', 'China', 30.57, 104.07, 8, true], ['Seoul', 'South Korea', 37.57, 126.98, 9, true], ['Busan', 'South Korea', 35.18, 129.08, 9, true], ['Tokyo', 'Japan', 35.68, 139.69, 9, true],
  ['Osaka', 'Japan', 34.69, 135.5, 9, true], ['Sapporo', 'Japan', 43.06, 141.35, 9, true], ['Fukuoka', 'Japan', 33.59, 130.4, 9, true], ['Ulaanbaatar', 'Mongolia', 47.89, 106.91, 8, true],
  ['Sydney', 'Australia', -33.87, 151.21, 10, true], ['Melbourne', 'Australia', -37.81, 144.96, 10, true], ['Brisbane', 'Australia', -27.47, 153.03, 10, true], ['Perth', 'Australia', -31.95, 115.86, 8, true],
  ['Adelaide', 'Australia', -34.93, 138.6, 9.5, true], ['Darwin', 'Australia', -12.46, 130.84, 9.5, true], ['Cairns', 'Australia', -16.92, 145.77, 10, true], ['Auckland', 'New Zealand', -36.85, 174.76, 12, true],
  ['Wellington', 'New Zealand', -41.29, 174.78, 12, true], ['Christchurch', 'New Zealand', -43.53, 172.64, 12, true], ['Nadi', 'Fiji', -17.8, 177.42, 12, true], ['Honolulu', 'United States', 21.31, -157.86, -10, true],
  ['Anchorage', 'United States', 61.22, -149.9, -9], ['Seattle', 'United States', 47.61, -122.33, -8], ['Portland', 'United States', 45.52, -122.68, -8], ['San Francisco', 'United States', 37.77, -122.42, -8],
  ['Los Angeles', 'United States', 34.05, -118.24, -8], ['San Diego', 'United States', 32.72, -117.16, -8], ['Las Vegas', 'United States', 36.17, -115.14, -8], ['Phoenix', 'United States', 33.45, -112.07, -7, true],
  ['Salt Lake City', 'United States', 40.76, -111.89, -7], ['Denver', 'United States', 39.74, -104.99, -7], ['Dallas', 'United States', 32.78, -96.8, -6], ['Houston', 'United States', 29.76, -95.37, -6],
  ['Austin', 'United States', 30.27, -97.74, -6], ['Chicago', 'United States', 41.88, -87.63, -6], ['Minneapolis', 'United States', 44.98, -93.27, -6], ['St. Louis', 'United States', 38.63, -90.2, -6],
  ['New Orleans', 'United States', 29.95, -90.07, -6], ['Nashville', 'United States', 36.16, -86.78, -6], ['Atlanta', 'United States', 33.75, -84.39, -5], ['Miami', 'United States', 25.76, -80.19, -5],
  ['Orlando', 'United States', 28.54, -81.38, -5], ['Tampa', 'United States', 27.95, -82.46, -5], ['Charlotte', 'United States', 35.23, -80.84, -5], ['Washington', 'United States', 38.91, -77.04, -5],
  ['Philadelphia', 'United States', 39.95, -75.17, -5], ['New York', 'United States', 40.71, -74.01, -5], ['Boston', 'United States', 42.36, -71.06, -5], ['Detroit', 'United States', 42.33, -83.05, -5],
  ['Toronto', 'Canada', 43.65, -79.38, -5], ['Montreal', 'Canada', 45.5, -73.57, -5], ['Ottawa', 'Canada', 45.42, -75.7, -5], ['Halifax', 'Canada', 44.65, -63.58, -4],
  ['St. John\'s', 'Canada', 47.56, -52.71, -3.5], ['Winnipeg', 'Canada', 49.9, -97.14, -6], ['Calgary', 'Canada', 51.05, -114.07, -7], ['Edmonton', 'Canada', 53.55, -113.49, -7],
  ['Vancouver', 'Canada', 49.28, -123.12, -8], ['Mexico City', 'Mexico', 19.43, -99.13, -6, true], ['Cancún', 'Mexico', 21.16, -86.85, -5, true], ['Guadalajara', 'Mexico', 20.67, -103.35, -6, true],
  ['Havana', 'Cuba', 23.11, -82.37, -5], ['Nassau', 'Bahamas', 25.05, -77.36, -5], ['Montego Bay', 'Jamaica', 18.47, -77.92, -5, true], ['Punta Cana', 'Dominican Republic', 18.58, -68.4, -4, true],
  ['San Juan', 'Puerto Rico', 18.47, -66.11, -4, true], ['Bridgetown', 'Barbados', 13.1, -59.61, -4, true], ['Panama City', 'Panama', 8.98, -79.52, -5, true], ['San José', 'Costa Rica', 9.93, -84.08, -6, true],
  ['Bogotá', 'Colombia', 4.71, -74.07, -5, true], ['Lima', 'Peru', -12.05, -77.04, -5, true], ['Quito', 'Ecuador', -0.18, -78.47, -5, true], ['Caracas', 'Venezuela', 10.48, -66.9, -4, true],
  ['Santiago', 'Chile', -33.45, -70.67, -4, true], ['Buenos Aires', 'Argentina', -34.6, -58.38, -3, true], ['Montevideo', 'Uruguay', -34.9, -56.16, -3, true], ['São Paulo', 'Brazil', -23.55, -46.63, -3, true],
  ['Rio de Janeiro', 'Brazil', -22.91, -43.17, -3, true], ['Brasília', 'Brazil', -15.79, -47.88, -3, true], ['Recife', 'Brazil', -8.05, -34.88, -3, true], ['Manaus', 'Brazil', -3.12, -60.02, -4, true],
  ['Casablanca', 'Morocco', 33.57, -7.59, 1, true], ['Marrakesh', 'Morocco', 31.63, -7.99, 1, true], ['Agadir', 'Morocco', 30.43, -9.6, 1, true], ['Algiers', 'Algeria', 36.75, 3.06, 1, true],
  ['Tunis', 'Tunisia', 36.81, 10.18, 1, true], ['Tripoli', 'Libya', 32.89, 13.19, 2, true], ['Dakar', 'Senegal', 14.72, -17.47, 0, true], ['Lagos', 'Nigeria', 6.52, 3.38, 1, true],
  ['Abuja', 'Nigeria', 9.08, 7.4, 1, true], ['Accra', 'Ghana', 5.6, -0.19, 0, true], ['Addis Ababa', 'Ethiopia', 9.03, 38.74, 3, true], ['Nairobi', 'Kenya', -1.29, 36.82, 3, true],
  ['Mombasa', 'Kenya', -4.04, 39.67, 3, true], ['Dar es Salaam', 'Tanzania', -6.79, 39.21, 3, true], ['Zanzibar', 'Tanzania', -6.17, 39.2, 3, true], ['Kigali', 'Rwanda', -1.95, 30.06, 2, true],
  ['Entebbe', 'Uganda', 0.05, 32.46, 3, true], ['Khartoum', 'Sudan', 15.5, 32.56, 2, true], ['Luanda', 'Angola', -8.84, 13.23, 1, true], ['Johannesburg', 'South Africa', -26.2, 28.05, 2, true],
  ['Cape Town', 'South Africa', -33.92, 18.42, 2, true], ['Durban', 'South Africa', -29.86, 31.02, 2, true], ['Windhoek', 'Namibia', -22.56, 17.08, 2, true], ['Mauritius', 'Mauritius', -20.16, 57.5, 4, true],
  ['Seychelles', 'Seychelles', -4.62, 55.45, 4, true], ['Antananarivo', 'Madagascar', -18.88, 47.51, 3, true], ['Nuuk', 'Greenland', 64.18, -51.72, -2, true], ['Gander', 'Canada', 48.95, -54.6, -3.5],
];

const rad = Math.PI / 180;
export const distNm = (a, b, c, d) => { const x = Math.sin((c - a) * rad / 2) ** 2 + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin((d - b) * rad / 2) ** 2; return 3440.065 * 2 * Math.asin(Math.sqrt(x)); };
export const bearing = (a, b, c, d) => { const y = Math.sin((d - b) * rad) * Math.cos(c * rad), x = Math.cos(a * rad) * Math.sin(c * rad) - Math.sin(a * rad) * Math.cos(c * rad) * Math.cos((d - b) * rad); return (Math.atan2(y, x) / rad + 360) % 360; };
export const compass = deg => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(((deg % 360) + 360) % 360 / 45) % 8];

export function nearestCity(lat, lon) {
  let best = null, bd = Infinity;
  for (const c of CITIES) { const d = distNm(lat, lon, c[2], c[3]); if (d < bd) { bd = d; best = c; } }
  return best ? { name: best[0], country: best[1], lat: best[2], lon: best[3], tz: best[4], noDst: !!best[5], nm: bd, brg: bearing(lat, lon, best[2], best[3]) } : null;
}

// European / North American summer time: last Sunday of March to last Sunday of October (EU), second Sunday of
// March to first Sunday of November (North America). Southern-hemisphere places are listed without it.
function summer(lon, date) {
  const y = date.getUTCFullYear();
  const lastSun = m => { const d = new Date(Date.UTC(y, m + 1, 0)); return new Date(Date.UTC(y, m, d.getUTCDate() - d.getUTCDay(), 1)); };
  const nthSun = (m, n) => { const d = new Date(Date.UTC(y, m, 1)); return new Date(Date.UTC(y, m, 1 + ((7 - d.getUTCDay()) % 7) + 7 * (n - 1), 7)); };
  if (lon < -30) return date >= nthSun(2, 2) && date < nthSun(10, 1);
  return date >= lastSun(2) && date < lastSun(9);
}

// Hours from UTC at a place: from the flight plan when it has them, else from the nearest listed city, else the
// longitude.
export function localOffset(lat, lon, planTz, date = new Date()) {
  if (planTz != null && isFinite(planTz)) return planTz;
  const c = lat != null ? nearestCity(lat, lon) : null;
  if (c && c.nm < 250) return c.tz + (!c.noDst && lat > 0 && summer(lon, date) ? 1 : 0);
  return lon != null ? Math.round(lon / 15) : 0;
}

export const cityFor = (lat, lon, fallback) => { const c = lat != null ? nearestCity(lat, lon) : null; return c && c.nm < 40 ? c.name : fallback; };
