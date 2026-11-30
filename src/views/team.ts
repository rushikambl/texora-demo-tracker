import { createTeammate, updateTeammate } from '../data/firebase';
import { syncAssignments } from '../data/teamSync';
import { namesOf } from '../domain/masters';
import { manageableRoles, ROLE_ORDER, ROLES, validLoginId } from '../domain/roles';
import { me } from '../session';
import { state } from '../state';
import type { AppUser, Role } from '../types';
import { on } from '../ui/actions';
import { empty, segValue, setSeg } from '../ui/components';
import { busy, closeSheet, openSheet, validate } from '../ui/sheets';
import { fail, toast } from '../ui/toast';
import { el, esc, html, input, select, setVal, show, val } from '../utils/dom';
import { initials, same } from '../utils/format';
import { authMessage } from './auth';

const leadCount = (u: AppUser): number => state.leads.filter((l) =>
  l.assignedTo === u.uid || l.demoBy === u.uid || l.refUid === u.uid).length;

export const renderTeam = (): void => {
  if (!state.users.length) return;
  const mine = manageableRoles(me().role);
  const people = state.users.slice().sort((a, b) =>
    Number(b.active) - Number(a.active) || ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name));
  el('c-team').textContent = `${people.filter((u) => u.active).length} active`;
  html('l-team', people.length ? people.map((u) => {
    const editable = mine.includes(u.role);
    const n = leadCount(u);
    const sub = [`ID: ${u.loginId}`, u.role === 'partner' && u.refName ? `Leads from ${u.refName}` : '', n ? `${n} lead${n === 1 ? '' : 's'}` : '']
      .filter(Boolean).join(', ');
    const inner = `<span class="av" aria-hidden="true">${esc(initials(u.name))}</span>
      <span class="lead-info"><span class="lead-name">${esc(u.name)}${u.uid === me().uid ? ' <span class="muted">(you)</span>' : ''}</span><span class="lead-sub">${esc(sub)}</span></span>
      <span class="lead-right"><span class="role-tag r-${u.role}">${ROLES[u.role].label}</span>${u.active ? '' : '<span class="lead-meta over">Deactivated</span>'}</span>`;
    return editable
      ? `<button type="button" class="lead-row team-row${u.active ? '' : ' off'}" data-action="openTeammate" data-arg="${esc(u.uid)}">${inner}</button>`
      : `<div class="lead-row team-row static">${inner}</div>`;
  }).join('') : empty('No teammates yet', 'Add the first one to give them a login.'));
};

const fillRoles = (current: Role): void => {
  const roles = manageableRoles(me().role);
  html('t-role', roles.map((r) => `<option value="${r}">${ROLES[r].label}</option>`).join(''));
  select('t-role').value = roles.includes(current) ? current : roles.includes('sales') ? 'sales' : roles[0];
  roleChanged();
};

function roleChanged(): void {
  const r = select('t-role').value as Role;
  el('t-role-desc').textContent = ROLES[r]?.desc || '';
  show('t-ref-wrap', r === 'partner');
}

const fillRefNames = (current: string): void => {
  const names = namesOf(state.masters, 'ref');
  if (current && !names.some((n) => same(n, current))) names.push(current);
  html('t-ref', `<option value="">Choose a reference giver</option>${names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}`);
  select('t-ref').value = current;
};

const openTeammate = (uid?: string): void => {
  const u = uid ? state.users.find((x) => x.uid === uid) : undefined;
  setVal('t-uid', u?.uid || '');
  el('t-title').textContent = u ? `Edit ${u.name}` : 'Add teammate';
  el('t-save').textContent = u ? 'Save changes' : 'Create login';
  setVal('t-name', u?.name || '');
  setVal('t-id', u?.loginId || '');
  input('t-id').readOnly = !!u;
  input('t-id').required = !u;
  input('t-pass').required = !u;
  setVal('t-pass', '');
  show('t-pass-wrap', !u);
  show('t-active-wrap', !!u);
  setSeg('t-active', u && !u.active ? 'off' : 'on');
  fillRoles(u?.role || 'sales');
  fillRefNames(u?.refName || '');
  openSheet('teamOv');
};

const saveTeammate = async (): Promise<void> => {
  const uid = val('t-uid');
  const idOk = !!uid || validLoginId(val('t-id'));
  const passOk = !!uid || input('t-pass').value.length >= 6;
  input('t-id').setCustomValidity(idOk ? '' : 'invalid');
  input('t-pass').setCustomValidity(passOk ? '' : 'invalid');
  if (!validate('teamOv')) return;
  const role = select('t-role').value as Role;
  const refName = role === 'partner' ? select('t-ref').value : null;
  if (role === 'partner' && !refName) { toast('Choose which reference giver this partner is'); select('t-ref').focus(); return; }
  const loginId = val('t-id').toLowerCase();
  if (!uid && state.users.some((u) => u.loginId === loginId)) { toast('That login ID is already taken'); input('t-id').focus(); return; }
  busy('teamOv');
  try {
    if (uid) {
      await updateTeammate(uid, { name: val('t-name'), role, refName, active: segValue('t-active') !== 'off' });
      toast('Teammate updated');
    } else {
      await createTeammate({ name: val('t-name'), loginId, role, refName }, input('t-pass').value);
      toast(`Login created for ${val('t-name')}`);
    }
    closeSheet('teamOv');
    if (role === 'partner') window.setTimeout(() => { void syncAssignments(); }, 1500);
  } catch (e) {
    const code = (e as { code?: string })?.code || '';
    if (code.startsWith('auth/')) {
      el('teamOv').querySelectorAll('[aria-busy]').forEach((b) => b.removeAttribute('aria-busy'));
      toast(authMessage(e));
    } else {
      fail('Could not save. Check your connection.')(e);
    }
  }
};

on({
  openTeammate: (b) => openTeammate(b.dataset.arg),
  teamRole: () => roleChanged(),
  teamActive: (b) => setSeg('t-active', b.dataset.v || 'on'),
  saveTeammate,
});
