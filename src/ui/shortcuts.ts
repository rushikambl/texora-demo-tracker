import { state } from '../state';
import { on } from './actions';
import { closeSheet, openSheet } from './sheets';
import { openLeadForm } from '../sheets/leadForm';
import { can } from '../domain/roles';
import { session } from '../session';
import { canOpen, currentTab, go, type Tab } from '../views/nav';
import { el, html } from '../utils/dom';

/** Same scheme as TradeJournal: one letter per page, N for new, ? for this list, Esc to close. */
const PAGE_KEYS: Record<string, Tab> = { d: 'today', l: 'leads', p: 'pipeline', a: 'agenda', r: 'reports', c: 'clients', u: 'tickets', y: 'billing', m: 'masters', t: 'team', b: 'dashboard', s: 'settings' };
const PERIOD_KEYS: Record<string, string> = { '1': 'month', '2': 'last', '3': 'quarter', '4': 'fy' };

const SHORTCUTS: [string[], string][] = [
  [['N'], 'New lead'],
  [['/'], 'Search leads'],
  [['D'], 'Today'], [['B'], 'Dashboard'], [['L'], 'Leads'], [['P'], 'Pipeline'], [['A'], 'Agenda'], [['R'], 'Reports'], [['C'], 'Clients'], [['M'], 'Masters'], [['T'], 'Team'], [['S'], 'Company details'],
  [['J'], 'Next lead in list'], [['K'], 'Previous lead in list'], [['Enter'], 'Open selected lead'],
  [['E'], 'Edit lead (in lead details)'], [['G'], 'Log a call (in lead details)'], [['U'], 'Update status (in lead details)'],
  [['1'], 'Dashboard: this month'], [['2'], 'Dashboard: last month'], [['3'], 'Dashboard: this quarter'], [['4'], 'Dashboard: this financial year'],
  [['?'], 'This list'], [['Esc'], 'Close'],
];

const showShortcuts = (): void => {
  const pages = Object.values(PAGE_KEYS);
  html('kb-list', SHORTCUTS.filter(([, label]) => {
    const page = pages.find((p) => label.toLowerCase() === p);
    return !page || canOpen(page);
  }).map(([keys, label]) =>
    `<div class="kb-row"><span>${label}</span><span>${keys.map((k) => `<kbd class="kb">${k}</kbd>`).join(' ')}</span></div>`).join(''));
  openSheet('kbOv');
};

/** Move the keyboard selection through the visible lead rows of the current page. */
const moveSelection = (step: number): void => {
  const rows = [...document.querySelectorAll<HTMLElement>('.panel.active .lead-row')];
  if (!rows.length) return;
  const i = rows.findIndex((r) => r === document.activeElement);
  const next = rows[Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + step))];
  next.focus();
  next.scrollIntoView({ block: 'nearest' });
};

const clickIn = (sheet: string, selector: string): void => {
  el(sheet).querySelector<HTMLElement>(selector)?.click();
};

export const startShortcuts = (): void => {
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const t = e.target as HTMLElement;
    if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    const k = e.key.toLowerCase();
    const openOverlay = document.querySelector<HTMLElement>('.overlay.open');

    // Inside lead details: act on that lead.
    if (openOverlay?.id === 'detOv' && state.openLeadId) {
      const map: Record<string, string> = { e: '[data-action=edit]', g: '[data-action=openCall]', u: '[data-action=openStatus]' };
      if (map[k]) { e.preventDefault(); clickIn('detOv', map[k]); }
      return;
    }
    if (openOverlay) return;

    if (!session.user) return;
    if (k === 'n') { if (can(session.user.role, 'addLead')) { e.preventDefault(); openLeadForm(); } }
    else if (e.key === '?') { e.preventDefault(); showShortcuts(); }
    else if (e.key === '/' && canOpen('leads')) { e.preventDefault(); go('leads'); el<HTMLInputElement>('q').focus(); }
    else if (k === 'j') { e.preventDefault(); moveSelection(1); }
    else if (k === 'k') { e.preventDefault(); moveSelection(-1); }
    else if (PAGE_KEYS[k] && canOpen(PAGE_KEYS[k])) { e.preventDefault(); go(PAGE_KEYS[k]); }
    else if (currentTab() === 'dashboard' && PERIOD_KEYS[e.key]) {
      e.preventDefault();
      document.querySelector<HTMLElement>(`[data-action=dashPeriod][data-arg="${PERIOD_KEYS[e.key]}"]`)?.click();
    }
  });
  on({ showShortcuts: () => { closeSheet('kbOv'); showShortcuts(); } });
};
