import { createTeammate, deleteRole, saveRole, updateTeammate } from '../data/firebase';
import { syncAssignments } from '../data/teamSync';
import { ceiling, cleanMods, defaultMods, LEVEL_LABEL, MODULES, roleFields, roleName, validRoleName, type Level, type Mods } from '../domain/access';
import { namesOf } from '../domain/masters';
import { manageableRoles, ROLE_ORDER, ROLES, validLoginId } from '../domain/roles';
import { me } from '../session';
import { state } from '../state';
import type { AppUser, CustomRole, Role } from '../types';
import { on } from '../ui/actions';
import { empty, segValue, setSeg } from '../ui/components';
import { busy, closeSheet, openSheet, validate } from '../ui/sheets';
import { fail, toast } from '../ui/toast';
import { el, esc, html, input, select, setVal, show, val } from '../utils/dom';
import { initials, same } from '../utils/format';
import { authMessage } from './auth';

const leadCount = (u: AppUser): number => state.leads.filter((l) =>
  l.assignedTo === u.uid || l.demoBy === u.uid || l.refUid === u.uid).length;

const labelOf = (u: AppUser): string => roleName(u, state.roles, ROLES[u.role].label);
const holdersOf = (roleId: string): AppUser[] => state.users.filter((u) => u.roleId === roleId);
const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;

/* ---------- People ---------- */

const renderPeople = (): void => {
  const mine = manageableRoles(me().role);
  const people = state.users.slice().sort((a, b) =>
    Number(b.active) - Number(a.active) || ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name));
  el('c-team').textContent = `${people.filter((u) => u.active).length} active`;
  html('l-team', people.length ? people.map((u) => {
    const editable = mine.includes(u.role);
    const n = leadCount(u);
    const noun = u.role === 'partner' ? 'referred lead' : 'lead';
    const sub = [`ID: ${u.loginId}`, n ? plural(n, noun) : ''].filter(Boolean).join(', ');
    const inner = `<span class="av" aria-hidden="true">${esc(initials(u.name))}</span>
      <span class="lead-info"><span class="lead-name">${esc(u.name)}${u.uid === me().uid ? ' <span class="muted">(you)</span>' : ''}</span><span class="lead-sub">${esc(sub)}</span></span>
      <span class="lead-right"><span class="role-tag r-${u.role}">${esc(labelOf(u))}</span>${u.active ? '' : '<span class="lead-meta over">Deactivated</span>'}</span>`;
    return editable
      ? `<button type="button" class="lead-row team-row${u.active ? '' : ' off'}" data-action="openTeammate" data-arg="${esc(u.uid)}">${inner}</button>`
      : `<div class="lead-row team-row static">${inner}</div>`;
  }).join('') : empty('No teammates yet', 'Add the first one to give them a login.'));
};

/* ---------- Roles list ---------- */

const modSummary = (r: CustomRole): string => {
  const on = MODULES.filter(({ key }) => (r.mods[key] ?? 0) > 0).map(({ label }) => label);
  return on.length ? on.join(', ') : 'No modules';
};

const renderRoles = (): void => {
  const roles = state.roles.slice().sort((a, b) => a.name.localeCompare(b.name));
  el('c-roles').textContent = roles.length ? String(roles.length) : '';
  html('l-roles', roles.length ? roles.map((r) => {
    const n = holdersOf(r.id).filter((u) => u.active).length;
    return `<button type="button" class="lead-row team-row" data-action="openRole" data-arg="${esc(r.id)}">
      <span class="av" aria-hidden="true">${esc(initials(r.name))}</span>
      <span class="lead-info"><span class="lead-name">${esc(r.name)}</span><span class="lead-sub">${esc(`Works like ${ROLES[r.base].label}. ${modSummary(r)}`)}</span></span>
      <span class="lead-right"><span class="role-tag">${esc(plural(n, 'person'))}</span></span></button>`;
  }).join('') : empty('No custom roles yet', 'Built-in roles still work. Make a role when someone needs a different mix of modules.'));
};

