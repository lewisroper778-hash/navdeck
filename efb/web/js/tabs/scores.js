// Pax & profit: how the passengers rated this flight and what it earned, with its punctuality, and the airline's
// balance over all your flights.
import { S, h } from '../core.js';
import { career } from '../career.js';
import { paxCard, econCard, otpCard } from '../scorecards.js';
import { airlineCard } from './pilot.js';

export default {
  deps: ['flight', 'history', 'settings'],
  render(root) {
    const f = S.flight;
    root.append(
      h('div', { class: 'page-head' }, h('h2', null, 'Passengers and profit'),
        h('span', { class: 'muted' }, f.dep ? `${f.flightNo || f.callsign || ''} ${f.dep}–${f.diversion?.to || f.arr || ''}` : 'No flight loaded')),
      h('div', { class: 'grid' }, paxCard(f), econCard(f), otpCard(f), airlineCard(career(S.history))));
  },
};
