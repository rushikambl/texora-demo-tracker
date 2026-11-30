import { STATUS_LABEL } from '../domain/leads';
import { tabsOf } from '../domain/access';
import { can } from '../domain/roles';
import { session } from '../session';
import { state } from '../state';
import { on } from '../ui/actions';
import { closeSheet, openSheet } from '../ui/sheets';
import { el, esc, html, input } from '../utils/dom';
import { digits } from '../utils/format';
import { openDetail } from '../sheets/leadDetail';
import { openLeadForm } from '../sheets/leadForm';
import { openImport } from '../sheets/importSheet';
import { go, TAB_TITLE, type Tab } from './nav';

type Item = { label: string; hint: string; run: () => void };
let items: Item[] = [];
let active = 0;

const build = (q: string): Item[] => {
  const u = session.user;
  if (!u) return [];
  const t = q.trim().toLowerCase();
  const d = q.replace(/\D/g, '');
  const pages: Item[] = tabsOf(u).map((tab: Tab) => ({ label: TAB_TITLE[tab], hint: 'Page', run: () => go(tab) }));
  const actions: Item[] = [
    ...(can(u.role, 'addLead') ? [{ label: 'New lead', hint: 'Action', run: () => openLeadForm() }] : []),
    ...(can(u.role, 'import') ? [{ label: 'Import leads from Excel', hint: 'Action', run: () => openImport() }] : []),
  ];
  const leads: Item[] = state.leads
    .filter((l) => !t || [l.name, l.co, l.city, l.ref, l.accountant].some((v) => (v || '').toLowerCase().includes(t)) || (d.length >= 3 && digits(l.ph).includes(d)))
    .slice(0, 8)
    .map((l) => ({ label: `${l.name}${l.co ? `, ${l.co}` : ''}`, hint: STATUS_LABEL[l.st], run: () => openDetail(l.id) }));
  const match = (x: Item) => !t || x.label.toLowerCase().includes(t);
  return [...leads, ...actions.filter(match), ...pages.filter(match)].slice(0, 12);
};

const draw = (): void => {
  html('cmd-list', items.length
    ? items.map((x, i) => `<button type="button" role="option" class="cmd-row${i === active ? ' on' : ''}" aria-selected="${i === active}" data-action="cmdRun" data-arg="${i}"><span>${esc(x.label)}</span><small>${esc(x.hint)}</small></button>`).join('')
    : '<div class="cmd-empty">Nothing found</div>');
};

export const openSearch = (): void => {
  input('cmd-q').value = '';
  items = build('');
  active = 0;
  draw();
  openSheet('cmdOv');
  window.setTimeout(() => input('cmd-q').focus(), 50);
};

const run = (i: number): void => {
  const x = items[i];
  if (!x) return;
  closeSheet('cmdOv');
  window.setTimeout(x.run, 120);
};

on({
  openSearch: () => openSearch(),
  cmdSearch: () => { items = build(input('cmd-q').value); active = 0; draw(); },
  cmdRun: (b) => run(Number(b.dataset.arg)),
});

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && session.user) {
    e.preventDefault();
    if (el('cmdOv').classList.contains('open')) closeSheet('cmdOv'); else openSearch();
    return;
  }
  if (!el('cmdOv').classList.contains('open')) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length);
    draw();
    el('cmd-list').querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' && e.target === input('cmd-q')) {
    e.preventDefault();
    run(active);
  }
});
