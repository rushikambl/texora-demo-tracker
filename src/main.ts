import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/views.css';
import './styles/responsive.css';
import './styles/team.css';
import './styles/pro.css';
import './styles/board.css';
import './styles/feel.css';

import { loadUser, movePrivateFields, ownerExists, signOutNow, watchAuth, watchLeads, watchMasters, watchRoles, watchSettings, watchUsers } from './data/firebase';
import { inlinePrivate, mergeLead } from './domain/privacy';
import { seedMasters } from './data/masterSync';
import { syncAssignments } from './data/teamSync';
import { level } from './domain/access';
import { can } from './domain/roles';
import { session } from './session';
import { state } from './state';
import type { AppUser, Lead } from './types';
import { on, startActions } from './ui/actions';
import { startSheets } from './ui/sheets';
import { startShortcuts } from './ui/shortcuts';
import { handleLaunchParams, startPwa } from './pwa';
import { toast } from './ui/toast';
import { el } from './utils/dom';
import { renderAgenda } from './views/agenda';
import { showAuth, showAuthWait } from './views/auth';
import { renderClients, startClients } from './views/clients';
import { startTickets } from './views/tickets';
import { startBilling } from './views/billing';
import { startAccounts } from './views/accounts';
import { renderLeads } from './views/leads';
import { renderMasters } from './views/masters';
import { applyNav, go, onTabChange } from './views/nav';
import { renderDashboard } from './views/dashboard';
import { renderPipeline, startPipeline } from './views/pipeline';
import { applyLetterhead, renderSettings } from './views/settings';
import { refreshReport, renderReportList } from './views/reportsHub';
import { renderTeam } from './views/team';
import { renderToday } from './views/today';
import { refreshDetail } from './sheets/leadDetail';
import { startCallSheet } from './sheets/callSheet';
import { fillAccount } from './sheets/accountSheet';
// Side-effect imports: these modules register their own actions.
import './sheets/leadForm';
import './sheets/statusSheet';
import './sheets/masterSheet';
import './views/bulk';
import './views/search';
import './sheets/importSheet';
import './sheets/texoraSheet';

const renderAll = (): void => {
  renderToday();
  renderLeads();
  renderPipeline();
  renderAgenda();
  renderDashboard();
  renderReportList();
  refreshReport();
  renderClients();
  renderMasters();
  renderTeam();
  refreshDetail();
};

const setStatus = (kind: 'live' | 'error', label: string, hint = ''): void => {
  el('fb-dot').className = `fb-dot ${kind}`;
  el('fb-label').textContent = label;
  el('fb-label').parentElement?.setAttribute('title', hint);
};

/** Whether a profile change means the app must restart with different rights. */
const rightsChanged = (a: AppUser, b: AppUser): boolean =>
  a.role !== b.role || (a.roleId || null) !== (b.roleId || null) || JSON.stringify(a.mods || null) !== JSON.stringify(b.mods || null);

/** Hide what a role may not see, even though the screen never offers it: values and phone numbers. */
const forRole = (u: AppUser, l: Lead): Lead => {
  if (can(u.role, 'seeValue') && can(u.role, 'seePhone')) return l;
  const v = { ...l };
  if (!can(u.role, 'seeValue')) { v.val = null; v.amt = null; }
  if (!can(u.role, 'seePhone')) { v.ph = ''; v.email = ''; }
  return v;
};

on({
  refresh: (b) => {
    b.classList.add('spinning');
    window.setTimeout(() => b.classList.remove('spinning'), 700);
    renderAll();
    toast('Up to date');
  },
});

startActions();
startSheets();
startCallSheet();
startShortcuts();
startPwa();
startPipeline();
onTabChange((tab) => {
  if (tab === 'masters') renderMasters();
  if (tab === 'team') renderTeam();
  if (tab === 'pipeline') renderPipeline();
  if (tab === 'settings') renderSettings();
  if (tab === 'clients') void startClients();
  if (tab === 'tickets') void startTickets();
  if (tab === 'billing') void startBilling();
});

el('greeting').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

