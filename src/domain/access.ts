import type { AppUser, CustomRole, Role } from '../types';
import { tabsFor, type Tab } from './roles';

/**
 * Custom roles. Every custom role "works like" one of the built-in roles: that base decides which leads a person
 * can read and change (the database rules enforce it). On top of it, the role switches modules on or off and sets
 * how much someone may do in the client-care modules. A custom role can only narrow its base for lead work.
 */

/** 0 none, 1 view, 2 edit, 3 full. Must match lvl() in firestore.rules. */
export type Level = 0 | 1 | 2 | 3;
export const LEVEL_LABEL: Record<Level, string> = { 0: 'None', 1: 'View', 2: 'Edit', 3: 'Full' };

/** Every module is a page; Support tickets and Renewals & billing are their own pages too. */
export type ModuleKey = Tab;

export interface ModuleInfo {
  key: ModuleKey;
  label: string;
  desc: string;
  /** Lead modules are on or off; what someone can do inside follows the base role. */
  onOff: boolean;
}

export const MODULES: ModuleInfo[] = [
  { key: 'today', label: 'Today', desc: 'Calls and demos due today', onOff: true },
  { key: 'leads', label: 'Leads', desc: 'Lead list and lead details', onOff: true },
  { key: 'pipeline', label: 'Pipeline', desc: 'Board of leads by stage', onOff: true },
  { key: 'agenda', label: 'Agenda', desc: 'Upcoming calls and demos', onOff: true },
  { key: 'dashboard', label: 'Dashboard', desc: 'Numbers at a glance', onOff: true },
  { key: 'reports', label: 'Reports', desc: 'Printable and exportable reports', onOff: true },
  { key: 'clients', label: 'Clients', desc: 'View: list. Edit: notes and demo extensions. Full: lock, unlock, convert to live', onOff: false },
  { key: 'tickets', label: 'Support tickets', desc: 'View: read. Edit: reply and resolve. Full: assign and close anyone\'s', onOff: false },
  { key: 'billing', label: 'Renewals & billing', desc: 'View: dues. Edit: record payments. Full: change or delete payments', onOff: false },
  { key: 'masters', label: 'Masters', desc: 'Accountants, references, software lists', onOff: true },
  { key: 'team', label: 'Team', desc: 'Logins and roles', onOff: true },
  { key: 'settings', label: 'Company details', desc: 'Letterhead and GSTIN', onOff: true },
];

export type Mods = Partial<Record<ModuleKey, Level>>;

/** Client-care modules any base role may be given. */
const CARE: ModuleKey[] = ['clients', 'tickets', 'billing'];

/** Built-in starting levels for client-care modules. Must match careDefaults() in firestore.rules. */
const CARE_DEFAULTS: Record<Role, Record<'clients' | 'tickets' | 'billing', Level>> = {
  owner: { clients: 3, tickets: 3, billing: 3 },
  admin: { clients: 3, tickets: 3, billing: 3 },
  sales: { clients: 0, tickets: 0, billing: 0 },
  demo: { clients: 0, tickets: 0, billing: 0 },
  support: { clients: 2, tickets: 2, billing: 2 },
  partner: { clients: 0, tickets: 0, billing: 0 },
  viewer: { clients: 1, tickets: 1, billing: 1 },
};

/** Highest level a module can have for this base role. */
export const ceiling = (base: Role, m: ModuleKey): Level => {
  if (base === 'owner') return 3;
  if (CARE.includes(m)) return base === 'partner' ? 0 : 3;
  return tabsFor(base).includes(m as Tab) ? 3 : 0;
};

/** What a built-in role gets when it has no custom role. */
export const defaultMods = (base: Role): Mods => {
  const out: Mods = {};
  MODULES.forEach(({ key }) => {
    out[key] = CARE.includes(key)
      ? CARE_DEFAULTS[base][key as 'clients' | 'tickets' | 'billing']
      : ceiling(base, key);
  });
  return out;
};

/** Keep a role's levels inside its base and the allowed steps. */
export const cleanMods = (base: Role, mods: Mods): Mods => {
  const out: Mods = {};
  MODULES.forEach(({ key, onOff }) => {
    const max = ceiling(base, key);
    let v = Number(mods[key] ?? 0);
    if (!Number.isInteger(v) || v < 0) v = 0;
    if (onOff && v > 0) v = 3;
    out[key] = Math.min(v, max) as Level;
  });
  return out;
};

/** Effective level of one module for a person. The owner always has everything. */
export const level = (u: Pick<AppUser, 'role' | 'mods'>, m: ModuleKey): Level => {
  if (u.role === 'owner') return 3;
  const mods = u.mods || defaultMods(u.role);
  return Math.min(Number(mods[m] ?? 0), ceiling(u.role, m)) as Level;
};

export const hasModule = (u: Pick<AppUser, 'role' | 'mods'>, m: ModuleKey, at: Level = 1): boolean => level(u, m) >= at;

/** Navigation tabs this person can open, in the order the app shows them. */
export const tabsOf = (u: Pick<AppUser, 'role' | 'mods'>): Tab[] => {
  const base = tabsFor(u.role);
  const order: Tab[] = ['today', 'dashboard', 'leads', 'pipeline', 'agenda', 'reports', 'clients', 'tickets', 'billing', 'masters', 'team', 'settings'];
  return order.filter((t) => (base.includes(t) || CARE.includes(t)) && level(u, t) > 0);
};

/** Label shown for a person's role: their custom role name, or the built-in one. */
export const roleName = (u: Pick<AppUser, 'roleId'>, roles: CustomRole[], builtIn: string): string =>
  (u.roleId && roles.find((r) => r.id === u.roleId)?.name) || builtIn;

export const validRoleName = (n: string): boolean => n.trim().length >= 2 && n.trim().length <= 40;

/** Profile fields to write when giving someone a custom role, or taking it away. */
export const roleFields = (r: CustomRole | null): { roleId: string | null; mods: Mods | null } =>
  r ? { roleId: r.id, mods: cleanMods(r.base, r.mods) } : { roleId: null, mods: null };