export const renderTeam = (): void => {
  if (!state.users.length) return;
  renderPeople();
  if (me().role === 'owner') renderRoles();
};

const showView = (v: string): void => {
  setSeg('team-view', v);
  show('team-people', v !== 'roles');
  show('team-roles', v === 'roles');
};

/* ---------- Teammate sheet ---------- */

/** Role choices: custom roles first (only those this person may hand out), then the built-in ones. */
const fillRoles = (u?: AppUser): void => {
  const bases = manageableRoles(me().role);
  const custom = state.roles.filter((r) => bases.includes(r.base)).sort((a, b) => a.name.localeCompare(b.name));
  const opt = (v: string, label: string) => `<option value="${esc(v)}">${esc(label)}</option>`;
  html('t-role', (custom.length ? `<optgroup label="Your roles">${custom.map((r) => opt(`c:${r.id}`, r.name)).join('')}</optgroup><optgroup label="Built-in">` : '')
    + bases.map((r) => opt(`b:${r}`, ROLES[r].label)).join('') + (custom.length ? '</optgroup>' : ''));
  const want = u?.roleId && custom.some((r) => r.id === u.roleId) ? `c:${u.roleId}`
    : u && bases.includes(u.role) && !u.roleId ? `b:${u.role}` : bases.includes('sales') ? 'b:sales' : `b:${bases[0]}`;
  select('t-role').value = want;
  roleChanged();
};

/** The chosen role as a base plus an optional custom role. */
const chosenRole = (): { base: Role; custom: CustomRole | null } => {
  const v = select('t-role').value;
  if (v.startsWith('c:')) {
    const r = state.roles.find((x) => x.id === v.slice(2));
    if (r) return { base: r.base, custom: r };
  }
  return { base: (v.slice(2) || 'sales') as Role, custom: null };
};