const start = (u: AppUser): void => {
  session.user = u;
  const body = document.body;
  body.classList.remove('booting', 'signed-out');
  body.classList.add(`role-${u.role}`);
  body.classList.toggle('is-mgr', u.role === 'owner' || u.role === 'admin');
  body.classList.toggle('is-owner', u.role === 'owner');
  body.classList.toggle('no-value', !can(u.role, 'seeValue'));
  body.classList.toggle('no-export', !can(u.role, 'export'));
  body.classList.toggle('no-add', !can(u.role, 'addLead'));
  body.classList.toggle('can-import', can(u.role, 'import'));
  fillAccount();
  applyNav();
  if (level(u, 'tickets') > 0) void startTickets(); // open count on the sidebar
  if (level(u, 'billing') > 0) void startBilling(); // renewals due on the sidebar
  if (level(u, 'clients') > 0) { void startClients(); startAccounts(); } // demos ending on Today; inactive firms hidden
  go('today');

  let launched = false;
  let moved = false; // once per session: a failure (offline, old rules) waits for the next app start
  watchLeads(u, (p) => {
    const leads = p.leads;
    state.leads = leads.map((l) => forRole(u, mergeLead(l, p.contacts.get(l.id), p.deals.get(l.id))));
    state.leadsLoaded = true;
    setStatus('live', 'Live', `Connected. ${leads.length} lead${leads.length === 1 ? '' : 's'} loaded`);
    if ((u.role === 'owner' || u.role === 'admin') && !moved && leads.some((l) => inlinePrivate(l).length)) {
      moved = true;
      movePrivateFields(leads).catch((e) => console.error('Could not move phone numbers and amounts to their private documents', e));
    }
    renderAll();
    void seedMasters();
    void syncAssignments();
    if (!launched) { launched = true; handleLaunchParams(); }
  }, (err) => {
    setStatus('error', 'Offline');
    console.error(err);
    toast(`Could not load leads: ${err.code}`);
  });

  watchMasters((masters) => {
    state.masters = masters;
    state.mastersLoaded = true;
    renderMasters();
    void seedMasters();
  }, (err) => {
    console.error(err);
    toast(`Could not load masters: ${err.code}`);
  });

  watchSettings((s) => {
    state.settings = s;
    applyLetterhead();
    renderSettings();
  }, (err) => console.error('Could not load company details', err));

  if (u.role !== 'partner') {
    watchRoles((roles) => {
      state.roles = roles;
      fillAccount();
      renderTeam();
    }, (err) => console.error('Could not load roles', err));
  }

  watchUsers(u, (users) => {
    state.users = users;
    const fresh = users.find((x) => x.uid === u.uid);
    // A manager deactivated or changed this login while it was open: start again with the new rights.
    if (fresh && (!fresh.active || rightsChanged(fresh, u))) { window.location.reload(); return; }
    renderAll();
    void syncAssignments();
  }, (err) => console.error('Could not load the team', err));
};

/** Right after the owner signs up, the profile is written a moment after the login exists. */
const loadProfile = async (uid: string): Promise<AppUser | null> => {
  for (let i = 0; i < 6; i += 1) {
    const p = await loadUser(uid).catch(() => null);
    if (p) return p;
    await new Promise((r) => window.setTimeout(r, 500));
  }
  return null;
};

/**
 * The last profile this phone signed in with. Opening the app starts from it straight away instead of waiting
 * on the network; the real profile is checked right after. It only shapes the screens: the database rules
 * decide what anyone can actually read or change.
 */
const PROFILE_KEY = 'tdt-profile';
const cachedProfile = (uid: string): AppUser | null => {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null') as AppUser | null;
    return p && p.uid === uid && p.active ? p : null;
  } catch { return null; }
};
const rememberProfile = (p: AppUser | null): void => {
  try {
    if (p) localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); else localStorage.removeItem(PROFILE_KEY);
  } catch { /* private mode: the app just opens the slower way */ }
};

let pendingMessage = '';
watchAuth(async (fbUser) => {
  if (session.user) { window.location.reload(); return; } // signed out or switched account: start clean
  if (!fbUser) {
    rememberProfile(null);
    const hasOwner = await ownerExists().catch(() => true);
    showAuth(hasOwner ? 'signin' : 'setup', pendingMessage);
    pendingMessage = '';
    return;
  }
  const cached = cachedProfile(fbUser.uid);
  if (cached) {
    start(cached);
    loadUser(fbUser.uid).then(async (p) => {
      if (!p || !p.active) { rememberProfile(null); await signOutNow(); return; }
      rememberProfile(p);
      if (rightsChanged(p, cached)) window.location.reload();
    }).catch(() => undefined); // offline: carry on with the saved profile
    return;
  }
  showAuthWait('Opening your workspace…');
  const profile = await loadProfile(fbUser.uid);
  if (!profile || !profile.active) {
    pendingMessage = profile ? 'This login has been deactivated. Ask your manager.' : 'This login is not set up for the tracker. Ask your manager.';
    await signOutNow();
    return;
  }
  rememberProfile(profile);
  start(profile);
});

// Dates like "Today" and "Overdue" change at midnight; refresh when the app comes back to the foreground.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.leadsLoaded) renderAll();
});
