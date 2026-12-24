// The phases of a flight in the order they are flown, for the phase rail on the Flight page and the flight strip.
// Each phase starts at a recorded time: boarding open, off blocks, take-off, top of climb and top of descent
// (when the NavLog has them), landing and on blocks. The current phase is the last one that has started.
import { S } from './core.js';

export function flightPhases(f = S.flight) {
  const t = f?.times || {};
  const nav = f?.navlog || [];
  const toc = nav.find(x => x.type === 'toc'), tod = nav.find(x => x.type === 'tod');
  const list = [
    { id: 'gate', label: t.boardOpen ? 'Boarding' : 'At the gate', at: t.boardOpen || null },
    { id: 'taxiout', label: 'Taxi out', at: t.out || null },
    ...(toc && tod ? [
      { id: 'climb', label: 'Climb', at: t.off || null },
      { id: 'cruise', label: 'Cruise', at: (t.off && toc.ata) || null },
      { id: 'descent', label: 'Descent', at: (t.off && tod.ata) || null },
    ] : [{ id: 'air', label: 'Airborne', at: t.off || null }]),
    { id: 'taxiin', label: 'Taxi in', at: t.on || null },
    { id: 'blocks', label: 'On blocks', at: t.in || null },
  ];
  let cur = 0;
  list.forEach((p, i) => { if (p.at) cur = i; });
  return { list, cur, closed: !!f?.closed };
}

// One word or two for where the flight is now, for the flight strip and the Flight page.
export function phaseLabel(f = S.flight) {
  if (!f?.dep) return 'No flight';
  if (f.closed) return 'Closed';
  if (f.diversion && !f.times?.on) return 'Diverting to ' + f.diversion.to;
  const { list, cur } = flightPhases(f);
  return list[cur].label;
}
