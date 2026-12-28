// Ops: company messages, turnaround and delays (OCC) and ground services (GSX remote and receipts) on one page.
import { S, h } from '../core.js';
import { embed, section, sectionBar, watchSections } from '../sections.js';
import occ from './occ.js';
import gsx from './gsx.js';
import { cabinCard } from '../cabin.js';

let occEl = null, cabinEl = null, root = null, stop = null;

function bar() {
  const unread = Object.values(S.flight.occ.messages || {}).filter(m => !m.ack).length;
  const receipts = (S.flight.gsx?.receipts || []).length;
  return sectionBar('ops', [
    ['occ', 'Company (OCC)', unread ? { text: String(unread), cls: 'bad' } : null],
    ['gsx', 'Ground services', receipts ? { text: String(receipts), cls: '' } : null],
  ]);
}

export default {
  deps: ['flight', 'settings'],
  mount(el) {
    root = el;
    occEl = h('div');
    occEl.append(...embed(occ));
    const gsxEl = h('div');
    gsx.mount(gsxEl);
    gsxEl.querySelector(':scope > .page-head')?.remove();
    el.append(bar(),
      section('occ', 'Company', 'Messages from operations and delay codes', occEl),
      section('gsx', 'Ground services', 'GSX remote, receipts and airport charges', ...gsxEl.childNodes));
    cabinEl = null;   // 3.1: the cabin IFE is switched off in this release
    stop = watchSections(el);
  },
  update() {
    root.querySelector('.secbar')?.replaceWith(bar());
    occEl.replaceChildren(...embed(occ));
    if (cabinEl && !(cabinEl.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA')) cabinEl.replaceChildren(cabinCard());
    gsx.update();
    root.dispatchEvent(new Event('scroll'));
  },
  unmount() { stop?.(); stop = null; root = occEl = null; },
};
