import { changeMyPassword, signOutNow } from '../data/firebase';
import { roleName, tabsOf } from '../domain/access';
import { ROLES } from '../domain/roles';
import { state } from '../state';
import { me } from '../session';
import { on } from '../ui/actions';
import { closeSheet, openSheet } from '../ui/sheets';
import { toast } from '../ui/toast';
import { el, input, setVal, show } from '../utils/dom';
import { initials } from '../utils/format';
import { authMessage } from '../views/auth';
import { go, mobileTabs } from '../views/nav';

/** Put the signed-in person's name and role everywhere it appears. */
export const fillAccount = (): void => {
  const u = me();
  const ini = initials(u.name);
  ['sb-av', 'hdr-av', 'ac-av'].forEach((id) => { el(id).textContent = ini; });
  el('sb-name').textContent = u.name;
  const label = roleName(u, state.roles, ROLES[u.role].label);
  el('sb-role').textContent = label;
  el('ac-name').textContent = u.name;
  el('ac-meta').textContent = `${label}, login ID ${u.loginId}`;
  const tabs = tabsOf(u);
  const bottom = mobileTabs(tabs);
  const offBottom = (t: 'clients' | 'tickets' | 'billing') => tabs.includes(t) && !bottom.includes(t);
  const careHidden = offBottom('clients') || offBottom('tickets') || offBottom('billing');
  show('ac-clients', offBottom('clients'), 'flex');
  show('ac-tickets', offBottom('tickets'), 'flex');
  show('ac-billing', offBottom('billing'), 'flex');
  show('ac-team', tabs.includes('team'), 'flex');
  show('ac-masters', tabs.includes('masters'), 'flex');
  show('ac-settings', tabs.includes('settings'), 'flex');
  el('ac-menu').hidden = !tabs.includes('team') && !tabs.includes('masters') && !careHidden;
};

const passError = (msg: string): void => {
  el('ac-err').textContent = msg;
  el('ac-err').style.display = msg ? 'block' : 'none';
};

on({
  openAccount: () => {
    setVal('ac-cur', '');
    setVal('ac-new', '');
    passError('');
    openSheet('acctOv');
  },
  goTeam: () => { closeSheet('acctOv'); go('team'); },
  goClients: () => { closeSheet('acctOv'); go('clients'); },
  goTickets: () => { closeSheet('acctOv'); go('tickets'); },
  goBilling: () => { closeSheet('acctOv'); go('billing'); },
  goMasters: () => { closeSheet('acctOv'); go('masters'); },
  goSettings: () => { closeSheet('acctOv'); go('settings'); },
  changePass: async (b) => {
    const cur = input('ac-cur').value;
    const next = input('ac-new').value;
    if (!cur) { passError('Enter your current password'); input('ac-cur').focus(); return; }
    if (next.length < 6) { passError('Use a new password of at least 6 characters'); input('ac-new').focus(); return; }
    b.setAttribute('aria-busy', 'true');
    try {
      await changeMyPassword(cur, next);
      passError('');
      setVal('ac-cur', '');
      setVal('ac-new', '');
      toast('Password changed');
    } catch (e) {
      console.error(e);
      passError(authMessage(e) === 'That login ID or password is wrong' ? 'Your current password is wrong' : authMessage(e));
    } finally {
      b.removeAttribute('aria-busy');
    }
  },
  signOut: async () => {
    await signOutNow();
  },
});
