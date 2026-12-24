// Pages made of sections (Flight, Ops): a sticky section bar and helpers to place another page's cards inside a section.
import { h } from './core.js';

// The cards another page module draws, without its page title.
export function embed(mod) {
  const tmp = h('div');
  mod.render(tmp);
  tmp.querySelector(':scope > .page-head')?.remove();
  return [...tmp.childNodes];
}

export function section(id, title, sub, ...content) {
  return h('section', { class: 'sec', id: 'sec-' + id, 'data-sec': id },
    title && h('div', { class: 'sec-head' }, h('span', { class: 'sec-tick' }), h('h2', null, title), sub && h('small', null, sub)),
    ...content);
}

// The bar at the top of a sectioned page. Tapping a section scrolls to it; the section in view is lit up.
export function sectionBar(page, items, ...actions) {
  return h('nav', { class: 'secbar', 'aria-label': 'Sections' }, items.filter(Boolean).map(([id, label, note]) =>
    h('a', { href: `#${page}/${id}`, 'data-for': id }, label, note ? h('span', { class: 'secbar-note ' + (note.cls || '') }, note.text) : null)),
    actions.length ? h('div', { class: 'secbar-actions' }, ...actions) : null);
}

// Keep the bar in step with scrolling. Returns a function that stops it.
export function watchSections(view) {
  let raf = 0;
  const onScroll = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const secs = [...view.querySelectorAll('.sec')];
      if (!secs.length) return;
      // the section under the deck and the section bar (the page scrolls beneath both) is the one in view
      const bar = view.querySelector('.secbar');
      const top = (document.getElementById('deck')?.offsetHeight || 0) + (bar ? bar.offsetHeight : 0) + 30;
      let cur = secs[0];
      for (const s of secs) if (s.getBoundingClientRect().top <= top) cur = s;
      if (view.scrollTop + view.clientHeight >= view.scrollHeight - 4) cur = secs[secs.length - 1];
      view.querySelectorAll('.secbar a').forEach(a => a.classList.toggle('on', a.dataset.for === cur.dataset.sec));
    });
  };
  view.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  return () => view.removeEventListener('scroll', onScroll);
}

// The two views of the Route page: the NavLog and live VATSIM traffic.
export function routeTabs(active) {
  return h('div', { class: 'seg route-seg', role: 'tablist' },
    [['navlog', 'NavLog'], ['live', 'Live traffic']].map(([id, label]) =>
      h('a', { href: '#' + id, role: 'tab', class: id === active ? 'on' : '', 'aria-selected': id === active ? 'true' : 'false' }, label)));
}