function roleChanged(): void {
  const { base, custom } = chosenRole();
  el('t-role-desc').textContent = custom ? `Works like ${ROLES[base].label}. Modules: ${modSummary(custom)}.` : ROLES[base]?.desc || '';
  show('t-ref-wrap', base === 'partner');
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
  fillRoles(u);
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
  const { base: role, custom } = chosenRole();
  const refName = role === 'partner' ? select('t-ref').value : null;
  if (role === 'partner' && !refName) { toast('Choose which reference giver this partner is'); select('t-ref').focus(); return; }
  const loginId = val('t-id').toLowerCase();
  if (!uid && state.users.some((u) => u.loginId === loginId)) { toast('That login ID is already taken'); input('t-id').focus(); return; }
  busy('teamOv');
  try {
    const access = { role, ...roleFields(custom) };
    if (uid) {
      await updateTeammate(uid, { name: val('t-name'), refName, active: segValue('t-active') !== 'off', ...access });
      toast('Teammate updated');
    } else {
      await createTeammate({ name: val('t-name'), loginId, refName, ...access }, input('t-pass').value);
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

/* ---------- Role sheet (Owner only) ---------- */

let draft: Mods = {};
/** Once someone picks levels by hand, changing "Works like" keeps their picks (within the new base). */
let touched = false;

const renderModGrid = (): void => {
  const base = select('r-base').value as Role;
  // Modules this base can't reach go last, so the choices that matter are on top.
  const mods = MODULES.slice().sort((a, b) => Number(ceiling(base, a.key) === 0) - Number(ceiling(base, b.key) === 0));
  html('r-mods', mods.map((m) => {
    const max = ceiling(base, m.key);
    const cur = (draft[m.key] ?? 0) as Level;
    const steps: Level[] = m.onOff ? [0, 3] : [0, 1, 2, 3];
    const btn = (lv: Level) => `<button type="button" data-v="${lv}" data-action="roleLevel" data-arg="${m.key}" aria-pressed="${cur === lv}"${lv > max ? ' disabled' : ''}>${m.onOff ? (lv ? 'On' : 'Off') : LEVEL_LABEL[lv]}</button>`;
    return `<div class="mod-row${max === 0 ? ' locked' : ''}"><div><b>${esc(m.label)}</b><small>${esc(max === 0 ? `Not available when working like ${ROLES[base].label}` : m.desc)}</small></div>
      <div class="seg" role="group" aria-label="${esc(m.label)}" id="rm-${m.key}">${steps.map(btn).join('')}</div></div>`;
  }).join(''));
};

const baseChanged = (): void => {
  const base = select('r-base').value as Role;
  el('r-base-desc').textContent = `${ROLES[base].desc}. They see the same leads a ${ROLES[base].label} sees.`;
  draft = touched ? cleanMods(base, draft) : defaultMods(base);
  renderModGrid();
};

const openRole = (id?: string): void => {
  if (me().role !== 'owner') return;
  const r = id ? state.roles.find((x) => x.id === id) : undefined;
  setVal('r-id', r?.id || '');
  el('r-title').textContent = r ? `Edit ${r.name}` : 'New role';
  setVal('r-name', r?.name || '');
  const bases = manageableRoles('owner');
  html('r-base', bases.map((b) => `<option value="${b}">${ROLES[b].label}</option>`).join(''));
  select('r-base').value = r?.base || 'support';
  draft = r ? { ...r.mods } : {};
  touched = !!r;
  baseChanged();
  const n = r ? holdersOf(r.id).length : 0;
  el('r-holders').textContent = n ? `${plural(n, 'person')} ${n === 1 ? 'has' : 'have'} this role. Saving changes their access straight away.` : '';
  show('r-del', !!r);
  openSheet('roleOv');
};

const saveRoleNow = async (): Promise<void> => {
  input('r-name').setCustomValidity(validRoleName(val('r-name')) ? '' : 'invalid');
  if (!validate('roleOv')) return;
  const id = val('r-id') || undefined;
  const name = val('r-name').trim();
  if (state.roles.some((r) => r.id !== id && same(r.name, name))) { toast('A role with that name already exists'); input('r-name').focus(); return; }
  const base = select('r-base').value as Role;
  if (!MODULES.some(({ key }) => (cleanMods(base, draft)[key] ?? 0) > 0)) { toast('Turn on at least one module'); return; }
  busy('roleOv');
  try {
    await saveRole({ id, name, base, mods: draft }, id ? holdersOf(id) : []);
    toast(id ? 'Role updated' : `Role "${name}" created`);
    closeSheet('roleOv');
  } catch (e) { fail('Could not save the role. Check your connection.')(e); }
};

const deleteRoleNow = async (): Promise<void> => {
  const id = val('r-id');
  const n = holdersOf(id).length;
  if (n) { toast(`Move the ${plural(n, 'person')} with this role to another role first`); return; }
  busy('roleOv');
  try {
    await deleteRole(id);
    toast('Role deleted');
    closeSheet('roleOv');
  } catch (e) { fail('Could not delete the role. Check your connection.')(e); }
};

on({
  openTeammate: (b) => openTeammate(b.dataset.arg),
  teamRole: () => roleChanged(),
  teamActive: (b) => setSeg('t-active', b.dataset.v || 'on'),
  saveTeammate,
  teamView: (b) => showView(b.dataset.v || 'people'),
  openRole: (b) => openRole(b.dataset.arg),
  roleBase: () => baseChanged(),
  roleLevel: (b) => {
    const key = b.dataset.arg as keyof Mods;
    draft[key] = Number(b.dataset.v) as Level;
    touched = true;
    setSeg(`rm-${String(key)}`, b.dataset.v || '0');
  },
  saveRole: saveRoleNow,
  deleteRole: deleteRoleNow,
});
