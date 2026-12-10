// Airline looks for the IFE: colours for the screens and the livery on the 3D aircraft, picked from the airline
// you are flying (from the flight number or callsign). Names and colours only: no logos or artwork.
// Unknown airlines get a colour of their own, worked out from their code, so every airline looks different.

const T = (name, primary, accent, bg, tail, belly, stripe) => ({ name, primary, accent, bg, livery: { body: '#f4f6f8', tail, belly: belly || '#c9d1d9', stripe: stripe || tail, engine: tail } });

export const THEMES = {
  BAW: T('British Airways', '#2b5ca8', '#d4202c', '#0b1630', '#1d3d7a', '#1d3d7a', '#d4202c'),
  VIR: T('Virgin Atlantic', '#d4202c', '#7b1fa2', '#1a0710', '#d4202c', '#f4f6f8', '#7b1fa2'),
  EZY: T('easyJet', '#ff6600', '#ffffff', '#1a0e05', '#ff6600', '#f4f6f8', '#ff6600'),
  RYR: T('Ryanair', '#1b3f8b', '#f1c933', '#08132b', '#1b3f8b', '#1b3f8b', '#f1c933'),
  DLH: T('Lufthansa', '#f9b000', '#0a1d3d', '#081226', '#0a1d3d', '#c9d1d9', '#0a1d3d'),
  AFR: T('Air France', '#1c4ea2', '#e2202c', '#08132b', '#f4f6f8', '#c9d1d9', '#e2202c'),
  KLM: T('KLM', '#00a1de', '#ffffff', '#04202e', '#00a1de', '#00a1de', '#00a1de'),
  UAE: T('Emirates', '#d71921', '#c8a85a', '#1a0d08', '#d71921', '#f4f6f8', '#c8a85a'),
  QTR: T('Qatar Airways', '#5c0632', '#a8a8a8', '#14040c', '#5c0632', '#c9d1d9', '#5c0632'),
  ETD: T('Etihad', '#bd8b13', '#6b5a3e', '#14100a', '#bd8b13', '#d9cbb0', '#bd8b13'),
  SIA: T('Singapore Airlines', '#f2a900', '#1d2f6f', '#0a1029', '#1d2f6f', '#c9d1d9', '#f2a900'),
  CPA: T('Cathay Pacific', '#006564', '#c4c8c4', '#031716', '#006564', '#c9d1d9', '#006564'),
  QFA: T('Qantas', '#e40000', '#ffffff', '#1a0505', '#e40000', '#c9d1d9', '#e40000'),
  AAL: T('American Airlines', '#0078d2', '#c30019', '#07152a', '#9da6ab', '#9da6ab', '#c30019'),
  DAL: T('Delta', '#c8102e', '#003268', '#0a0f22', '#003268', '#003268', '#c8102e'),
  UAL: T('United', '#005daa', '#ffffff', '#06142a', '#002244', '#005daa', '#005daa'),
  SWA: T('Southwest', '#304cb2', '#f9b612', '#08102b', '#304cb2', '#e01933', '#f9b612'),
  JBU: T('JetBlue', '#0033a0', '#6cace4', '#050d26', '#0033a0', '#0033a0', '#6cace4'),
  ACA: T('Air Canada', '#d22630', '#111111', '#140608', '#111111', '#c9d1d9', '#d22630'),
  WJA: T('WestJet', '#00aaa5', '#003c71', '#03181c', '#00aaa5', '#c9d1d9', '#003c71'),
  IBE: T('Iberia', '#d7192d', '#ffc72c', '#1a0608', '#d7192d', '#c9d1d9', '#ffc72c'),
  VLG: T('Vueling', '#ffcc00', '#555555', '#1a1604', '#ffcc00', '#c9d1d9', '#555555'),
  SWR: T('Swiss', '#e30613', '#ffffff', '#1a0507', '#e30613', '#c9d1d9', '#e30613'),
  AUA: T('Austrian', '#e30613', '#ffffff', '#1a0507', '#e30613', '#e30613', '#e30613'),
  SAS: T('SAS', '#000a8a', '#c8b18b', '#030628', '#000a8a', '#c9d1d9', '#000a8a'),
  FIN: T('Finnair', '#0b1560', '#ffffff', '#040824', '#0b1560', '#c9d1d9', '#0b1560'),
  TAP: T('TAP Air Portugal', '#e30613', '#00a650', '#160507', '#00a650', '#c9d1d9', '#e30613'),
  THY: T('Turkish Airlines', '#c70a0c', '#ffffff', '#170405', '#c70a0c', '#c9d1d9', '#c70a0c'),
  WZZ: T('Wizz Air', '#c6007e', '#2b2d84', '#14041a', '#c6007e', '#2b2d84', '#c6007e'),
  EIN: T('Aer Lingus', '#008272', '#6dc8bf', '#031a17', '#008272', '#6dc8bf', '#008272'),
  ANA: T('ANA', '#13448f', '#00a3e0', '#061328', '#13448f', '#c9d1d9', '#00a3e0'),
  JAL: T('Japan Airlines', '#cc0000', '#ffffff', '#170404', '#f4f6f8', '#c9d1d9', '#cc0000'),
  KAL: T('Korean Air', '#00a2e5', '#c9a96e', '#041a26', '#00a2e5', '#9fd3ef', '#00a2e5'),
  TUI: T('TUI', '#70cbf4', '#d40e14', '#061b28', '#70cbf4', '#70cbf4', '#d40e14'),
  JET2: T('Jet2', '#d40e14', '#ffffff', '#170405', '#d40e14', '#c9d1d9', '#d40e14'),
  EXS: T('Jet2', '#d40e14', '#ffffff', '#170405', '#d40e14', '#c9d1d9', '#d40e14'),
  LOG: T('Loganair', '#1a3f8c', '#e4002b', '#07132b', '#1a3f8c', '#c9d1d9', '#e4002b'),
};

const hsl = (h, s, l) => `hsl(${h} ${s}% ${l}%)`;

// A look for any airline: a known one, or one made from its code; the company name in Settings for your own.
export function themeFor(code, name, company) {
  const c = String(code || '').toUpperCase();
  if (THEMES[c]) return { code: c, ...THEMES[c] };
  let hash = 0;
  for (const ch of c || String(company || 'NAVDECK')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  const primary = hsl(hue, 70, 55), accent = hsl((hue + 40) % 360, 75, 62);
  return { code: c, name: name || company || 'NAVDECK Air', primary, accent, bg: hsl(hue, 45, 7),
    livery: { body: '#f4f6f8', tail: hsl(hue, 65, 40), belly: '#c9d1d9', stripe: hsl((hue + 40) % 360, 70, 50), engine: hsl(hue, 65, 40) } };
}
