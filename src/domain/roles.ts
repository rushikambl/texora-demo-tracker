import type { Lead, Role, Status } from '../types';

export interface RoleInfo {
  label: string;
  desc: string;
}

/** Ordered from most to least access. */
export const ROLES: Record<Role, RoleInfo> = {
  owner: { label: 'Owner', desc: 'Everything, including users and deleting leads' },
  admin: { label: 'Admin', desc: 'Runs the team: all leads, reassigning, reports, masters' },
  sales: { label: 'Sales executive', desc: 'Calls and books demos for leads assigned to them' },
  demo: { label: 'Demo specialist', desc: 'Gives the demos booked for them' },
  support: { label: 'Support', desc: 'Looks after won clients: maintenance and renewals' },
  partner: { label: 'Referral partner', desc: 'Submits leads and tracks their own referrals' },
  viewer: { label: 'Viewer', desc: 'Read-only dashboard and reports, no phone numbers' },
};

export const ROLE_ORDER: Role[] = ['owner', 'admin', 'sales', 'demo', 'support', 'partner', 'viewer'];

export type Perm =
  | 'addLead' | 'deleteLead' | 'reassign' | 'seeValue' | 'seePhone' | 'export' | 'editMasters' | 'manageUsers' | 'import' | 'settings';

const PERMS: Record<Role, Perm[]> = {
  owner: ['addLead', 'deleteLead', 'reassign', 'seeValue', 'seePhone', 'export', 'editMasters', 'manageUsers', 'import', 'settings'],
  admin: ['addLead', 'reassign', 'seeValue', 'seePhone', 'export', 'editMasters', 'manageUsers', 'import', 'settings'],
  sales: ['addLead', 'seeValue', 'seePhone'],
  demo: ['seePhone'],
  support: ['seeValue', 'seePhone'],
  partner: ['addLead', 'seePhone'],
  viewer: ['seeValue'],
};

export const can = (role: Role, perm: Perm): boolean => PERMS[role].includes(perm);

export type Tab = 'today' | 'dashboard' | 'leads' | 'pipeline' | 'agenda' | 'reports' | 'clients' | 'tickets' | 'billing' | 'masters' | 'team' | 'settings';

const TABS: Record<Role, Tab[]> = {
  owner: ['today', 'dashboard', 'leads', 'pipeline', 'agenda', 'reports', 'clients', 'masters', 'team', 'settings'],
  admin: ['today', 'dashboard', 'leads', 'pipeline', 'agenda', 'reports', 'clients', 'masters', 'team', 'settings'],
  sales: ['today', 'dashboard', 'leads', 'pipeline', 'agenda', 'reports'],
  demo: ['today', 'dashboard', 'leads', 'pipeline', 'agenda', 'reports'],
  support: ['clients', 'reports'],
  partner: ['leads'],
  viewer: ['dashboard', 'pipeline', 'reports', 'clients'],
};

export const tabsFor = (role: Role): Tab[] => TABS[role];

/** Statuses a role may move a lead into. Owner and Admin can set any. Must match firestore.rules. */
const STATUSES: Record<Role, Status[]> = {
  owner: ['call', 'demo', 'given', 'changes', 'redemo', 'closed', 'rejected'],
  admin: ['call', 'demo', 'given', 'changes', 'redemo', 'closed', 'rejected'],
  sales: ['call', 'demo', 'rejected'],
  demo: ['demo', 'given', 'changes', 'redemo', 'rejected'],
  support: [],
  partner: [],
  viewer: [],
};

export const allowedStatuses = (role: Role): Status[] => STATUSES[role];

/** Roles that a user may create or edit. Must match firestore.rules. */
export const manageableRoles = (role: Role): Role[] => {
  if (role === 'owner') return ['admin', 'sales', 'demo', 'support', 'partner', 'viewer'];
  if (role === 'admin') return ['sales', 'demo', 'support', 'partner'];
  return [];
};

/** Whether this user may change a given lead at all (notes, calls, follow-ups). Must match firestore.rules. */
export const canEditLead = (role: Role, uid: string, l: Lead): boolean => {
  if (role === 'owner' || role === 'admin') return true;
  if (role === 'sales') return l.assignedTo === uid;
  if (role === 'demo') return l.demoBy === uid;
  if (role === 'support') return l.st === 'closed';
  return false;
};

/** Login IDs become Firebase Auth emails on a private domain; nobody ever receives mail there. */
export const LOGIN_DOMAIN = 'login.texora-tracker.app';
export const loginEmail = (id: string): string => `${id.trim().toLowerCase()}@${LOGIN_DOMAIN}`;
export const validLoginId = (id: string): boolean => /^[a-z0-9][a-z0-9._-]{2,29}$/.test(id.trim().toLowerCase());

/** Fields a role may never change on an existing lead. Must match the keeps([...]) lists in firestore.rules. */
const LOCKED: Partial<Record<Role, string[]>> = {
  sales: ['assignedTo', 'createdBy', 'refUid', 'amt', 'pay', 'cd', 'wonAt'],
  demo: ['assignedTo', 'demoBy', 'createdBy', 'refUid', 'val', 'amt', 'pay', 'cd', 'wonAt', 'texoraFirm', 'texoraAt'],
  support: ['st', 'assignedTo', 'demoBy', 'createdBy', 'refUid', 'amt', 'pay', 'val', 'texoraFirm', 'texoraAt'],
};

/** Drop fields this role may not write, so a save never trips the database rules. */
export const writableFields = <T extends Record<string, unknown>>(role: Role, data: T): Partial<T> => {
  const locked = LOCKED[role];
  if (!locked) return data;
  return Object.fromEntries(Object.entries(data).filter(([k]) => !locked.includes(k))) as Partial<T>;
};

/** Roles that can add new names to Masters while saving a lead. */
export const canAddMasters = (role: Role): boolean => ['owner', 'admin', 'sales', 'partner'].includes(role);
