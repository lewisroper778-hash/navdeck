// Aircraft names for ICAO type designators, for the Live traffic panel. Unknown types show the designator only.
const TYPES = {
  A19N: 'Airbus A319neo', A20N: 'Airbus A320neo', A21N: 'Airbus A321neo', A318: 'Airbus A318', A319: 'Airbus A319', A320: 'Airbus A320', A321: 'Airbus A321',
  A306: 'Airbus A300-600', A310: 'Airbus A310', A332: 'Airbus A330-200', A333: 'Airbus A330-300', A338: 'Airbus A330-800neo', A339: 'Airbus A330-900neo',
  A342: 'Airbus A340-200', A343: 'Airbus A340-300', A345: 'Airbus A340-500', A346: 'Airbus A340-600', A359: 'Airbus A350-900', A35K: 'Airbus A350-1000',
  A388: 'Airbus A380-800', BCS1: 'Airbus A220-100', BCS3: 'Airbus A220-300', A400: 'Airbus A400M',
  B712: 'Boeing 717', B732: 'Boeing 737-200', B733: 'Boeing 737-300', B734: 'Boeing 737-400', B735: 'Boeing 737-500', B736: 'Boeing 737-600', B737: 'Boeing 737-700',
  B738: 'Boeing 737-800', B739: 'Boeing 737-900', B37M: 'Boeing 737 MAX 7', B38M: 'Boeing 737 MAX 8', B39M: 'Boeing 737 MAX 9', B3XM: 'Boeing 737 MAX 10',
  B742: 'Boeing 747-200', B744: 'Boeing 747-400', B748: 'Boeing 747-8', B74F: 'Boeing 747 Freighter', B752: 'Boeing 757-200', B753: 'Boeing 757-300',
  B762: 'Boeing 767-200', B763: 'Boeing 767-300', B764: 'Boeing 767-400', B772: 'Boeing 777-200', B77L: 'Boeing 777-200LR', B773: 'Boeing 777-300',
  B77W: 'Boeing 777-300ER', B778: 'Boeing 777-8', B779: 'Boeing 777-9', B788: 'Boeing 787-8', B789: 'Boeing 787-9', B78X: 'Boeing 787-10',
  MD11: 'McDonnell Douglas MD-11', MD82: 'McDonnell Douglas MD-82', MD83: 'McDonnell Douglas MD-83', MD88: 'McDonnell Douglas MD-88', DC10: 'McDonnell Douglas DC-10',
  E170: 'Embraer 170', E175: 'Embraer 175', E190: 'Embraer 190', E195: 'Embraer 195', E290: 'Embraer E190-E2', E295: 'Embraer E195-E2', E75L: 'Embraer 175',
  CRJ2: 'Bombardier CRJ200', CRJ7: 'Bombardier CRJ700', CRJ9: 'Bombardier CRJ900', CRJX: 'Bombardier CRJ1000',
  AT43: 'ATR 42-300', AT45: 'ATR 42-500', AT72: 'ATR 72', AT75: 'ATR 72-500', AT76: 'ATR 72-600', DH8A: 'Dash 8-100', DH8B: 'Dash 8-200', DH8C: 'Dash 8-300', DH8D: 'Dash 8-400',
  B461: 'BAe 146-100', B462: 'BAe 146-200', B463: 'BAe 146-300', RJ85: 'Avro RJ85', RJ1H: 'Avro RJ100', CONC: 'Concorde', F70: 'Fokker 70', F100: 'Fokker 100',
  C172: 'Cessna 172 Skyhawk', C152: 'Cessna 152', C182: 'Cessna 182', C208: 'Cessna 208 Caravan', C25A: 'Cessna Citation CJ2', C25C: 'Cessna Citation CJ4', C700: 'Cessna Citation Longitude',
  P28A: 'Piper PA-28', PA34: 'Piper Seneca', SR22: 'Cirrus SR22', SF50: 'Cirrus Vision Jet', DA40: 'Diamond DA40', DA42: 'Diamond DA42', DA62: 'Diamond DA62',
  BE58: 'Beechcraft Baron', BE36: 'Beechcraft Bonanza', B350: 'Beechcraft King Air 350', BE20: 'Beechcraft King Air 200', PC12: 'Pilatus PC-12', PC6T: 'Pilatus Porter',
  TBM9: 'Daher TBM 900', TBM8: 'Daher TBM 850', DHC2: 'DHC-2 Beaver', DHC6: 'DHC-6 Twin Otter', GLF6: 'Gulfstream G650', GL7T: 'Bombardier Global 7500',
  CL60: 'Bombardier Challenger 600', H25B: 'Hawker 800', E55P: 'Embraer Phenom 300', HDJT: 'HondaJet', A124: 'Antonov An-124', C17: 'Boeing C-17', C130: 'Lockheed C-130',
  F18: 'F/A-18 Hornet', F35: 'F-35 Lightning II', EC35: 'Airbus H135', H160: 'Airbus H160', B06: 'Bell 206', R44: 'Robinson R44',
};

export const aircraftName = code => TYPES[String(code || '').toUpperCase().trim()] || '';
