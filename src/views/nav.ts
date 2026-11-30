import { tabsOf } from '../domain/access';
import { can, type Tab } from '../domain/roles';
import { session } from '../session';
import { on } from '../ui/actions';
import { el } from '../utils/dom';

export type { Tab };

export const TAB_TITLE: Record<Tab, string> = {
  today: 'Today', dashboard: 'Dashboard', leads: 'Leads', pipeline: 'Pipeline', agenda: 'Agenda', reports: 'Reports', clients: 'Clients', tickets: 'Support', billing: 'Billing', masters: 'Masters', team: 'Team', settings: 'Company details',
};

let current: Tab = 'today';
export const currentTab = (): Tab => current;

const listeners: ((tab: Tab) => void)[] = [];
export const onTabChange = (fn: (tab: Tab) => void): void => { listeners.push(fn); };

const allowed = (): Tab[] => (session.user ? tabsOf(session.user) : ['today']);
export const canOpen = (tab: Tab): boolean => allowed().includes(tab);

const MOBILE_ORDER: Tab[] = ['today', 'leads', 'agenda', 'dashboard', 'reports', 'pipeline', 'clients', 'tickets', 'billing'];
export const mobileTabs = (tabs: Tab[]): Tab[] => MOBILE_ORDER.filter((t) => tabs.includes(t)).slice(0, 5);

/** Hide every navigation button the signed-in role can't use. */
export const applyNav = (): void => {
  const tabs = allowed();
  document.querySelectorAll<HTMLElement>('.sb-item').forEach((b) => {
    b.hidden = !tabs.includes(b.dataset.arg as Tab);
  });
  // Phones get at most five bottom tabs, in this order; the rest live in the account menu and search.
  const bottom = mobileTabs(tabs);
  document.querySelectorAll<HTMLElement>('.tab').forEach((b) => { b.hidden = !bottom.includes(b.dataset.arg as Tab); });
  document.documentElement.style.setProperty('--tab-count', String(Math.max(1, bottom.length)));
  // Drop group headings whose items are all hidden.
  document.querySelectorAll<HTMLElement>('.sb-grp').forEach((g) => {
    let n = g.nextElementSibling as HTMLElement | null;
    let any = false;
    while (n && !n.classList.contains('sb-grp')) { if (!n.hidden) any = true; n = n.nextElementSibling as HTMLElement | null; }
    g.hidden = !any;
  });
  document.body.classList.toggle('one-tab', tabs.filter((t) => !['masters', 'team', 'settings'].includes(t)).length < 2);
  // List and Board switch between Leads and Pipeline; it only makes sense when both are open to this role.
  document.body.classList.toggle('has-board', tabs.includes('pipeline') && tabs.includes('leads'));
};

export const go = (want: Tab): void => {
  const tab = canOpen(want) ? want : allowed()[0];
  document.querySelectorAll<HTMLElement>('.panel').forEach((p) => p.classList.toggle('active', p.id === `p-${tab}`));
  current = tab;
  const title = tab === 'leads' && session.user?.role === 'partner' ? 'My referrals' : TAB_TITLE[tab];
  el('pg-title').textContent = title;
  document.title = `${title} · Texora Demo Tracker`;
  // On phones the board has no bottom tab of its own for most roles, so Leads stays lit while it is open.
  const bottomHas = (t: Tab) => !!document.querySelector(`.tab[data-arg=${t}]:not([hidden])`);
  const lit = (b: HTMLElement) => b.dataset.arg === tab
    || (b.classList.contains('tab') && tab === 'pipeline' && b.dataset.arg === 'leads' && !bottomHas('pipeline'));
  document.querySelectorAll<HTMLElement>('.tab, .sb-item').forEach((b) => {
    const active = lit(b);
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  const mayAdd = !!session.user && can(session.user.role, 'addLead');
  el('fab').classList.toggle('hide', !mayAdd || !['today', 'leads', 'pipeline', 'agenda'].includes(tab));
  window.scrollTo({ top: 0 });
  listeners.forEach((fn) => fn(tab));
};

on({ go: (b) => go((b.dataset.arg || 'today') as Tab) });
